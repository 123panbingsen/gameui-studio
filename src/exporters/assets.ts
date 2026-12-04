/**
 * 资产导出 — 切图（@1x/@2x/@3x）与图集打包（skyline 装箱）
 *
 * 分层：纯函数（命名/装箱/清单，可单测）+ 注入式 IO（图片解码/缩放/合成，浏览器实现，测试注入假实现）。
 * @1x 恒为原始字节直通（无需解码），缩放档位与图集为可选产出。
 */
import type { AssetEntry } from '../core/assets';
import { parseDataUrl, assetFileName } from '../core/assets';
import type { ZipFile } from '../core/zip';

/* ── 注入式 IO ── */

export interface AssetIO {
  /** 图片自然尺寸（px）；不可解码返回 null */
  imageSize(src: string): Promise<{ w: number; h: number } | null>;
  /** 重采样到 factor 倍并编码为 PNG 字节；失败返回 null */
  resizePng(src: string, factor: number): Promise<Uint8Array | null>;
  /** 图集合成：按每帧回调在 (x,y,w,h) 绘制对应图片，返回整图 PNG 字节 */
  composeAtlas(
    size: { w: number; h: number },
    frames: Array<{ src: string; x: number; y: number; w: number; h: number }>,
  ): Promise<Uint8Array | null>;
}

/* ── 切图文件 ── */

export interface AssetFile {
  path: string;
  bytes: Uint8Array;
  /** 属于哪个资产条目 */
  slug: string;
  scale: number;
}

export interface ScaleOptions {
  /** 导出的倍率档位；1 = 原始字节直通 */
  scales: number[];
}

/**
 * 产出切图文件：scales 含 1 时原始字节直通；>1 档走 io.resizePng（失败跳过该档，不抛错）。
 * 仅处理 embeddable 条目；外部 URL 由调用方写进 manifest 即可。
 */
export async function exportAssetFiles(
  entries: readonly AssetEntry[],
  opts: ScaleOptions,
  io: AssetIO,
): Promise<AssetFile[]> {
  const scales = opts.scales.length > 0 ? [...new Set(opts.scales)].sort((a, b) => a - b) : [1];
  const out: AssetFile[] = [];

  for (const entry of entries) {
    if (!entry.embeddable || !entry.mime) continue;
    for (const scale of scales) {
      if (scale === 1) {
        const parts = parseDataUrl(entry.src);
        if (!parts || parts.bytes.length === 0) continue;
        out.push({ path: assetFileName(entry.slug, 1, entry.mime), bytes: parts.bytes, slug: entry.slug, scale: 1 });
      } else {
        const bytes = await io.resizePng(entry.src, scale);
        if (bytes && bytes.length > 0) {
          out.push({ path: assetFileName(entry.slug, scale, 'image/png'), bytes, slug: entry.slug, scale });
        }
      }
    }
  }
  return out;
}

/* ── 图集装箱（skyline） ── */

export interface AtlasItem {
  slug: string;
  w: number;
  h: number;
}

