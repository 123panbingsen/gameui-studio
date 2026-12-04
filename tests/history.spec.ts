import { describe, it, expect } from 'vitest';
import { History } from '../src/core/history';

describe('history (差分式)', () => {
  it('undo/redo 基本回路', () => {
    const h = new History<{ v: number }>({ v: 1 });
    h.push({ v: 2 });
    h.push({ v: 3 });
    expect(h.undo()).toEqual({ v: 2 });
    expect(h.undo()).toEqual({ v: 1 });
    expect(h.undo()).toBeNull();
    expect(h.redo()).toEqual({ v: 2 });
    expect(h.redo()).toEqual({ v: 3 });
    expect(h.redo()).toBeNull();
  });

  it('push 截断 redo 分支', () => {
    const h = new History<{ v: number }>({ v: 1 });
    h.push({ v: 2 });
    h.undo();
    h.push({ v: 99 });
    expect(h.redo()).toBeNull();
    expect(h.undo()).toEqual({ v: 1 });
  });

  it('超过 limit 时移除最老条目', () => {
    const h = new History<{ v: number }>({ v: 0 }, 3);
    for (let i = 1; i <= 10; i++) h.push({ v: i });
    expect(h.size).toBe(3);
    expect(h.undo()).toEqual({ v: 9 });
    expect(h.undo()).toEqual({ v: 8 });
    expect(h.undo()).toEqual({ v: 7 });
    expect(h.undo()).toBeNull();
  });

  it('无差异的 push 不新增条目', () => {
    const h = new History<{ v: number }>({ v: 1 });
    h.push({ v: 1 });
    expect(h.size).toBe(0);
    expect(h.canUndo).toBe(false);
  });

  it('reset 清空历史', () => {
    const h = new History<{ v: number }>({ v: 1 });
    h.push({ v: 2 });
    h.reset({ v: 99 });
    expect(h.size).toBe(0);
    expect(h.canUndo).toBe(false);
    expect(h.undo()).toBeNull();
  });

  it('嵌套对象变更可精确回退（只改一处）', () => {
    const doc = { pages: [{ id: 'p1', elements: [{ id: 'e1', x: 0 }] }] };
    const h = new History<typeof doc>(doc);
    h.push({ pages: [{ id: 'p1', elements: [{ id: 'e1', x: 42 }] }] });
    const back = h.undo();
    expect(back).toEqual(doc);
    expect(back).not.toBe(doc); // 返回新对象
  });

  it('stats 反映条目与补丁数', () => {
    const h = new History<{ v: number }>({ v: 1 });
    h.push({ v: 2 });
    h.push({ v: 3 });
    const s = h.stats();
    expect(s.entries).toBe(2);
    expect(s.ops).toBeGreaterThanOrEqual(2);
    expect(s.index).toBe(2);
  });
});