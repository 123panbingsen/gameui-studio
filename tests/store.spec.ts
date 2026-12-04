import { describe, it, expect, beforeEach, vi } from 'vitest';
import { copyElements, pasteElements, canPaste } from '../src/core/clipboard';
import { IdGen } from '../src/core/id';
import { EditorStore } from '../src/ui/store';
import { createDemoDoc } from '../src/core/doc';
import { memoryStorage } from '../src/core/storage';
import type { Element } from '../src/core/types';

function el(id: string, x = 0, y = 0): Element {
  return { id, type: 'rect', name: id, x, y, w: 50, h: 50, fill: '#fff', radius: 0 };
}

describe('clipboard (core)', () => {
  it('复制为深拷贝', () => {
    const src = [el('a', 10, 10)];
    const cb = copyElements(src);
    expect(cb.elements[0]).not.toBe(src[0]);
    expect(cb.elements[0]?.x).toBe(10);
  });

  it('canPaste 判定', () => {
    expect(canPaste(null)).toBe(false);
    expect(canPaste({ elements: [] })).toBe(false);
    expect(canPaste({ elements: [el('a')] })).toBe(true);
  });

  it('粘贴改写 id 并级联偏移', () => {
    const g = new IdGen(() => 0);
    const cb = copyElements([el('a', 0, 0)]);
    const first = pasteElements(cb, g, 0);
    const second = pasteElements(cb, g, 1);
    expect(first[0]?.id).not.toBe('a');
    expect(first[0]?.x).toBe(16);
    expect(second[0]?.x).toBe(32); // 第二次粘贴偏移累进
    expect(first[0]?.name).toContain('副本');
    expect(first[0]?.locked).toBe(false);
  });
});

describe('store: 多选 / 剪贴板 / 排列 / 持久化', () => {
  let store: EditorStore;

  beforeEach(() => {
    store = new EditorStore(createDemoDoc(new IdGen(() => 0.3)), false, memoryStorage());
  });

  it('shift 多选与取消', () => {
    const ids = store.page.elements.map((e) => e.id);
    store.select(ids[0] as string);
    store.select(ids[1] as string, true);
    expect(store.selectedIds).toHaveLength(2);
    store.select(ids[0] as string, true);
    expect(store.selectedIds).toEqual([ids[1]]);
  });

  it('selectAll 跳过锁定元素', () => {
    store.selectAll();
    expect(store.selectedIds.length).toBe(store.page.elements.filter((e) => !e.locked).length);
  });

  it('框选只命中未锁定且相交的元素', () => {
    const hits = store.hitRect(100, 100, 400, 200);
    expect(hits.every((h) => !h.locked)).toBe(true);
    expect(hits.length).toBeGreaterThan(0);
  });

  it('复制粘贴追加元素并选中新元素', () => {
    const id = store.page.elements[1]?.id as string;
    const before = store.page.elements.length;
    store.select(id);
    store.copy();
    store.paste();
    expect(store.page.elements.length).toBe(before + 1);
    expect(store.selectedIds).toHaveLength(1);
    expect(store.selectedIds[0]).not.toBe(id);
  });

  it('剪切移除原文', () => {
    const id = store.page.elements[1]?.id as string;
    const before = store.page.elements.length;
    store.select(id);
    store.cut();
    expect(store.page.elements.length).toBe(before - 1);
    expect(store.canPaste).toBe(true);
  });

  it('多选删除一次清除全部', () => {
    store.selectMany(store.page.elements.slice(0, 2).map((e) => e.id));
    store.deleteSelected();
    expect(store.selectedIds).toHaveLength(0);
  });

  it('单元素对齐以页面为基准', () => {
    const id = store.page.elements[1]?.id as string;
    store.select(id);
    store.align('left');
    expect(store.selected?.x).toBe(0);
    store.align('right');
    expect(store.selected?.x).toBe(store.page.w - (store.selected?.w ?? 0));
  });

  it('多选分布需要 3 个以上', () => {
    store.selectMany(store.page.elements.slice(0, 2).map((e) => e.id));
    const before = JSON.stringify(store.selection);
    store.distribute('x');
    expect(JSON.stringify(store.selection)).toBe(before);
  });

  it('层级置顶', () => {
    const id = store.page.elements[0]?.id as string;
    store.select(id);
    store.zorder('front');
    expect(store.page.elements.at(-1)?.id).toBe(id);
  });

  it('图层排序：传入自上而下顺序后翻转回绘制顺序', () => {
    const drawOrder = store.page.elements.map((e) => e.id);
    const topDown = [...drawOrder].reverse();
    store.reorderLayers(topDown);
    // 传入 topDown 应等价于维持原绘制顺序
    expect(store.page.elements.map((e) => e.id)).toEqual(drawOrder);
    // 把最底层提到最顶（topDown 里放最后）
    const moved = topDown.filter((id) => id !== drawOrder[0]);
    store.reorderLayers([drawOrder[0] as string, ...moved]);
    expect(store.page.elements.at(-1)?.id).toBe(drawOrder[0]);
  });

  it('方向键微调累计', () => {
    const id = store.page.elements[1]?.id as string;
    store.select(id);
    const x0 = store.selected?.x as number;
    store.nudge(10, 0);
    expect(store.selected?.x).toBe(x0 + 10);
  });

  it('撤销可回退微调', () => {
    const id = store.page.elements[1]?.id as string;
    store.select(id);
    const x0 = store.selected?.x as number;
    store.nudge(5, 0);
    store.undo();
    expect(store.selected?.x).toBe(x0);
  });

  it('切换页面清空选择', () => {
    store.select(store.page.elements[0]?.id as string);
    store.switchPage(store.doc.pages[1]?.id as string);
    expect(store.selectedIds).toHaveLength(0);
  });

  it('删除页面保留至少一个', () => {
    const first = store.doc.pages[0]?.id as string;
    store.deletePage(first);
    expect(store.doc.pages).toHaveLength(1);
    store.deletePage(store.doc.pages[0]?.id as string);
    expect(store.doc.pages).toHaveLength(1);
  });

  it('自动保存写入存储适配器', () => {
    vi.useFakeTimers();
    const mem = memoryStorage();
    const s = new EditorStore(createDemoDoc(new IdGen(() => 0.1)), true, mem);
    s.select(s.page.elements[1]?.id as string);
    s.nudge(1, 1);
    vi.advanceTimersByTime(700);
    expect(mem.get('gameui-studio:doc')).toBeTruthy();
    vi.useRealTimers();
  });

  it('有缓存时优先恢复', () => {
    const mem = memoryStorage();
    mem.set(
      'gameui-studio:doc',
      JSON.stringify({ version: 1, name: 'restored', pages: [{ id: 'p1', name: 'R', w: 10, h: 10, bg: '#000', elements: [] }], assets: [] }),
    );
    const s = new EditorStore(undefined, true, mem);
    expect(s.doc.name).toBe('restored');
  });

  it('导出/导入往返', () => {
    const json = store.exportJSON();
    expect(store.importJSON(json)).toBe(true);
  });

  it('导入非法 JSON 返回 false 且不破坏文档', () => {
    const before = store.doc.pages.length;
    expect(store.importJSON('{oops')).toBe(false);
    expect(store.doc.pages.length).toBe(before);
  });
});