export interface AtlasFrame {
  slug: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface AtlasLayout {
  w: number;
  h: number;
  frames: AtlasFrame[];
}

export interface PackOptions {
  /** 画布上限（默认 2048，超过换行仍放不下则抛错） */
  maxW?: number;
  maxH?: number;
  /** 帧间距（默认 1px，防渗色） */
  padding?: number;
  /** 尺寸向上取整为 2 的幂（默认 true，引擎友好） */
  pot?: boolean;
}

function nextPow2(n: number): number {
  let p = 1;
  while (p < n) p *= 2;
  return p;
}

/**
 * skyline 装箱：按高度降序（稳定：同高按 slug 字典序）逐个放到当前最低且放得下的天际线段。
 * 结果确定可快照；装不下时抛错（调用方降级为散图导出）。
 */
export function packAtlas(items: readonly AtlasItem[], packOpts: PackOptions = {}): AtlasLayout {
  const maxW = packOpts.maxW ?? 2048;
  const maxH = packOpts.maxH ?? 2048;
  const padding = Math.max(0, packOpts.padding ?? 1);
  const pot = packOpts.pot ?? true;

  const sorted = [...items].sort((a, b) => (b.h - a.h) || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  if (sorted.length === 0) return { w: 0, h: 0, frames: [] };

  if (sorted.some((it) => it.w + padding * 2 > maxW || it.h + padding * 2 > maxH)) {
    throw new Error(`atlas: item exceeds ${maxW}x${maxH} canvas`);
  }

  // 天际线：x 严格递增的 (x, y, width) 段集合
  const skyline: Array<{ x: number; y: number; w: number }> = [{ x: 0, y: 0, w: maxW }];
  const frames: AtlasFrame[] = [];

  const place = (w: number, h: number): { x: number; y: number } => {
    let best = -1;
    let bestY = Infinity;
    for (let i = 0; i < skyline.length; i++) {
      const seg = skyline[i]!;
      if (seg.w < w + padding * 2) continue;
      if (seg.y < bestY) {
        bestY = seg.y;
        best = i;
      }
    }
    if (best < 0) throw new Error(`atlas: cannot fit ${w}x${h}`);
    const seg = skyline[best]!;
    const x = seg.x + padding;
    const y = seg.y + padding;
    // 不变量：每段 [x, x+w) × [y, ∞) 均为空闲。放置后分裂为左窄条 / 矩形顶面 / 右段（保持旧 y）
    skyline.splice(
      best,
      1,
      { x: seg.x, y: seg.y, w: x - seg.x },
      { x, y: y + h, w },
      { x: x + w, y: seg.y, w: seg.x + seg.w - (x + w) },
    );
    for (let i = skyline.length - 1; i >= 0; i--) {
      if (skyline[i]!.w <= 0) skyline.splice(i, 1);
    }
    return { x, y };
  };

  let maxX = 0;
  let maxY = 0;
  for (const item of sorted) {
    const { x, y } = place(item.w, item.h);
    frames.push({ slug: item.slug, x, y, w: item.w, h: item.h });
    maxX = Math.max(maxX, x + item.w);
    maxY = Math.max(maxY, y + item.h);
  }

  const w = pot ? nextPow2(maxX) : maxX;
  const h = pot ? nextPow2(maxY) : maxY;
  if (w > maxW || h > maxH) throw new Error(`atlas: packed size ${w}x${h} exceeds ${maxW}x${maxH}`);
  // 按字典序输出帧（与输入顺序解耦，快照稳定）
  frames.sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  return { w, h, frames };
}

/* ── 图集 JSON（TexturePacker JSON Hash 兼容子集） ── */

export interface AtlasMetaInfo {
  app: string;
  image: string;
}

export function atlasManifestJSON(
  layout: AtlasLayout,
  entries: readonly AssetEntry[],
  meta: AtlasMetaInfo,
): string {
  const bySlug = new Map(entries.map((e) => [e.slug, e]));
  const frames: Record<string, unknown> = {};
  for (const f of layout.frames) {
    const entry = bySlug.get(f.slug);
    frames[`${f.slug}.png`] = {
      frame: { x: f.x, y: f.y, w: f.w, h: f.h },
      rotated: false,
      trimmed: false,
      spriteSourceSize: { x: 0, y: 0, w: f.w, h: f.h },
      sourceSize: { w: f.w, h: f.h },
      nineSlice: entry?.nineSlice ?? null,
    };
  }
  return JSON.stringify(
    {
      frames,
      meta: {
        app: meta.app,
        image: meta.image,
        size: { w: layout.w, h: layout.h },
        scale: '1',
      },
    },
    null,
    2,
  );
}

/* ── 浏览器 IO 实现（Node 单测注入假实现，不导入本路径） ── */

/** 浏览器运行时探测（jsdom 无 createImageBitmap 的用例直接注入假 IO） */
export function createBrowserAssetIO(): AssetIO {
  const loadImage = (src: string): Promise<HTMLImageElement> =>
    new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`image decode failed: ${src.slice(0, 48)}`));
      img.src = src;
    });

  const toPngBytes = async (canvas: HTMLCanvasElement): Promise<Uint8Array> => {
    const blob: Blob | null = await new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
    if (!blob) throw new Error('canvas toBlob failed');
    return new Uint8Array(await blob.arrayBuffer());
  };

  const drawScaled = (img: HTMLImageElement, factor: number): HTMLCanvasElement => {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * factor));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * factor));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  };

  return {
    async imageSize(src) {
      try {
        const img = await loadImage(src);
        return { w: img.naturalWidth, h: img.naturalHeight };
      } catch {
        return null;
      }
    },
    async resizePng(src, factor) {
      try {
        const img = await loadImage(src);
        return await toPngBytes(drawScaled(img, factor));
      } catch {
        return null;
      }
    },
    async composeAtlas(size, frames) {
      try {
        const images = new Map<string, HTMLImageElement>();
        for (const f of frames) {
          if (!images.has(f.src)) images.set(f.src, await loadImage(f.src));
        }
        const canvas = document.createElement('canvas');
        canvas.width = size.w;
        canvas.height = size.h;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas 2D context unavailable');
        for (const f of frames) {
          const img = images.get(f.src);
          if (img) ctx.drawImage(img, f.x, f.y, f.w, f.h);
        }
        return await toPngBytes(canvas);
      } catch {
        return null;
      }
    },
  };
}

/* ── 组装 zip 条目 ── */

export interface AtlasBuild {
  pngPath: string;
  jsonPath: string;
  layout: AtlasLayout;
  files: ZipFile[];
}

/** 图集打包：embeddable 资产 → atlas.png + atlas.json（TexturePacker 兼容） */
export async function buildAtlas(
  entries: readonly AssetEntry[],
  io: AssetIO,
  app = 'GameUI Studio',
): Promise<AtlasBuild | null> {
  const items: AtlasItem[] = [];
  const dims = new Map<string, { w: number; h: number }>();
  for (const entry of entries) {
    if (!entry.embeddable) continue;
    const size = await io.imageSize(entry.src);
    if (!size || size.w <= 0 || size.h <= 0) continue;
    items.push({ slug: entry.slug, w: size.w, h: size.h });
    dims.set(entry.slug, size);
  }
  if (items.length === 0) return null;

  const layout = packAtlas(items);
  const pngPath = 'atlas/atlas.png';
  const jsonPath = 'atlas/atlas.json';
  const drawFrames = layout.frames
    .map((f) => ({ src: entries.find((e) => e.slug === f.slug)!.src, x: f.x, y: f.y, w: f.w, h: f.h }));
  const png = await io.composeAtlas({ w: layout.w, h: layout.h }, drawFrames);
  if (!png) return null;
  const json = atlasManifestJSON(layout, entries, { app, image: 'atlas.png' });
  return { pngPath, jsonPath, layout, files: [{ name: pngPath, data: png }, { name: jsonPath, text: json }] };
}
