import { describe, it, expect } from 'vitest';
import { IdGen } from '../src/core/id';
import { parseHex, hexToUnity32, hexToGodot, hexToFlutter, hexToSwift, toCenterAnchor, clampZoom, snap } from '../src/core/geometry';

describe('IdGen', () => {
  it('生成单调递增且格式正确的 id', () => {
    const g = new IdGen(() => 0.5);
    const a = g.next('el');
    const b = g.next('el');
    expect(a).toMatch(/^el_1_[0-9a-z]{1,4}$/);
    expect(b).toMatch(/^el_2_[0-9a-z]{1,4}$/);
    expect(g.count).toBe(2);
  });
  it('不同前缀不共享计数', () => {
    const g = new IdGen(() => 0);
    g.next('el');
    const id = g.next('pg');
    expect(id.startsWith('pg_')).toBe(true);
  });
});

describe('geometry', () => {
  it('parseHex 解析 3/6/8 位十六进制', () => {
    expect(parseHex('#fff')).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseHex('#22c55e')).toEqual({ r: 34, g: 197, b: 94, a: 1 });
    expect(parseHex('#12345678').a).toBeCloseTo(0x78 / 255);
    expect(parseHex(undefined)).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseHex('nope')).toEqual({ r: 255, g: 255, b: 255, a: 1 });
  });
  it('各引擎颜色格式', () => {
    expect(hexToUnity32('#22c55e')).toBe('new Color32(34, 197, 94, 255)');
    expect(hexToGodot('#22c55e')).toBe('0.133, 0.773, 0.369, 1');
    expect(hexToFlutter('#22c55e')).toBe('Color(0xff22c55e)');
    expect(hexToSwift('#22c55e')).toContain('red: 0.133');
  });
  it('uGUI 中心锚点换算（Y 向上）', () => {
    const page = { w: 100, h: 100 };
    expect(toCenterAnchor({ x: 0, y: 0, w: 100, h: 100 }, page)).toEqual({ cx: 0, cy: 0 });
    expect(toCenterAnchor({ x: 0, y: 0, w: 50, h: 50 }, page)).toEqual({ cx: -25, cy: 25 });
  });
  it('clampZoom 与 snap', () => {
    expect(clampZoom(0.01)).toBe(0.08);
    expect(clampZoom(9)).toBe(4);
    expect(snap(13, 8)).toBe(16);
    expect(snap(11, 8)).toBe(8); // 11/8=1.375 → round to 1
  });
});
