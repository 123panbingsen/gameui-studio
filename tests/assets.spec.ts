import { describe, it, expect } from 'vitest';
import { IdGen } from '../src/core/id';
import { createElement } from '../src/core/doc';
import type { GameUIDoc, Page } from '../src/core/types';
import {
  slugifyAssetFile,
  decodeBase64,
  parseDataUrl,
  assetFileName,
  collectImageAssets,
  buildAssetManifest,
} from '../src/core/assets';
import { createZip, crc32 } from '../src/core/zip';
import {
  exportAssetFiles,
  packAtlas,
  atlasManifestJSON,
  type AssetIO,
} from '../src/exporters/assets';

/* ── 构造工具 ── */

const PNG_1X2 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

function makeDoc(): GameUIDoc {
  const gen = new IdGen(() => 0.7);
  const mk = (type: Parameters<typeof createElement>[1], geom: { x: number; y: number; w: number; h: number }, props: Record<string, unknown> = {}) =>
    createElement(gen, type, geom, props);
  const p1: Page = {
    id: 'pg1',
    name: 'Start',
    w: 750,
    h: 1334,
    bg: '#000',
    elements: [
      mk('image', { x: 0, y: 0, w: 100, h: 50 }, { name: '主背景', src: PNG_1X2, fit: 'fill', nineSlice: { left: 10, top: 5, right: 10, bottom: 5 } }),
      mk('image', { x: 0, y: 100, w: 80, h: 40 }, { name: '主背景 副本', src: PNG_1X2, fit: 'cover' }),
      mk('rect', { x: 0, y: 200, w: 10, h: 10 }, { name: '装饰', fill: '#111', radius: 0 }),
    ],
  };
  const p2: Page = {
    id: 'pg2',
    name: 'Shop',
    w: 750,
    h: 1334,
    bg: '#000',
    elements: [
      mk('image', { x: 0, y: 0, w: 60, h: 60 }, { name: '金币', src: 'data:image/png;base64,iVBORw0KGgo=', fit: 'contain' }),
      mk('image', { x: 0, y: 100, w: 60, h: 60 }, { name: '外链图', src: 'https://cdn.example.com/icon.png', fit: 'cover' }),
    ],
  };
  return {
    version: 1,
    name: 'T',
    pages: [p1, p2],
    assets: [
      { id: 'as1', name: 'gold.png', kind: 'image', src: 'data:image/png;base64,iVBORw0KGgo=' },
      { id: 'as2', name: '字体占位', kind: 'font' },
    ],
  };
}

/* ── core/assets ── */

describe('slugifyAssetFile', () => {
  it('中文名折叠为空 → 兜底 image（由 collect 唯一化）', () => {
    expect(slugifyAssetFile('主背景.png')).toBe('image');
    expect(slugifyAssetFile('装饰')).toBe('image');
  });
  it('英文名保留与归一', () => {
    expect(slugifyAssetFile('Start BTN-2.png')).toBe('start_btn_2');
  });
  it('数字开头补 img_ 前缀', () => {
    expect(slugifyAssetFile('9lives')).toBe('img_9lives');
  });
});

