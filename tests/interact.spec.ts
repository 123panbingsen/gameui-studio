import { describe, it, expect } from 'vitest';
import { pointerDown, finishDraw, applyResize, toolFromKey, initialInteract } from '../src/render/interact';

describe('interact state machine', () => {
  const pt = { x: 400, y: 300 };
  const pagePt = { x: 120, y: 200 };
  const view = { panX: 0, panY: 0 };

  it('绘制工具 mousedown 进入 draw 手势', () => {
    const s = { ...initialInteract, tool: 'rect' as const };
    const next = pointerDown(s, { elId: null, handle: null, locked: false }, pt, pagePt, view);
    expect(next.gesture.kind).toBe('draw');
  });

  it('select 工具命中元素 → drag + 选中', () => {
    const next = pointerDown(initialInteract, { elId: 'el_1', handle: null, locked: false }, pt, pagePt, view);
    expect(next.selectedId).toBe('el_1');
    expect(next.gesture.kind).toBe('drag');
  });

  it('select 工具命中锁定元素 → 只选中不拖拽', () => {
    const next = pointerDown(initialInteract, { elId: 'el_1', handle: null, locked: true }, pt, pagePt, view);
    expect(next.selectedId).toBe('el_1');
    expect(next.gesture.kind).toBe('none');
  });

  it('命中手柄 → resize', () => {
    const s = { ...initialInteract, selectedId: 'el_1' };
    const next = pointerDown(s, { elId: 'el_1', handle: 'se' as const, locked: false }, pt, pagePt, view);
    expect(next.gesture.kind).toBe('resize');
  });

  it('空白处 → 取消选中', () => {
    const s = { ...initialInteract, selectedId: 'el_9' };
    const next = pointerDown(s, { elId: null, handle: null, locked: false }, pt, pagePt, view);
    expect(next.selectedId).toBeNull();
    expect(next.gesture.kind).toBe('none');
  });

  it('hand 工具 → pan 手势', () => {
    const s = { ...initialInteract, tool: 'hand' as const };
    const next = pointerDown(s, { elId: null, handle: null, locked: false }, pt, pagePt, view);
    expect(next.gesture.kind).toBe('pan');
  });

  it('finishDraw 太小返回 null，正常返回几何', () => {
    expect(finishDraw({ x0: 0, y0: 0, x1: 2, y1: 2 })).toBeNull();
    expect(finishDraw({ x0: 10, y0: 10, x1: 110, y1: 60 })).toEqual({ x: 10, y: 10, w: 100, h: 50 });
    expect(finishDraw({ x0: 110, y0: 60, x1: 10, y1: 10 })).toEqual({ x: 10, y: 10, w: 100, h: 50 }); // 反向拖拽
  });

  it('applyResize 各角行为', () => {
    const start = { x: 100, y: 100, w: 100, h: 100 };
    const cornerPt = { x: 100, y: 100 }; // NW 角坐标
    // se 向右下拉大（从右下角 200,200 拉到 250,300）
    expect(applyResize(start, 'se', start, { x: 250, y: 300 }, { x: 200, y: 200 })).toEqual({ x: 100, y: 100, w: 150, h: 200 });
    // nw 向左上拉大（从 100,100 拉到 50,50 → +50）
    expect(applyResize(start, 'nw', start, { x: 50, y: 50 }, cornerPt)).toEqual({ x: 50, y: 50, w: 150, h: 150 });
    // 不收缩到 8 以下（se 从 200 拉回到 100 → dx=-100 → w 应被钳制为 8）
    expect(applyResize(start, 'se', start, { x: 100, y: 100 }, { x: 200, y: 200 }).w).toBe(8);
    // 网格模式
    const g = applyResize(start, 'se', start, { x: 253, y: 300 }, { x: 200, y: 200 }, 8);
    expect(g.w % 8).toBe(0);
  });

  it('toolFromKey 快捷键映射', () => {
    expect(toolFromKey('v')).toBe('select');
    expect(toolFromKey('r')).toBe('rect');
    expect(toolFromKey('x')).toBeNull();
  });
});
