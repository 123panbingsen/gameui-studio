/**
 * DOM 事件绑定 — 画布交互
 * 事件 → 意图 → store 变更；拖拽/绘制期间走 notifyTransform 免重建面板。
 */
import type { EditorStore } from './store';
import { finishDraw } from '../render/interact';
import { CanvasRenderer } from '../render/renderer';
import { computeSnap } from '../core/snap';
import type { Box } from '../core/snap';
import type { Element, ElementType } from '../core/types';

const HANDLE_HIT = 7;
const SNAP_PX = 6;

type Gesture =
  | { kind: 'none' }
  | { kind: 'drag'; startPt: Box; origins: Map<string, { x: number; y: number }> }
  | { kind: 'resize'; handle: 'nw' | 'ne' | 'sw' | 'se'; start: Box; startPt: Box }
  | { kind: 'draw'; tool: ElementType; x0: number; y0: number }
  | { kind: 'marquee'; x0: number; y0: number }
  | { kind: 'pan'; lastX: number; lastY: number };

export interface BindOptions {
  onInlineEdit?: (el: Element) => void;
  /** 右键菜单：屏幕坐标 + 命中元素（null = 空白） */
  onContextMenu?: (clientX: number, clientY: number, hit: Element | null) => void;
  /** 光标移动（页面坐标），用于状态栏实时坐标 */
  onCursor?: (x: number, y: number) => void;
}

const DRAW_TOOLS: Record<string, ElementType> = {
  rect: 'rect',
  ellipse: 'ellipse',
  text: 'text',
  image: 'image',
  button: 'button',
  list: 'list',
  hotspot: 'hotspot',
};