describe('decodeBase64 / parseDataUrl', () => {
  it('解码标准向量', () => {
    expect(decodeBase64('')).toHaveLength(0);
    expect(Array.from(decodeBase64('QQ=='))).toEqual([0x41]);
    expect(Array.from(decodeBase64('SGVsbG8'))).toEqual([...'Hello'].map((c) => c.charCodeAt(0)));
    expect(Array.from(decodeBase64('/w=='))).toEqual([0xff]);
  });
  it('解析 data URL：mime 与字节', () => {
    const parts = parseDataUrl(PNG_1X2);
    expect(parts).not.toBeNull();
    expect(parts!.mime).toBe('image/png');
    // PNG 魔数 89 50 4E 47
    expect(Array.from(parts!.bytes.slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);
  });
  it('非 data URL 返回 null', () => {
    expect(parseDataUrl('https://x/y.png')).toBeNull();
    expect(parseDataUrl('blob:xx')).toBeNull();
  });
});

describe('assetFileName', () => {
  it('@1x 原名，@2x/@3x 带后缀，扩展名跟随 mime', () => {
    expect(assetFileName('foo', 1, 'image/png')).toBe('assets/foo.png');
    expect(assetFileName('foo', 2, 'image/png')).toBe('assets/foo@2x.png');
    expect(assetFileName('bar', 3, 'image/jpeg')).toBe('assets/bar@3x.jpg');
    expect(assetFileName('baz', 1, 'image/webp')).toBe('assets/baz.webp');
  });
});

describe('collectImageAssets', () => {
  it('按 src 去重、usedBy 累计、nineSlice 取首个使用元素', () => {
    const doc = makeDoc();
    const entries = collectImageAssets(doc);
    // 三个唯一 src：PNG_1X2、金币 dataURL、外链；字体资产不入列
    expect(entries).toHaveLength(3);
    // 资源库在前：gold.png 命中「金币」同一 src → 去重合并
    const gold = entries.find((e) => e.name === 'gold.png')!;
    expect(gold.usedBy).toEqual(['金币']);
    // 同 src 的两张「主背景」合并为一个条目，九宫格取首个
    const bg = entries.find((e) => e.name === '主背景')!;
    expect(bg.usedBy).toEqual(['主背景', '主背景 副本']);
    expect(bg.nineSlice).toEqual({ left: 10, top: 5, right: 10, bottom: 5 });
    expect(bg.embeddable).toBe(true);
    // 外链 URL 不入文件，但保留在清单
    const ext = entries.find((e) => e.name === '外链图')!;
    expect(ext.embeddable).toBe(false);
    expect(ext.mime).toBeNull();
  });

  it('重名资产唯一化追加序号', () => {
    const gen = new IdGen(() => 0.11);
    const mk = (name: string, src: string) =>
      createElement(gen, 'image', { x: 0, y: 0, w: 10, h: 10 }, { name, src });
    const doc: GameUIDoc = {
      version: 1,
      name: 'T',
      pages: [
        {
          id: 'p',
          name: 'P',
          w: 100,
          h: 100,
          bg: '#000',
          elements: [
            mk('coin', 'data:image/png;base64,AA=='),
            mk('coin', 'data:image/png;base64,BB=='),
          ],
        },
      ],
      assets: [],
    };
    const entries = collectImageAssets(doc);
    expect(entries.map((e) => e.slug)).toEqual(['coin', 'coin_2']);
  });
});

describe('buildAssetManifest', () => {
  it('结构含倍率/图集/九宫格与 usedBy', () => {
    const entries = collectImageAssets(makeDoc());
    const bg = entries.find((e) => e.name === '主背景')!;
    // 模拟 zip 流程语义：embeddable 才有切图文件，外链为空
    const filesOf = (e: { slug: string; embeddable: boolean }) => {
      if (!e.embeddable) return [];
      return e.slug === bg.slug
        ? [{ scale: 1, path: `assets/${e.slug}.png` }, { scale: 2, path: `assets/${e.slug}@2x.png` }]
        : [{ scale: 1, path: `assets/${e.slug}.png` }];
    };
    const m = buildAssetManifest(entries, filesOf, [1, 2], { png: 'atlas/atlas.png', json: 'atlas/atlas.json' });
    expect(m.scales).toEqual([1, 2]);
    expect(m.atlas).toEqual({ png: 'atlas/atlas.png', json: 'atlas/atlas.json' });
    const bgAsset = m.assets.find((a) => a.name === '主背景')!;
    expect(bgAsset.files.map((f) => f.path)).toEqual(['assets/image.png', 'assets/image@2x.png']);
    expect(bgAsset.nineSlice).toEqual({ left: 10, top: 5, right: 10, bottom: 5 });
    const ext = m.assets.find((a) => a.name === '外链图')!;
    expect(ext.external).toBe(true);
    expect(ext.files).toEqual([]);
  });
});

/* ── zip 二进制 ── */

const SIG_LOCAL = 0x04034b50;
const SIG_EOCD = 0x06054b50;

function readU32(b: Uint8Array, off: number): number {
  return new DataView(b.buffer, b.byteOffset).getUint32(off, true);
}
function readU16(b: Uint8Array, off: number): number {
  return new DataView(b.buffer, b.byteOffset).getUint16(off, true);
}

function readEntryBytes(zip: Uint8Array, want: string): Uint8Array | null {
  let p = 0;
  while (p + 30 <= zip.length && readU32(zip, p) === SIG_LOCAL) {
    const nameLen = readU16(zip, p + 26);
    const extraLen = readU16(zip, p + 28);
    const size = readU32(zip, p + 22);
    const name = new TextDecoder().decode(zip.subarray(p + 30, p + 30 + nameLen));
    const dataStart = p + 30 + nameLen + extraLen;
    if (name === want) return zip.subarray(dataStart, dataStart + size);
    p = dataStart + size;
  }
  return null;
}

describe('createZip 二进制条目', () => {
  it('PNG 字节入包后可原样读回，CRC 正确', () => {
    const bytes = parseDataUrl(PNG_1X2)!.bytes;
    const zip = createZip([
      { name: 'assets/bg.png', data: bytes },
      { name: 'README.txt', text: 'hello' },
    ]);
    const back = readEntryBytes(zip, 'assets/bg.png');
    expect(back).not.toBeNull();
    expect(Array.from(back!)).toEqual(Array.from(bytes));
    expect(readU32(zip, 14)).toBe(crc32(bytes));
    // 文本条目不受影响
    expect(Array.from(readEntryBytes(zip, 'README.txt')!)).toEqual(Array.from(new TextEncoder().encode('hello')));
    const eocd = zip.length - 22;
    expect(readU16(zip, eocd + 8)).toBe(2);
  });

  it('空 data 条目也不产生负长度', () => {
    const zip = createZip([{ name: 'a.png', data: new Uint8Array(0) }]);
    expect(zip.length).toBeGreaterThan(22);
    const eocd = zip.length - 22;
    expect(readU32(zip, eocd)).toBe(SIG_EOCD);
  });
});

/* ── exporters/assets ── */

function fakeIO(resize: (src: string, factor: number) => Uint8Array | null): AssetIO {
  return {
    async imageSize() {
      return { w: 4, h: 4 };
    },
    async resizePng(src, factor) {
      return resize(src, factor);
    },
    async composeAtlas() {
      return new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    },
  };
}

describe('exportAssetFiles', () => {
  it('@1x 原始字节直通（不经过 IO）', async () => {
    const entries = collectImageAssets(makeDoc()).filter((e) => e.embeddable);
    // 顺序：资源库 gold 在前，画布「主背景」在后（外链不入文件）
    expect(entries.map((e) => e.name)).toEqual(['gold.png', '主背景']);
    const files = await exportAssetFiles(entries, { scales: [1] }, fakeIO(() => null));
    expect(files.map((f) => f.path)).toEqual(['assets/gold.png', 'assets/image.png']);
    const bgBytes = parseDataUrl(PNG_1X2)!.bytes;
    expect(Array.from(files[1]!.bytes)).toEqual(Array.from(bgBytes));
  });

  it('@2x/@3x 走 resizePng，失败档位静默跳过', async () => {
    const entries = collectImageAssets(makeDoc()).filter((e) => e.embeddable && e.name === '主背景');
    const calls: string[] = [];
    const files = await exportAssetFiles(entries, { scales: [1, 2, 3] }, {
      ...fakeIO(() => null),
      async resizePng(src, factor) {
        calls.push(`${factor}`);
        return factor === 2 ? new Uint8Array([1, 2]) : null; // @3x 失败
      },
    });
    expect(calls).toEqual(['2', '3']);
    expect(files).toHaveLength(2); // @1x + @2x
    expect(files[1]!.path).toBe('assets/image@2x.png');
    expect(Array.from(files[1]!.bytes)).toEqual([1, 2]);
  });

  it('scales 去重排序，空档回退 [1]', async () => {
    const entries = collectImageAssets(makeDoc()).filter((e) => e.name === '主背景');
    const a = await exportAssetFiles(entries, { scales: [3, 1, 3] }, fakeIO(() => new Uint8Array([9])));
    expect(a.map((f) => f.scale)).toEqual([1, 3]);
    const b = await exportAssetFiles(entries, { scales: [] }, fakeIO(() => null));
    expect(b.map((f) => f.scale)).toEqual([1]);
  });
});

describe('packAtlas', () => {
  it('空列表返回空布局', () => {
    expect(packAtlas([])).toEqual({ w: 0, h: 0, frames: [] });
  });

  it('帧互不重叠且在画布内，POT 尺寸', () => {
    const items = [
      { slug: 'a', w: 30, h: 60 },
      { slug: 'b', w: 50, h: 40 },
      { slug: 'c', w: 20, h: 10 },
      { slug: 'd', w: 64, h: 64 },
    ];
    const layout = packAtlas(items, { pot: true });
    expect(Number.isInteger(Math.log2(layout.w))).toBe(true);
    expect(Number.isInteger(Math.log2(layout.h))).toBe(true);
    expect(layout.w).toBeGreaterThanOrEqual(90);
    expect(layout.h).toBeGreaterThanOrEqual(66);
    // 两两不重叠
    for (let i = 0; i < layout.frames.length; i++) {
      for (let j = i + 1; j < layout.frames.length; j++) {
        const f = layout.frames[i]!;
        const g = layout.frames[j]!;
        const overlap = f.x < g.x + g.w && f.x + f.w > g.x && f.y < g.y + g.h && f.y + f.h > g.y;
        expect(overlap).toBe(false);
      }
      const f = layout.frames[i]!;
      expect(f.x + f.w).toBeLessThanOrEqual(layout.w);
      expect(f.y + f.h).toBeLessThanOrEqual(layout.h);
    }
  });

  it('输出帧按 slug 排序，确定性快照', () => {
    const items = [
      { slug: 'zeta', w: 10, h: 10 },
      { slug: 'alpha', w: 10, h: 10 },
      { slug: 'mid', w: 10, h: 10 },
    ];
    const layout = packAtlas(items);
    expect(layout.frames.map((f) => f.slug)).toEqual(['alpha', 'mid', 'zeta']);
    const again = packAtlas([...items].reverse());
    expect(again).toEqual(layout);
  });

  it('超限条目抛错', () => {
    expect(() => packAtlas([{ slug: 'big', w: 4096, h: 10 }], { maxW: 2048, maxH: 2048 })).toThrow(/exceeds/);
  });
});

describe('atlasManifestJSON', () => {
  it('TexturePacker 兼容结构与九宫格透传', () => {
    const entries = collectImageAssets(makeDoc()).filter((e) => e.embeddable);
    const layout = packAtlas(entries.map((e) => ({ slug: e.slug, w: 4, h: 4 })));
    const json = atlasManifestJSON(layout, entries, { app: 'GameUI Studio', image: 'atlas.png' });
    const parsed = JSON.parse(json) as {
      frames: Record<string, { frame: { x: number; y: number; w: number; h: number }; nineSlice: unknown }>;
      meta: { image: string; size: { w: number; h: number }; scale: string };
    };
    expect(Object.keys(parsed.frames).length).toBe(entries.length);
    expect(parsed.meta.image).toBe('atlas.png');
    expect(parsed.meta.scale).toBe('1');
    const bgKey = `${entries.find((e) => e.name === '主背景')!.slug}.png`;
    expect(parsed.frames[bgKey]!.nineSlice).toEqual({ left: 10, top: 5, right: 10, bottom: 5 });
    for (const f of layout.frames) {
      const frame = parsed.frames[`${f.slug}.png`]!.frame;
      expect(frame.w).toBe(4);
      expect(frame.x + frame.w).toBeLessThanOrEqual(parsed.meta.size.w);
    }
  });
});
