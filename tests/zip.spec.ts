import { describe, it, expect } from 'vitest';
import { createZip, crc32, safeName } from '../src/core/zip';

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;

function readU32(b: Uint8Array, off: number): number {
  return new DataView(b.buffer, b.byteOffset).getUint32(off, true);
}
function readU16(b: Uint8Array, off: number): number {
  return new DataView(b.buffer, b.byteOffset).getUint16(off, true);
}

/** 从 zip 里读回某个文件的文本（store 模式，顺序扫描本地头） */
function readEntry(zip: Uint8Array, want: string): string | null {
  let p = 0;
  while (p + 30 <= zip.length && readU32(zip, p) === SIG_LOCAL) {
    const nameLen = readU16(zip, p + 26);
    const extraLen = readU16(zip, p + 28);
    const size = readU32(zip, p + 22);
    const name = new TextDecoder().decode(zip.subarray(p + 30, p + 30 + nameLen));
    const dataStart = p + 30 + nameLen + extraLen;
    if (name === want) return new TextDecoder().decode(zip.subarray(dataStart, dataStart + size));
    p = dataStart + size;
  }
  return null;
}

describe('crc32', () => {
  it('已知向量', () => {
    expect(crc32(new TextEncoder().encode(''))).toBe(0x00000000);
    expect(crc32(new TextEncoder().encode('a'))).toBe(0xe8b7be43);
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });
});

describe('createZip', () => {
  it('空包也有合法 EOCD', () => {
    const zip = createZip([]);
    expect(zip.length).toBe(22);
    expect(readU32(zip, 0)).toBe(SIG_EOCD);
    expect(readU16(zip, 8)).toBe(0);
  });

  it('单文件：签名、条目数、内容可读回', () => {
    const files = [{ name: 'readme.txt', text: 'hello 中文' }];
    const zip = createZip(files);
    expect(readU32(zip, 0)).toBe(SIG_LOCAL);
    expect(readEntry(zip, 'readme.txt')).toBe('hello 中文');
    // EOCD 在末尾
    const eocd = zip.length - 22;
    expect(readU32(zip, eocd)).toBe(SIG_EOCD);
    expect(readU16(zip, eocd + 8)).toBe(1);
  });

  it('多文件：中央目录条目数与顺序一致', () => {
    const files = [
      { name: 'a/x.cs', text: 'A' },
      { name: 'b/y.ts', text: 'BB' },
      { name: 'c/z.tscn', text: 'CCC' },
    ];
    const zip = createZip(files);
    const eocd = zip.length - 22;
    expect(readU16(zip, eocd + 8)).toBe(3);
    // 找到中央目录起点
    const cdOffset = readU32(zip, eocd + 16);
    expect(readU32(zip, cdOffset)).toBe(SIG_CENTRAL);
    for (const f of files) expect(readEntry(zip, f.name)).toBe(f.text);
  });

  it('UTF-8 文件名标记位已设置', () => {
    const zip = createZip([{ name: '页面/Start.cs', text: 'x' }]);
    // 通用目的标志位 offset 6
    expect(readU16(zip, 6) & 0x0800).toBe(0x0800);
    expect(readEntry(zip, '页面/Start.cs')).toBe('x');
  });

  it('内容大小与 CRC 记录正确', () => {
    const text = 'checked payload';
    const zip = createZip([{ name: 'f.txt', text }]);
    const bytes = new TextEncoder().encode(text);
    expect(readU32(zip, 14)).toBe(crc32(bytes)); // local crc
    expect(readU32(zip, 18)).toBe(bytes.length); // compressed size
    expect(readU32(zip, 22)).toBe(bytes.length); // uncompressed size
  });
});

describe('safeName', () => {
  it('替换非法字符', () => {
    expect(safeName('a/b:c*d?e"f<g>h|i')).toBe('a_b_c_d_e_f_g_h_i');
    expect(safeName('  ')).toBe('untitled');
    expect(safeName('Start')).toBe('Start');
  });
});
