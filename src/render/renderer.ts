/**
 * Canvas 2D 渲染器 — 批量绘制整页
 * 脏标记约定：每次 render 消费 dirty；调用方负责在内容/视口变化时 markDirty。
 *
 * 两条绘制路径（1.4.0）：
 * - 元素页（缺省）：resolveElements(page) → 旧元素绘制，行为与本版之前完全一致
 * - 实体页（传入 runtime）：shape → sprite → text 固定顺序直读 World.transforms，
 *   不经过元素投影（scale / tint / flip 不再被投影静默丢掉）
 */
import type { Page, Element, ImageElement } from '../core/types';
import { drawWorldEntities } from './entity-draw';
import { resolveElements } from '../core/scene-graph';
import type { World } from '../runtime/world';
import type { Guide } from '../core/snap';

export interface Viewport {
  zoom: number;
  panX: number;
  panY: number;
}

export interface DrawPreview {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  type: string;
}

export interface Marquee {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface RenderOptions {
  selectedIds: readonly string[];
  hoverId: string | null;
  showGrid: boolean;
  showOutlines: boolean;
  showRulers: boolean;
  drawPreview: DrawPreview | null;
  marquee: Marquee | null;
  guides: readonly Guide[];
}

/** 实体页运行态：渲染器直读 transforms，不经过元素投影 */
export interface RuntimeScene {
  world: World;
}

const GRID = 8;
const FALLBACK_ACCENT = '#22c55e';

/** 读取主题令牌（非浏览器环境回退默认值） */
function token(name: string, fallback: string): string {
  if (typeof getComputedStyle !== 'function') return fallback;
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

/** 强调色跟随当前主题 */
function accent(): string {
  return token('--acc', FALLBACK_ACCENT);
}
const RULER = 20;

export class CanvasRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private dirty = true;
  private images = new Map<string, HTMLImageElement>();

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    this.ctx = ctx;
  }

  markDirty(): void {
    this.dirty = true;
  }

  render(page: Page, vp: Viewport, opts: RenderOptions, runtime?: RuntimeScene): void {
    if (!this.dirty) return;
    this.dirty = false;

    const dpr = window.devicePixelRatio || 1;
    const cw = this.canvas.clientWidth;
    const ch = this.canvas.clientHeight;
    if (this.canvas.width !== Math.round(cw * dpr) || this.canvas.height !== Math.round(ch * dpr)) {
      this.canvas.width = Math.round(cw * dpr);
      this.canvas.height = Math.round(ch * dpr);
    }
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);

    ctx.save();
    ctx.translate(vp.panX, vp.panY);
    ctx.scale(vp.zoom, vp.zoom);

    // 页卡投影与描边（在页卡外侧画一圈极淡的边框，形成层次）
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
    ctx.shadowBlur = 28 / vp.zoom;
    ctx.shadowOffsetY = 10 / vp.zoom;
    ctx.fillStyle = token('--bg0', '#0a0b0a');
    ctx.fillRect(0, 0, page.w, page.h);
    ctx.restore();
    ctx.strokeStyle = token('--line3', '#3a423e');
    ctx.lineWidth = 1 / vp.zoom;
    ctx.strokeRect(0, 0, page.w, page.h);
    ctx.fillStyle = page.bg;
    ctx.fillRect(0, 0, page.w, page.h);

    if (opts.showGrid && vp.zoom > 0.35) this.drawGrid(page);

