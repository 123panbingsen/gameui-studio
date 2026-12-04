import { describe, it, expect } from 'vitest';
import { computeSnap } from '../src/core/snap';
import { boundsOf, alignPatches, distributePatches, reorder, reorderByIds } from '../src/core/arrange';
import type { Element } from '../src/core/types';

const page = { w: 750, h: 1334 };
const opts = { threshold: 6, guides: true, page };

function el(id: string, x: number, y: number, w = 100, h = 50): Element {
  return { id, type: 'rect', name: id, x, y, w, h, fill: '#fff', radius: 0 };
}

describe('snap engine', () => {
  it('吸附到页面左边缘（左边缘对齐 x=0）', () => {
    const r = computeSnap({ x: 3, y: 300, w: 100, h: 50 }, [], opts);
    expect(r.x).toBe(0);
    expect(r.snappedX).toBe(true);
    expect(r.guides[0]).toEqual({ axis: 'x', at: 0, targetId: null });
  });

  it('吸附到页面水平中心', () => {
    // 中心 = 375；框宽 100 → 左边缘应为 325
    const r = computeSnap({ x: 328, y: 300, w: 100, h: 50 }, [], opts);
    expect(r.x).toBe(325);
  });

  it('吸附到兄弟元素左边缘并记录 targetId', () => {
    const other = el('a', 200, 0, 80, 80);
    const r = computeSnap({ x: 203, y: 400, w: 100, h: 50 }, [other], opts);
    expect(r.x).toBe(200);
    expect(r.guides[0]?.targetId).toBe('a');
  });

  it('超出阈值不吸附', () => {
    const r = computeSnap({ x: 40, y: 300, w: 100, h: 50 }, [], opts);
    expect(r.x).toBe(40);
    expect(r.snappedX).toBe(false);
  });

  it('关闭参考线后按网格吸附', () => {
    const r = computeSnap({ x: 43, y: 401, w: 100, h: 50 }, [], { ...opts, guides: false, grid: 8 });
    expect(r.x).toBe(40);
    expect(r.y).toBe(400);
  });

  it('X 与 Y 同时吸附返回两条参考线', () => {
    const r = computeSnap({ x: 2, y: 1, w: 100, h: 50 }, [], opts);
    expect(r.guides).toHaveLength(2);
    expect(r.snappedX && r.snappedY).toBe(true);
  });
});

describe('arrange', () => {
  const a = el('a', 10, 20, 100, 40);
  const b = el('b', 200, 90, 60, 60);
  const c = el('c', 400, 300, 80, 20);

  it('boundsOf 计算包围盒', () => {
    expect(boundsOf([a, b, c])).toEqual({ x: 10, y: 20, w: 470, h: 300 });
    expect(boundsOf([])).toBeNull();
  });

  it('左对齐到包围盒左边', () => {
    const p = alignPatches([a, b, c], { x: 10, y: 20, w: 470, h: 300 }, 'left');
    expect(p.get('b')?.x).toBe(10);
    expect(p.get('c')?.x).toBe(10);
  });

  it('水平居中对齐到包围盒中心', () => {
    const p = alignPatches([a, b, c], { x: 0, y: 0, w: 200, h: 100 }, 'hcenter');
    // 中心 100；b 宽 60 → x = 70
    expect(p.get('b')?.x).toBe(70);
  });

  it('垂直底对齐', () => {
    const p = alignPatches([a, b], { x: 0, y: 0, w: 100, h: 200 }, 'bottom');
    expect(p.get('a')?.y).toBe(160);
    expect(p.get('b')?.y).toBe(140);
  });

  it('分布：三个等宽元素均分间隙', () => {
    const e1 = el('1', 0, 0, 100, 10);
    const e2 = el('2', 120, 0, 100, 10);
    const e3 = el('3', 400, 0, 100, 10);
    const ref = boundsOf([e1, e2, e3]) as { x: number; y: number; w: number; h: number };
    const p = distributePatches([e1, e2, e3], 'x', ref);
    // 总宽 500，元素和 300 → gap 100
    expect(p.get('1')?.x).toBe(0);
    expect(p.get('2')?.x).toBe(200);
    expect(p.get('3')?.x).toBe(400);
  });

  it('分布少于 3 个元素无操作', () => {
    const p = distributePatches([a, b], 'x', { x: 0, y: 0, w: 500, h: 100 });
    expect(p.size).toBe(0);
  });

  it('层级：置顶 / 置底 / 上移 / 下移', () => {
    const list = [el('a', 0, 0), el('b', 0, 0), el('c', 0, 0)];
    expect(reorder(list, ['a'], 'front').map((e) => e.id)).toEqual(['b', 'c', 'a']);
    expect(reorder(list, ['c'], 'back').map((e) => e.id)).toEqual(['c', 'a', 'b']);
    expect(reorder(list, ['a'], 'forward').map((e) => e.id)).toEqual(['b', 'a', 'c']);
    expect(reorder(list, ['c'], 'backward').map((e) => e.id)).toEqual(['a', 'c', 'b']);
  });

  it('多选置顶保持相对顺序', () => {
    const list = [el('a', 0, 0), el('b', 0, 0), el('c', 0, 0), el('d', 0, 0)];
    expect(reorder(list, ['b', 'a'], 'front').map((e) => e.id)).toEqual(['c', 'd', 'a', 'b']);
  });

  it('reorderByIds 按给定顺序重排，未知 id 忽略', () => {
    const list = [el('a', 0, 0), el('b', 0, 0), el('c', 0, 0)];
    expect(reorderByIds(list, ['c', 'a', 'b']).map((e) => e.id)).toEqual(['c', 'a', 'b']);
  });
});
