/**
 * 排列工具 — 对齐 / 等距分布 / 层级顺序（纯函数，全部返回新数组）
 * 单元素对齐以页面为基准，多元素对齐以选区包围盒为基准。
 */
import type { Element } from './types';

export type AlignMode = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom';

export interface Bounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 选区包围盒；空选区返回 null */
export function boundsOf(els: readonly Element[]): Bounds | null {
  if (els.length === 0) return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const e of els) {
    x0 = Math.min(x0, e.x);
    y0 = Math.min(y0, e.y);
    x1 = Math.max(x1, e.x + e.w);
    y1 = Math.max(y1, e.y + e.h);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * 对齐。ref 为基准框（选区包围盒或页面）。
 * 返回被修改的元素 id → patch 映射。
 */
export function alignPatches(
  els: readonly Element[],
  ref: Bounds,
  mode: AlignMode,
): Map<string, { x?: number; y?: number }> {
  const out = new Map<string, { x?: number; y?: number }>();
  for (const e of els) {
    switch (mode) {
      case 'left':
        out.set(e.id, { x: ref.x });
        break;
      case 'hcenter':
        out.set(e.id, { x: ref.x + (ref.w - e.w) / 2 });
        break;
      case 'right':
        out.set(e.id, { x: ref.x + ref.w - e.w });
        break;
      case 'top':
        out.set(e.id, { y: ref.y });
        break;
      case 'vcenter':
        out.set(e.id, { y: ref.y + (ref.h - e.h) / 2 });
        break;
      case 'bottom':
        out.set(e.id, { y: ref.y + ref.h - e.h });
        break;
    }
  }
  return out;
}

/**
 * 等距分布（至少 3 个元素才有意义）。
 * axis='x' 横向、'y' 纵向；按当前起点排序后均分间隙。
 */
export function distributePatches(
  els: readonly Element[],
  axis: 'x' | 'y',
  ref: Bounds,
): Map<string, { x?: number; y?: number }> {
  const out = new Map<string, { x?: number; y?: number }>();
  if (els.length < 3) return out;

  const sorted = [...els].sort((a, b) => (axis === 'x' ? a.x - b.x : a.y - b.y));
  const total = axis === 'x' ? ref.w : ref.h;
  const sum = sorted.reduce((acc, e) => acc + (axis === 'x' ? e.w : e.h), 0);
  const gap = (total - sum) / (sorted.length - 1);

  let cursor = axis === 'x' ? ref.x : ref.y;
  for (const e of sorted) {
    out.set(e.id, axis === 'x' ? { x: Math.round(cursor) } : { y: Math.round(cursor) });
    cursor += (axis === 'x' ? e.w : e.h) + gap;
  }
  return out;
}

export type ZAction = 'front' | 'back' | 'forward' | 'backward';

/**
 * 层级调整。ids 内元素保持相对顺序，整体上移/下移或置顶/置底。
 */
export function reorder(els: readonly Element[], ids: readonly string[], action: ZAction): Element[] {
  const picked = new Set(ids);
  if (picked.size === 0) return [...els];

  const moving = els.filter((e) => picked.has(e.id));
  const rest = els.filter((e) => !picked.has(e.id));

  if (action === 'front') return [...rest, ...moving];
  if (action === 'back') return [...moving, ...rest];

  // forward / backward：逐元素在 rest 中做相邻交换（从正确的一端遍历）
  const out = [...els];
  const indices = out
    .map((e, i) => (picked.has(e.id) ? i : -1))
    .filter((i) => i >= 0);

  if (action === 'forward') {
    for (let k = indices.length - 1; k >= 0; k--) {
      const i = out.findIndex((e) => e.id === els[indices[k] as number]?.id);
      const next = i + 1;
      const a = out[i];
      const b = out[next];
      if (a && b && !picked.has(b.id)) {
        out[i] = b;
        out[next] = a;
      }
    }
  } else {
    for (let k = 0; k < indices.length; k++) {
      const i = out.findIndex((e) => e.id === els[indices[k] as number]?.id);
      const prev = i - 1;
      const a = out[i];
      const b = out[prev];
      if (a && b && !picked.has(b.id)) {
        out[i] = b;
        out[prev] = a;
      }
    }
  }
  return out;
}

/** 按 id 顺序重排（图层拖动排序） */
export function reorderByIds(els: readonly Element[], orderedIds: readonly string[]): Element[] {
  const map = new Map(els.map((e) => [e.id, e]));
  const out: Element[] = [];
  for (const id of orderedIds) {
    const e = map.get(id);
    if (e) {
      out.push(e);
      map.delete(id);
    }
  }
  for (const e of map.values()) out.push(e);
  return out;
}