    // 页卡裁剪：元素不允许溢出页面边界
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, page.h === 0 ? 0 : page.w, page.h);
    ctx.clip();

    if (runtime) {
      drawWorldEntities(ctx, runtime.world, (src) => this.imageCache(src));
    } else {
      const els = resolveElements(page);
      for (const el of els) {
        if (el.visible === false) continue;
        ctx.save();
        if (el.rotation) {
          ctx.translate(el.x + el.w / 2, el.y + el.h / 2);
          ctx.rotate((el.rotation * Math.PI) / 180);
          ctx.translate(-(el.x + el.w / 2), -(el.y + el.h / 2));
        }
        if (el.opacity !== undefined) ctx.globalAlpha = el.opacity;
        this.drawElement(el);
        if (opts.showOutlines) {
          ctx.strokeStyle = 'rgba(255,255,255,0.08)';
          ctx.lineWidth = 1 / vp.zoom;
          ctx.strokeRect(el.x, el.y, el.w, el.h);
        }
        ctx.restore();
      }
    }

    ctx.restore(); // 结束页卡裁剪

    // 选区 / 悬停是编辑态语义：实体页由运行态渲染，不画编辑器手柄
    if (!runtime) {
      const els = resolveElements(page);
      const selSet = new Set(opts.selectedIds);
      const sels = els.filter((e) => selSet.has(e.id));
      if (sels.length === 1 && sels[0]) {
        this.drawSelection(sels[0], vp);
      } else if (sels.length > 1) {
        ctx.strokeStyle = accent();
        ctx.lineWidth = 1 / vp.zoom;
        for (const s of sels) {
          ctx.strokeRect(s.x, s.y, s.w, s.h);
        }
        const b = bounds(sels);
        ctx.setLineDash([6 / vp.zoom, 4 / vp.zoom]);
        ctx.strokeRect(b.x, b.y, b.w, b.h);
        ctx.setLineDash([]);
      }

      const hover = els.find((e) => e.id === opts.hoverId);
      if (hover && !selSet.has(hover.id)) {
        ctx.save();
        ctx.strokeStyle = accent();
        ctx.globalAlpha = 0.45;
        ctx.lineWidth = 1 / vp.zoom;
        ctx.strokeRect(hover.x, hover.y, hover.w, hover.h);
        ctx.restore();
      }
    }

    // 参考线
    if (opts.guides.length) {
      ctx.strokeStyle = '#f472b6';
      ctx.lineWidth = 1 / vp.zoom;
      ctx.setLineDash([4 / vp.zoom, 4 / vp.zoom]);
      for (const g of opts.guides) {
        ctx.beginPath();
        if (g.axis === 'x') {
          ctx.moveTo(g.at, 0);
          ctx.lineTo(g.at, page.h);
        } else {
          ctx.moveTo(0, g.at);
          ctx.lineTo(page.w, g.at);
        }
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    // 绘制预览
    if (opts.drawPreview) {
      const d = opts.drawPreview;
      const x = Math.min(d.x0, d.x1);
      const y = Math.min(d.y0, d.y1);
      const w = Math.abs(d.x1 - d.x0);
      const h = Math.abs(d.y1 - d.y0);
      ctx.fillStyle = 'rgba(34,197,94,0.14)';
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = accent();
      ctx.lineWidth = 1.5 / vp.zoom;
      ctx.strokeRect(x, y, w, h);
      ctx.fillStyle = accent();
      ctx.font = `${11 / vp.zoom}px monospace`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText(`${Math.round(w)} × ${Math.round(h)}`, x, y - 4 / vp.zoom);
    }

    // 框选
    if (opts.marquee) {
      const m = opts.marquee;
      const x = Math.min(m.x0, m.x1);
      const y = Math.min(m.y0, m.y1);
      const w = Math.abs(m.x1 - m.x0);
      const h = Math.abs(m.y1 - m.y0);
      ctx.fillStyle = 'rgba(34,197,94,0.08)';
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = 'rgba(34,197,94,0.7)';
      ctx.lineWidth = 1 / vp.zoom;
      ctx.strokeRect(x, y, w, h);
    }

    ctx.restore();

    // 标尺画在屏幕坐标
    if (opts.showRulers) this.drawRulers(page, vp, cw, ch);
  }

  private drawGrid(page: Page): void {
    const ctx = this.ctx;
    ctx.strokeStyle = 'rgba(255,255,255,0.035)';
    ctx.lineWidth = 1 / GRID;
    ctx.beginPath();
    for (let x = 0; x <= page.w; x += GRID * 10) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, page.h);
    }
    for (let y = 0; y <= page.h; y += GRID * 10) {
      ctx.moveTo(0, y);
      ctx.lineTo(page.w, y);
    }
    ctx.stroke();
  }

  private drawRulers(page: Page, vp: Viewport, cw: number, ch: number): void {
    const ctx = this.ctx;
    ctx.setTransform(window.devicePixelRatio || 1, 0, 0, window.devicePixelRatio || 1, 0, 0);
    const rulerBg = token('--bg1', '#0b0d0c');
    const rulerFg = token('--txt3', '#4c5a50');
    const rulerLine = token('--line2', '#243028');
    ctx.fillStyle = rulerBg;
    ctx.fillRect(0, 0, cw, RULER);
    ctx.fillRect(0, 0, RULER, ch);
    ctx.strokeStyle = rulerLine;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, RULER + 0.5);
    ctx.lineTo(cw, RULER + 0.5);
    ctx.moveTo(RULER + 0.5, 0);
    ctx.lineTo(RULER + 0.5, ch);
    ctx.stroke();

    const step = vp.zoom > 0.6 ? 50 : vp.zoom > 0.25 ? 100 : 200;
    ctx.fillStyle = rulerFg;
    ctx.font = '9px monospace';
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';

    for (let px = 0; px <= page.w; px += step) {
      const sx = vp.panX + px * vp.zoom;
      if (sx < RULER) continue;
      ctx.fillRect(sx, RULER - 5, 1, 5);
      ctx.fillText(String(px), sx + 2, 4);
    }
    for (let py = 0; py <= page.h; py += step) {
      const sy = vp.panY + py * vp.zoom;
      if (sy < RULER) continue;
      ctx.fillRect(RULER - 5, sy, 5, 1);
      ctx.fillText(String(py), 3, sy + 1);
    }
    ctx.fillStyle = rulerBg;
    ctx.fillRect(0, 0, RULER, RULER);
  }

  private drawElement(el: Element): void {
    const ctx = this.ctx;
    switch (el.type) {
      case 'rect':
        ctx.fillStyle = el.fill;
        this.roundRect(el.x, el.y, el.w, el.h, el.radius);
        ctx.fill();
        if (el.stroke) {
          ctx.strokeStyle = el.stroke;
          ctx.lineWidth = 2;
          ctx.stroke();
        }
        break;
      case 'ellipse':
        ctx.fillStyle = el.fill;
        ctx.beginPath();
        ctx.ellipse(el.x + el.w / 2, el.y + el.h / 2, el.w / 2, el.h / 2, 0, 0, Math.PI * 2);
        ctx.fill();
        break;
      case 'text': {
        ctx.fillStyle = el.color;
        ctx.font = `${el.bold ? 'bold ' : ''}${el.fontSize}px system-ui, sans-serif`;
        ctx.textAlign = el.align === 'left' ? 'left' : el.align === 'right' ? 'right' : 'center';
        ctx.textBaseline = 'middle';
        const lines = el.text.split('\n');
        const lh = el.fontSize * 1.4;
        const startY = el.y + el.h / 2 - ((lines.length - 1) * lh) / 2;
        const cx = el.align === 'left' ? el.x : el.align === 'right' ? el.x + el.w : el.x + el.w / 2;
        lines.forEach((line, i) => ctx.fillText(line, cx, startY + i * lh));
        break;
      }
      case 'image': {
        const img = el.src ? this.imageCache(el.src) : null;
        if (img) {
          if (el.nineSlice && [el.nineSlice.left, el.nineSlice.top, el.nineSlice.right, el.nineSlice.bottom].every((v) => Number.isFinite(v) && v >= 0)) {
            this.drawNineSlice(img, el);
          } else {
            this.drawImageFit(img, el);
          }
        } else {
          this.drawPlaceholder(el);
        }
        break;
      }
      case 'button': {
        ctx.fillStyle = el.fill;
        this.roundRect(el.x, el.y, el.w, el.h, el.radius);
        ctx.fill();
        ctx.fillStyle = el.textColor;
        const fs = el.fontSize ?? 20;
        ctx.font = `bold ${fs}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(el.label, el.x + el.w / 2, el.y + el.h / 2);
        break;
      }
      case 'list': {
        let y = el.y;
        for (let i = 0; i < el.items; i++) {
          ctx.fillStyle = el.fill;
          this.roundRect(el.x, y, el.w, el.itemH, el.radius);
          ctx.fill();
          ctx.fillStyle = '#9aa69b';
          ctx.font = '14px system-ui, sans-serif';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(`列表项 ${i + 1}`, el.x + 18, y + el.itemH / 2);
          y += el.itemH + el.gap;
        }
        break;
      }
      case 'hotspot':
        ctx.save();
        ctx.fillStyle = accent();
        ctx.globalAlpha = 0.12;
        ctx.fillRect(el.x, el.y, el.w, el.h);
        ctx.restore();
        ctx.strokeStyle = accent();
        ctx.setLineDash([6, 4]);
        ctx.lineWidth = 1.5;
        ctx.strokeRect(el.x, el.y, el.w, el.h);
        ctx.setLineDash([]);
        break;
    }
  }

  private drawPlaceholder(el: Element): void {
    const ctx = this.ctx;
    ctx.fillStyle = '#1a1f1b';
    this.roundRect(el.x, el.y, el.w, el.h, 8);
    ctx.fill();
    ctx.fillStyle = '#5f6a60';
    ctx.font = '20px system-ui';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('🖼', el.x + el.w / 2, el.y + el.h / 2);
  }

  /** 适配模式绘制：fill 拉伸 / cover 裁切覆盖 / contain 完整居中 */
  private drawImageFit(img: HTMLImageElement, el: ImageElement): void {
    const ctx = this.ctx;
    const iw = img.naturalWidth || 1;
    const ih = img.naturalHeight || 1;
    if (el.fit === 'fill') {
      ctx.drawImage(img, el.x, el.y, el.w, el.h);
      return;
    }
    if (el.fit === 'cover') {
      const s = Math.max(el.w / iw, el.h / ih);
      const sw = el.w / s;
      const sh = el.h / s;
      ctx.drawImage(img, (iw - sw) / 2, (ih - sh) / 2, sw, sh, el.x, el.y, el.w, el.h);
      return;
    }
    // contain：保持宽高比完整绘制并居中
    const s = Math.min(el.w / iw, el.h / ih);
    const dw = iw * s;
    const dh = ih * s;
    ctx.drawImage(img, el.x + (el.w - dw) / 2, el.y + (el.h - dh) / 2, dw, dh);
  }

  /** 九宫格绘制：四角原样、四边单向拉伸、中心双向拉伸（与引擎 sliced sprite 一致） */
  private drawNineSlice(img: HTMLImageElement, el: ImageElement): void {
    const ctx = this.ctx;
    const ns = el.nineSlice!;
    const iw = img.naturalWidth || 1;
    const ih = img.naturalHeight || 1;
    const sl = Math.max(0, Math.min(ns.left, iw));
    const st = Math.max(0, Math.min(ns.top, ih));
    const sr = Math.max(0, Math.min(ns.right, iw));
    const sb = Math.max(0, Math.min(ns.bottom, ih));
    const sw0 = iw - sl - sr;
    const sh0 = ih - st - sb;
    if (sw0 <= 0 || sh0 <= 0) {
      this.drawImageFit(img, el);
      return;
    }
    // 目标切边各夹取半宽，保证中心区非负（元素比切边还小时的退让）
    const dl = Math.max(0, Math.min(ns.left, el.w / 2));
    const dt = Math.max(0, Math.min(ns.top, el.h / 2));
    const dr = Math.max(0, Math.min(ns.right, el.w / 2));
    const db = Math.max(0, Math.min(ns.bottom, el.h / 2));
    const cw = el.w - dl - dr;
    const ch = el.h - dt - db;
    if (cw <= 0 || ch <= 0) {
      this.drawImageFit(img, el);
      return;
    }
    const patch = (sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number): void => {
      if (sw <= 0 || sh <= 0 || dw <= 0 || dh <= 0) return;
      ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
    };
    const x = el.x;
    const y = el.y;
    // 四角
    patch(0, 0, sl, st, x, y, dl, dt);
    patch(iw - sr, 0, sr, st, x + el.w - dr, y, dr, dt);
    patch(0, ih - sb, sl, sb, x, y + el.h - db, dl, db);
    patch(iw - sr, ih - sb, sr, sb, x + el.w - dr, y + el.h - db, dr, db);
    // 四边
    patch(sl, 0, sw0, st, x + dl, y, cw, dt);
    patch(sl, ih - sb, sw0, sb, x + dl, y + el.h - db, cw, db);
    patch(0, st, sl, sh0, x, y + dt, dl, ch);
    patch(iw - sr, st, sr, sh0, x + el.w - dr, y + dt, dr, ch);
    // 中心
    patch(sl, st, sw0, sh0, x + dl, y + dt, cw, ch);
  }

  private drawSelection(el: Element, vp: Viewport): void {
    const ctx = this.ctx;
    ctx.strokeStyle = accent();
    ctx.lineWidth = 1.5 / vp.zoom;
    ctx.strokeRect(el.x, el.y, el.w, el.h);
    const hs = 7 / vp.zoom;
    const corners: Array<[number, number]> = [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ];
    ctx.fillStyle = accent();
    for (const [fx, fy] of corners) {
      ctx.fillRect(el.x + el.w * fx - hs / 2, el.y + el.h * fy - hs / 2, hs, hs);
    }
  }

  private roundRect(x: number, y: number, w: number, h: number, r: number): void {
    const ctx = this.ctx;
    const rr = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    if (rr === 0) {
      ctx.rect(x, y, w, h);
    } else {
      ctx.moveTo(x + rr, y);
      ctx.arcTo(x + w, y, x + w, y + h, rr);
      ctx.arcTo(x + w, y + h, x, y + h, rr);
      ctx.arcTo(x, y + h, x, y, rr);
      ctx.arcTo(x, y, x + w, y, rr);
    }
    ctx.closePath();
  }

  private imageCache(src: string): HTMLImageElement | null {
    let img = this.images.get(src);
    if (!img) {
      img = new Image();
      img.onload = () => this.markDirty();
      img.src = src;
      this.images.set(src, img);
      return null;
    }
    return img.complete && img.naturalWidth > 0 ? img : null;
  }

  /** 画布坐标 → 页面坐标 */
  static toPage(clientX: number, clientY: number, canvas: HTMLCanvasElement, vp: Viewport): { x: number; y: number } {
    const r = canvas.getBoundingClientRect();
    return { x: (clientX - r.left - vp.panX) / vp.zoom, y: (clientY - r.top - vp.panY) / vp.zoom };
  }
}

function bounds(els: readonly Element[]): { x: number; y: number; w: number; h: number } {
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