export function bindCanvas(
  store: EditorStore,
  canvas: HTMLCanvasElement,
  renderer: CanvasRenderer,
  opts: BindOptions = {},
): void {
  let g: Gesture = { kind: 'none' };
  let spaceDown = false;

  const pagePt = (e: MouseEvent): { x: number; y: number } =>
    CanvasRenderer.toPage(e.clientX, e.clientY, canvas, store.viewport);

  const handleAt = (sel: Element, p: { x: number; y: number }): 'nw' | 'ne' | 'sw' | 'se' | null => {
    const hs = HANDLE_HIT / store.viewport.zoom;
    const corners: Array<['nw' | 'ne' | 'sw' | 'se', number, number]> = [
      ['nw', sel.x, sel.y],
      ['ne', sel.x + sel.w, sel.y],
      ['sw', sel.x, sel.y + sel.h],
      ['se', sel.x + sel.w, sel.y + sel.h],
    ];
    for (const [c, hx, hy] of corners) {
      if (Math.abs(p.x - hx) <= hs && Math.abs(p.y - hy) <= hs) return c;
    }
    return null;
  };

  canvas.addEventListener('mousedown', (e) => {
    if (e.button === 1 || (e.button === 0 && spaceDown) || store.tool === 'hand') {
      e.preventDefault();
      g = { kind: 'pan', lastX: e.clientX, lastY: e.clientY };
      canvas.style.cursor = 'grabbing';
      return;
    }
    if (e.button !== 0) return;
    e.preventDefault();

    const p = pagePt(e);
    const single = store.selectedIds.length === 1 ? store.selected : null;

    // 手柄缩放（仅单选）
    if (single && !single.locked) {
      const h = handleAt(single, p);
      if (h) {
        g = { kind: 'resize', handle: h, start: { x: single.x, y: single.y, w: single.w, h: single.h }, startPt: { x: p.x, y: p.y, w: 0, h: 0 } };
        return;
      }
    }

    const drawType = DRAW_TOOLS[store.tool];
    if (drawType) {
      g = { kind: 'draw', tool: drawType, x0: p.x, y0: p.y };
      store.drawPreview = { x0: p.x, y0: p.y, x1: p.x, y1: p.y, type: drawType };
      store.notifyTransform();
      return;
    }

    const hit = store.hit(p.x, p.y);
    if (hit) {
      if (e.shiftKey) {
        store.select(hit.id, true);
      } else if (!store.selectedIds.includes(hit.id)) {
        store.select(hit.id);
      }
      // Alt 拖拽 = 复制并拖动副本
      if (e.altKey && !hit.locked) {
        store.duplicateSelected();
      }
      if (!hit.locked || e.altKey) {
        const origins = new Map<string, { x: number; y: number }>();
        for (const id of store.selectedIds) {
          const el = store.page.elements.find((x) => x.id === id);
          if (el && !el.locked) origins.set(id, { x: el.x, y: el.y });
        }
        g = { kind: 'drag', startPt: { x: p.x, y: p.y, w: 0, h: 0 }, origins };
      }
    } else {
      if (!e.shiftKey) store.select(null);
      g = { kind: 'marquee', x0: p.x, y0: p.y };
      store.marquee = { x0: p.x, y0: p.y, x1: p.x, y1: p.y };
      store.notifyTransform();
    }
  });

  let lastEvent: MouseEvent | null = null;
  canvas.addEventListener('mousemove', (e) => {
    lastEvent = e;
    const p = pagePt(e);
    opts.onCursor?.(Math.round(p.x), Math.round(p.y));

    if (g.kind === 'none') {
      const hit = store.hit(p.x, p.y);
      const nextHover = hit?.id ?? null;
      if (store.hoverId !== nextHover) {
        store.hoverId = nextHover;
        store.notifyTransform();
      }
      canvas.style.cursor = hit ? 'move' : 'default';
      return;
    }

    if (g.kind === 'pan') {
      store.panBy(e.clientX - g.lastX, e.clientY - g.lastY);
      g.lastX = e.clientX;
      g.lastY = e.clientY;
      return;
    }

    if (g.kind === 'draw') {
      if (store.drawPreview) {
        store.drawPreview = { ...store.drawPreview, x1: p.x, y1: p.y };
        store.notifyTransform();
      }
      return;
    }

    if (g.kind === 'marquee' && store.marquee) {
      store.marquee = { ...store.marquee, x1: p.x, y1: p.y };
      store.notifyTransform();
      return;
    }

    if (g.kind === 'drag') {
      const drag = g;
      const dx = p.x - drag.startPt.x;
      const dy = p.y - drag.startPt.y;
      let guides: typeof store.guides = [];
      let snapDx = dx;
      let snapDy = dy;

      // 以单选元素为吸附主体计算修正
      const primary = store.selected;
      if (primary && drag.origins.size === 1) {
        const moving: Box = { x: primary.x + dx, y: primary.y + dy, w: primary.w, h: primary.h };
        const others = store.page.elements
          .filter((el) => !drag.origins.has(el.id) && el.visible !== false)
          .map((el) => ({ x: el.x, y: el.y, w: el.w, h: el.h, id: el.id }));
        const snap = computeSnap(moving, others, {
          threshold: SNAP_PX / store.viewport.zoom,
          grid: store.showGrid ? 8 : undefined,
          guides: store.snapEnabled,
          page: { w: store.page.w, h: store.page.h },
        });
        snapDx = snap.x - primary.x;
        snapDy = snap.y - primary.y;
        guides = snap.guides;
      }

      for (const [id, origin] of drag.origins) {
        store.updateSilent(id, { x: Math.round(origin.x + snapDx), y: Math.round(origin.y + snapDy) });
      }
      store.guides = guides;
      store.notifyTransform();
      return;
    }

    if (g.kind === 'resize') {
      const s = g.start;
      const dx = p.x - g.startPt.x;
      const dy = p.y - g.startPt.y;
      let { x, y, w, h } = s;
      if (g.handle.includes('e')) w = Math.max(8, s.w + dx);
      if (g.handle.includes('s')) h = Math.max(8, s.h + dy);
      if (g.handle.includes('w')) {
        const nw = Math.max(8, s.w - dx);
        x = s.x + (s.w - nw);
        w = nw;
      }
      if (g.handle.includes('n')) {
        const nh = Math.max(8, s.h - dy);
        y = s.y + (s.h - nh);
        h = nh;
      }
      // Shift：保持宽高比（以宽为基准）
      if (e.shiftKey) {
        const ratio = s.w / s.h;
        h = Math.max(8, Math.round(w / ratio));
        if (g.handle.includes('n')) y = s.y + (s.h - h);
      }
      const id = store.selectedIds[0];
      if (id) {
        store.updateSilent(id, {
          x: Math.round(x),
          y: Math.round(y),
          w: Math.round(w),
          h: Math.round(h),
        });
        store.notifyTransform();
      }
    }
  });

  window.addEventListener('mouseup', (e) => {
    const cur = e.clientX || e.clientY ? pagePt(e) : lastEvent ? pagePt(lastEvent) : null;
    if (g.kind === 'pan') canvas.style.cursor = '';
    if (g.kind === 'drag' || g.kind === 'resize') {
      if (store.hasSelection) store.commit();
      store.guides = [];
    } else if (g.kind === 'draw') {
      const tool = g.tool;
      if (cur && store.drawPreview) {
        const geom = finishDraw({ x0: store.drawPreview.x0, y0: store.drawPreview.y0, x1: cur.x, y1: cur.y });
        store.drawPreview = null;
        if (geom) store.addElement(tool, geom);
        else store.notify();
      }
      store.drawPreview = null;
    } else if (g.kind === 'marquee' && store.marquee) {
      const m = store.marquee;
      store.marquee = null;
      const hits = store.hitRect(m.x0, m.y0, m.x1, m.y1);
      if (hits.length) store.selectMany(hits.map((h) => h.id));
      else store.notify();
    }
    g = { kind: 'none' };
  });

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    if (e.ctrlKey || e.metaKey || !e.shiftKey) {
      store.zoomAt(e.deltaY < 0 ? 1.08 : 0.93, e.clientX - rect.left, e.clientY - rect.top);
    } else {
      store.panBy(-e.deltaX, -e.deltaY);
    }
  }, { passive: false });

  canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const p = pagePt(e);
    opts.onContextMenu?.(e.clientX, e.clientY, store.hit(p.x, p.y));
  });
  document.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const p = pagePt(e);
    opts.onContextMenu?.(e.clientX, e.clientY, store.hit(p.x, p.y));
  });

  canvas.addEventListener('dblclick', (e) => {
    const p = pagePt(e);
    const hit = store.hit(p.x, p.y);
    if (!hit) return;
    store.select(hit.id);
    if (hit.type === 'text') opts.onInlineEdit?.(hit);
    else opts.onInlineEdit?.(hit);
  });

  /* ── 键盘 ── */
  const isTyping = (t: EventTarget | null): boolean => {
    const tag = (t as HTMLElement | null)?.tagName ?? '';
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t as HTMLElement | null)?.isContentEditable === true;
  };

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && !isTyping(e.target)) {
      spaceDown = true;
      canvas.style.cursor = 'grab';
      e.preventDefault();
    }
    if (isTyping(e.target)) return;

    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();

    if (mod && k === 'z') {
      e.preventDefault();
      e.shiftKey ? store.redo() : store.undo();
      return;
    }
    if (mod && k === 'y') {
      e.preventDefault();
      store.redo();
      return;
    }
    if (mod && k === 'c') {
      e.preventDefault();
      store.copy();
      return;
    }
    if (mod && k === 'x') {
      e.preventDefault();
      store.cut();
      return;
    }
    if (mod && k === 'v') {
      e.preventDefault();
      store.paste();
      return;
    }
    if (mod && k === 'a') {
      e.preventDefault();
      store.selectAll();
      return;
    }
    if (mod && (k === '0' || k === '1')) {
      e.preventDefault();
      k === '0' ? store.fitZoom(canvas.clientWidth, canvas.clientHeight) : store.setZoom(1);
      return;
    }
    if (mod && k === 'd') {
      e.preventDefault();
      store.duplicateSelected();
      return;
    }
    if (mod && k === ']') {
      e.preventDefault();
      store.zorder(e.shiftKey ? 'front' : 'forward');
      return;
    }
    if (mod && k === '[') {
      e.preventDefault();
      store.zorder(e.shiftKey ? 'back' : 'backward');
      return;
    }
    if (k === 'delete' || k === 'backspace') {
      e.preventDefault();
      store.deleteSelected();
      return;
    }
    if (k === 'escape') {
      store.select(null);
      return;
    }
    if (k.startsWith('arrow')) {
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      const map: Record<string, [number, number]> = {
        arrowleft: [-step, 0],
        arrowright: [step, 0],
        arrowup: [0, -step],
        arrowdown: [0, step],
      };
      const d = map[k];
      if (d) store.nudge(d[0], d[1]);
      return;
    }
    const toolMap: Record<string, string> = { v: 'select', h: 'hand', r: 'rect', o: 'ellipse', t: 'text' };
    const tool = toolMap[k];
    if (tool) {
      store.tool = tool as never;
      store.notify();
    }
  });

  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space') {
      spaceDown = false;
      canvas.style.cursor = '';
    }
  });
}
