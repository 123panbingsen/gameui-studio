/**
 * 资产闭环核心 — 收集文档中的图片资产（纯函数，无 DOM 依赖）
 *
 * 单一事实来源：doc.assets（资源库）+ 各页面 image 元素的 src。
 * data URL 直接解析出原始字节入包；外部 URL 只进清单（external 标记）。
 */
import type { GameUIDoc, NineSlice } from './types';
import { resolveElements } from './scene-graph';

/** 收集后的资产条目：slug 为包内文件名（不含扩展名） */
export interface AssetEntry {
  /** 包内文件基名（^小写字母数字下划线$，全局唯一） */
  slug: string;
  /** 原始展示名（资源库名或元素名） */
  name: string;
  /** 图片数据（data URL 或外部 URL，原样引用） */
  src: string;
  /** data URL 可解析出字节；外部 URL 无 */
  mime: string | null;
  /** 是否为 data URL（可落盘为文件）；外部 URL 为 false */
  embeddable: boolean;
  /** 使用该资产的所有元素名（含资源库导入但未上画布的：name 单独一项） */
  usedBy: string[];
  /** 第一个带九宫格的使用元素的四边切值（无则 null） */
  nineSlice: { left: number; top: number; right: number; bottom: number } | null;
}

/** slug 规则：小写 → 非字母数字折叠为 _ → 去首尾 _ → 数字开头补 img_ */
export function slugifyAssetFile(raw: string): string {
  const squeezed = raw
    .toLowerCase()
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (squeezed.length === 0) return 'image';
  return /^[a-z]/.test(squeezed) ? squeezed : `img_${squeezed}`;
}

/** 唯一化：重名追加 _2 / _3 …（保持稳定顺序） */
function uniqueSlug(base: string, taken: Set<string>): string {
  if (!taken.has(base)) {
    taken.add(base);
    return base;
  }
  let n = 2;
  while (taken.has(`${base}_${n}`)) n += 1;
  const slug = `${base}_${n}`;
  taken.add(slug);
  return slug;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** 纯 base64 解码（零依赖，浏览器 / Node / jsdom 行为一致） */
export function decodeBase64(s: string): Uint8Array {
  const clean = s.replace(/[\r\n\s]/g, '');
  const len = clean.length;
  if (len === 0) return new Uint8Array(0);
  const out = new Uint8Array(Math.floor((len * 3) / 4));
  let p = 0;
  for (let i = 0; i < len; i += 4) {
    const c0 = B64.indexOf(clean[i] ?? '=');
    const c1 = B64.indexOf(clean[i + 1] ?? '=');
    const c2 = B64.indexOf(clean[i + 2] ?? '=');
    const c3 = B64.indexOf(clean[i + 3] ?? '=');
    if (c0 < 0 || c1 < 0) break;
    out[p++] = (c0 << 2) | (c1 >> 4);
    if (c2 >= 0 && clean[i + 2] !== '=') out[p++] = ((c1 & 0xf) << 4) | (c2 >> 2);
    if (c3 >= 0 && clean[i + 3] !== '=') out[p++] = ((c2 & 0x3) << 6) | c3;
  }
  return out.subarray(0, p);
}

export interface DataUrlParts {
  mime: string;
  bytes: Uint8Array;
}

/** 解析 data URL；非 data URL 或损坏格式返回 null */
export function parseDataUrl(url: string): DataUrlParts | null {
  const m = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(url);
  if (!m) return null;
  const mime = m[1] || 'application/octet-stream';
  const payload = m[3] ?? '';
  if (m[2]) {
    return { mime, bytes: decodeBase64(payload) };
  }
  // 非 base64 data URL（percent-encoding）：按 UTF-8 文本回落
  const bytes = new TextEncoder().encode(decodeURIComponent(payload));
  return { mime, bytes };
}

/** 资产文件名：scale=1 原名，>1 加 @Nx 后缀 */
export function assetFileName(slug: string, scale: number, mime: string): string {
  const ext = mime === 'image/png' ? 'png' : mime === 'image/jpeg' ? 'jpg' : mime === 'image/webp' ? 'webp' : mime === 'image/svg+xml' ? 'svg' : mime === 'image/gif' ? 'gif' : 'bin';
  return scale === 1 ? `assets/${slug}.${ext}` : `assets/${slug}@${scale}x.${ext}`;
}

function validNineSlice(ns: NineSlice | null | undefined): ns is NineSlice {
  if (!ns) return false;
  const { left, top, right, bottom } = ns;
  return [left, top, right, bottom].every((v) => Number.isFinite(v) && v >= 0);
}

/**
 * 收集文档全部图片资产，按 src 去重（首次出现命名，后续累计 usedBy）。
 * 顺序：资源库在前（导入即资产，即便没上画布），然后按页面/元素顺序。
 */
export function collectImageAssets(doc: GameUIDoc): AssetEntry[] {
  const bySrc = new Map<string, AssetEntry>();
  const taken = new Set<string>();
  const list: AssetEntry[] = [];

  const push = (src: string, name: string, nineSlice: NineSlice | null | undefined, fromLibrary: boolean): void => {
    if (!src || typeof src !== 'string') return;
    const existing = bySrc.get(src);
    if (existing) {
      if (!existing.usedBy.includes(name)) existing.usedBy.push(name);
      if (!existing.nineSlice && validNineSlice(nineSlice)) existing.nineSlice = nineSlice!;
      return;
    }
    const parts = parseDataUrl(src);
    const slug = uniqueSlug(slugifyAssetFile(name), taken);
    const entry: AssetEntry = {
      slug,
      name,
      src,
      mime: parts?.mime ?? null,
      embeddable: parts !== null,
      usedBy: fromLibrary ? [] : [name],
      nineSlice: validNineSlice(nineSlice) ? nineSlice! : null,
    };
    bySrc.set(src, entry);
    list.push(entry);
  };

  for (const a of doc.assets) {
    if (a.kind === 'image' && a.src) push(a.src, a.name || 'image', null, true);
  }
  for (const page of doc.pages) {
    for (const el of resolveElements(page)) {
      if (el.type === 'image' && el.src) push(el.src, el.name || 'image', el.nineSlice ?? null, false);
    }
  }
  return list;
}

export interface ManifestScaleFile {
  scale: number;
  path: string;
}

export interface AssetManifest {
  generator: string;
  scales: number[];
  atlas: { png: string; json: string } | null;
  assets: Array<{
    slug: string;
    name: string;
    mime: string | null;
    external: boolean;
    files: ManifestScaleFile[];
    nineSlice: { left: number; top: number; right: number; bottom: number } | null;
    usedBy: string[];
  }>;
}

/** 组装 assets-manifest.json 结构（files 由调用方按实际产出的切图填充） */
export function buildAssetManifest(
  entries: readonly AssetEntry[],
  filesOf: (entry: AssetEntry) => ManifestScaleFile[],
  scales: readonly number[],
  atlas: { png: string; json: string } | null,
  generator = 'GameUI Studio',
): AssetManifest {
  return {
    generator,
    scales: [...scales],
    atlas,
    assets: entries.map((e) => ({
      slug: e.slug,
      name: e.name,
      mime: e.mime,
      external: !e.embeddable,
      files: filesOf(e),
      nineSlice: e.nineSlice,
      usedBy: e.usedBy,
    })),
  };
}
