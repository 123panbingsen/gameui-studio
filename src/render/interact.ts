/**
 * 交互状态机 — 拖拽/缩放/绘制/平移的纯状态转移（可单测）
 * DOM 事件 → intention() → 状态转移 → 渲染
 */
import { snap } from '../core/geometry';

export type Tool = 'select' | 'hand' | 'rect' | 'ellipse' | 'text' | 'image' | 'button' | 'list' | 'hotspot';

export type Gesture =
  | { kind: 'none' }
  | { kind: 'drag'; elId: string; offX: number; offY: number; moved: boolean }
  | { kind: 'resize'; elId: string; corner: 'nw' | 'ne' | 'sw' | 'se'; ox: number; oy: number; ow: number; oh: number }
  | { kind: 'draw'; x0: number; y0: number; x1: number; y1: number }
  | { kind: 'pan'; startX: number; startY: number; panX0: number; panY0: number };

export interface InteractState {
  tool: Tool;
  selectedId: string | null;
  gesture: Gesture;
}

export const initialInteract: InteractState = { tool: 'select', selectedId: null, gesture: { kind: 'none' } };

export interface Pt {
  x: number;
  y: number;
}

/** mousedown 意图判定（返回新状态） */
export function pointerDown(
  s: InteractState,
  hit: { elId: string | null; handle: 'nw' | 'ne' | 'sw' | 'se' | null; locked: boolean },
  pt: Pt,
  pagePt: Pt,
  view: { panX: number; panY: number },
): InteractState {
  // 绘制工具：开始 draw
  if (s.tool !== 'select' && s.tool !== 'hand') {
    return { ...s, gesture: { kind: 'draw', x0: pagePt.x, y0: pagePt.y, x1: pagePt.x, y1: pagePt.y } };
  }
  // 抓手：平移
  if (s.tool === 'hand') {
    return { ...s, gesture: { kind: 'pan', startX: pt.x, startY: pt.y, panX0: view.panX, panY0: view.panY } };
  }
  // 命中手柄 → resize
  if (hit.handle && hit.elId) {
    return {
      ...s,
      selectedId: hit.elId,
      gesture: { kind: 'resize', elId: hit.elId, corner: hit.handle, ox: 0, oy: 0, ow: 0, oh: 0 },
    };
  }
  // 命中元素 → 选中 + drag 准备
  if (hit.elId && !hit.locked) {
    return {
      ...s,
      selectedId: hit.elId,
      gesture: { kind: 'drag', elId: hit.elId, offX: 0, offY: 0, moved: false },
    };
  }
  // 空白 → 取消选中
  return { ...s, selectedId: hit.elId, gesture: { kind: 'none' } };
}

/** draw 手势结束 → 计算新元素几何（太小则取消） */
export function finishDraw(g: { x0: number; y0: number; x1: number; y1: number } | null): { x: number; y: number; w: number; h: number } | null {
  if (!g) return null;
  const x = Math.min(g.x0, g.x1);
  const y = Math.min(g.y0, g.y1);
  const w = Math.abs(g.x1 - g.x0);
  const h = Math.abs(g.y1 - g.y0);
  if (w < 6 || h < 6) return null;
  return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
}

/** resize 手势应用（经典 8 向逻辑，4 角版） */
export function applyResize(
  geom: { x: number; y: number; w: number; h: number },
  corner: 'nw' | 'ne' | 'sw' | 'se',
  start: { x: number; y: number; w: number; h: number },
  cur: Pt,
  startPt: Pt,
  grid = 1,
): { x: number; y: number; w: number; h: number } {
  const dx = cur.x - startPt.x;
  const dy = cur.y - startPt.y;
  let { x, y, w, h } = start;
  if (corner.includes('e')) w = Math.max(8, start.w + dx);
  if (corner.includes('s')) h = Math.max(8, start.h + dy);
  if (corner.includes('w')) {
    const wNew = Math.max(8, start.w - dx);
    x = start.x + (start.w - wNew);
    w = wNew;
  }
  if (corner.includes('n')) {
    const hNew = Math.max(8, start.h - dy);
    y = start.y + (start.h - hNew);
    h = hNew;
  }
  if (grid > 1) {
    x = snap(x, grid);
    y = snap(y, grid);
    w = Math.max(grid, snap(w, grid));
    h = Math.max(grid, snap(h, grid));
  }
  void geom;
  return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
}

/** 键盘快捷键映射 */
export function toolFromKey(key: string): Tool | null {
  const map: Record<string, Tool> = {
    v: 'select',
    h: 'hand',
    r: 'rect',
    o: 'ellipse',
    t: 'text',
  };
  return map[key] ?? null;
}
