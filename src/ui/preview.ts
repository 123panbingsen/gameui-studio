/**
 * 试玩预览 — 全屏遮罩 + 干净渲染当前页
 * 元素页：沿用 scene/runtime 交互状态机（跳页/显隐/换肤），行为不变。
 * 实体页（1.4.0）：切 World 驱动 —— 固定步长跑 defaultSystems，渲染器直读 World.transforms。
 * 分辨率切换：两种页面都按 anchoredBox 实时映射，直观验证多分辨率适配。
 */
import type { EditorStore } from './store';
import type { Element, EntityPage, Page } from '../core/types';
import { isElementNative, isEntityNative } from '../core/types';
import { CanvasRenderer } from '../render/renderer';
import type { Viewport } from '../render/renderer';
import { anchoredBox } from '../core/geometry';
import type { Box } from '../core/geometry';
import {
  createPreviewState,
  handleClick,
  goBack,
  canBack,
  isVisible,
} from '../scene/runtime';
import type { PreviewState } from '../scene/runtime';
import { resolveStateStyle } from '../scene/states';
import type { UiState } from '../scene/states';
import { createEntityPreviewWorld } from '../scene/preview-runtime';
import { advanceFixedStep, createFixedStepClock } from '../runtime/world';
import type { FixedStepClock, World } from '../runtime/world';
import { defaultSystems } from '../runtime/systems';
import { t } from '../i18n/index';

const CHROME_OFF = {
  selectedIds: [] as string[],
  hoverId: null,
  showGrid: false,
  showOutlines: false,
  showRulers: false,
  drawPreview: null,
  marquee: null,
  guides: [],
};

/** 分辨率预设：'design' 用设计稿原比例，其余按宽高比（竖屏以短边为宽，横屏以短边为高） */
type RatioMode = 'design' | '3:4' | '9:16' | '9:19.5' | '16:9';

const RATIO_MODES: Array<{ key: RatioMode; label: string }> = [
  { key: 'design', label: t('preview.ratio.design') },
  { key: '3:4', label: '3:4' },
  { key: '9:16', label: '9:16' },
  { key: '9:19.5', label: '9:19.5' },
  { key: '16:9', label: '16:9' },
];

export function openPreview(store: EditorStore): void {
  const doc = store.doc;
  let state = createPreviewState(doc, store.currentPageId);
  let hoverId: string | null = null;
  let pressedId: string | null = null;
  let ratioMode: RatioMode = 'design';
  let closed = false;
  /** 实体页运行态（首次进入实体页时创建；切回元素页/退出时清空） */
  let entitySession: { world: World; clock: FixedStepClock } | null = null;
  let rafId = 0;
  let lastTs = 0;

  /* ── 遮罩骨架 ── */
  const overlay = document.createElement('div');
  overlay.className = 'preview-overlay';
  overlay.innerHTML = `
    <div class="preview-top">
      <span class="preview-title">▶ ${t('preview.title')}</span>
      <span class="preview-page" data-page-label></span>
      <span class="preview-actions">
        <select class="mini" data-ratio>${RATIO_MODES.map((m) => `<option value="${m.key}"${m.key === 'design' ? ' selected' : ''}>${m.label}</option>`).join('')}</select>
        <button class="tb" data-back disabled>← ${t('preview.back')}</button>
        <button class="tb" data-exit>${t('preview.exit')} (Esc)</button>
      </span>
    </div>
    <div class="preview-stage"><canvas data-canvas></canvas></div>`;
  document.body.appendChild(overlay);

  const canvas = overlay.querySelector('canvas') as HTMLCanvasElement;
  const pageLabel = overlay.querySelector('[data-page-label]') as HTMLElement;
  const backBtn = overlay.querySelector('[data-back]') as HTMLButtonElement;
  const ratioSel = overlay.querySelector('[data-ratio]') as HTMLSelectElement;
  const renderer = new CanvasRenderer(canvas);
  let vp: Viewport = { zoom: 1, panX: 0, panY: 0 };

  const page = (): Page => {
    const p = doc.pages.find((x) => x.id === state.pageId);
    if (!p) throw new Error('preview: invalid pageId');
    return p;
  };

  /** 当前分辨率模式下的运行时画布尺寸 */
  const runtimeSize = (p: { w: number; h: number }): { w: number; h: number } => {
    if (ratioMode === 'design') return { w: p.w, h: p.h };
    const min = Math.min(p.w, p.h);
    const [rw, rh] = ratioMode === '3:4' ? [3, 4] : ratioMode === '9:16' ? [9, 16] : ratioMode === '9:19.5' ? [9, 19.5] : [16, 9];
    return rw >= rh
      ? { w: Math.round((min * rw) / rh), h: min }
      : { w: min, h: Math.round((min * rh) / rw) };
  };

  /** 元素在运行时分辨率下的盒子（无锚点原样） */
  const runtimeBox = (el: Element, p: Page, rt: { w: number; h: number }): Box => {
    if (!el.anchor || el.anchor.preset === 'top-left') return { x: el.x, y: el.y, w: el.w, h: el.h };
    return anchoredBox(el, p, rt);
  };

  /* ── 实体页运行态（World 驱动） ── */
  const syncEntitySession = (p: EntityPage, rt: { w: number; h: number }): World => {
    if (!entitySession) {
      entitySession = {
        world: createEntityPreviewWorld(p, rt, doc.animations ?? []),
        clock: createFixedStepClock(),
      };
    }
    entitySession = {
      ...entitySession,
      world: {
        ...entitySession.world,
        viewport: { designW: p.w, designH: p.h, w: rt.w, h: rt.h },
      },
    };
    return entitySession.world;
  };

  const stopEntityLoop = (): void => {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
    lastTs = 0;
    entitySession = null;
  };

  /** 实体页动画循环：固定步长推进（dt 钳制在 advanceFixedStep 内），渲染直读 World.transforms */
  const entityLoop = (ts: number): void => {
    rafId = 0;
    if (closed) return;
    const p = page();
    if (!isEntityNative(p)) {
      entitySession = null;
      return;
    }
    const rt = runtimeSize(p);
    const world = syncEntitySession(p, rt);
    const dt = lastTs === 0 ? 0 : (ts - lastTs) / 1000;
    lastTs = ts;
    const session = entitySession;
    if (!session) return;
    const r = advanceFixedStep(world, session.clock, dt, defaultSystems());
    entitySession = { world: r.world, clock: r.clock };
    renderer.markDirty();
    renderer.render(p, vp, CHROME_OFF, { world: r.world });
    rafId = requestAnimationFrame(entityLoop);
  };

  const ensureEntityLoop = (): void => {
    if (!rafId && !closed) rafId = requestAnimationFrame(entityLoop);
  };

  /* ── 渲染 ── */
  const repaint = (): void => {
    if (closed) return;
    const p = page();
    const rt = runtimeSize(p);
    const isDesign = rt.w === p.w && rt.h === p.h;
    pageLabel.textContent = `${p.name} · ${rt.w}×${rt.h}${isDesign ? '' : ` (设计 ${p.w}×${p.h})`}`;
    backBtn.disabled = !canBack(state);

    // 实体页：切 World 驱动（固定步长 + 直读 transforms），元素交互状态机不参与
    if (isEntityNative(p)) {
      const world = syncEntitySession(p, rt);
      renderer.markDirty();
      renderer.render(p, vp, CHROME_OFF, { world });
      ensureEntityLoop();
      return;
    }
    stopEntityLoop();

    // 干净页：不可见元素与热区不画；交互元素按 hover/pressed/disabled 换肤；锚点元素映射到运行时尺寸
    const visible = p.elements.filter((el) => el.type !== 'hotspot' && isVisible(state, el));
    const elements = mapPreviewElements(visible, hoverId, pressedId).map((el) => {
      const b = runtimeBox(el, p, rt);
      return { ...el, x: b.x, y: b.y, w: b.w, h: b.h } as Element;
    });
    renderer.markDirty();
    renderer.render({ ...p, w: rt.w, h: rt.h, elements }, vp, CHROME_OFF);
  };

  const fit = (): void => {
    const p = page();
    const rt = runtimeSize(p);
    const cw = canvas.clientWidth;
    const ch = canvas.clientHeight;
    if (cw <= 0 || ch <= 0) return;
    const z = Math.min(1, (cw - 48) / rt.w, (ch - 48) / rt.h);
    vp = { zoom: z, panX: (cw - rt.w * z) / 2, panY: (ch - rt.h * z) / 2 };
    repaint();
  };

  /* ── 命中（含热区，尊重显隐覆盖，按运行时盒子） ── */
  const hit = (clientX: number, clientY: number): Element | null => {
    const p = page();
    // 实体页的点击语义由 1.5.0 script-vm 接管；本版不做元素级命中
    if (!isElementNative(p)) return null;
    const rt = runtimeSize(p);
    const pt = CanvasRenderer.toPage(clientX, clientY, canvas, vp);
    for (let i = p.elements.length - 1; i >= 0; i--) {
      const e = p.elements[i];
      if (!e || !isVisible(state, e)) continue;
      const b = runtimeBox(e, p, rt);
      if (pt.x >= b.x && pt.x <= b.x + b.w && pt.y >= b.y && pt.y <= b.y + b.h) return e;
    }
    return null;
  };

  ratioSel.addEventListener('change', () => {
    ratioMode = ratioSel.value as RatioMode;
    fit();
  });

  const clickable = (el: Element | null): boolean => {
    if (!el) return false;
    if (el.type === 'button' && el.disabled === true) return false;
    return (el.interactions?.click?.length ?? 0) > 0;
  };

  /* ── 事件 ── */
  canvas.addEventListener('mousemove', (e) => {
    const el = hit(e.clientX, e.clientY);
    const next = el && clickable(el) ? el.id : null;
    if (next !== hoverId) {
      hoverId = next;
      canvas.style.cursor = next ? 'pointer' : 'default';
      repaint();
    }
  });
  canvas.addEventListener('mousedown', (e) => {
    const el = hit(e.clientX, e.clientY);
    if (el && clickable(el)) {
      pressedId = el.id;
      repaint();
    }
  });
  canvas.addEventListener('mouseup', (e) => {
    const wasPressed = pressedId;
    pressedId = null;
    const el = hit(e.clientX, e.clientY);
    if (el && clickable(el)) {
      const next = handleClick(state, doc, el.id);
      if (next !== state) {
        state = next;
        hoverId = null;
        canvas.style.cursor = 'default';
        fit();
        return;
      }
    }
    if (wasPressed) repaint();
  });
  backBtn.addEventListener('click', () => {
    const next = goBack(state);
    if (next !== state) {
      state = next;
      fit();
    }
  });
  const exit = (): void => {
    closed = true;
    stopEntityLoop();
    window.removeEventListener('resize', fit);
    delete window.__gameuiPreview;
    overlay.remove();
  };
  overlay.querySelector('[data-exit]')?.addEventListener('click', exit);
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      exit();
      window.removeEventListener('keydown', onKey);
    }
  };
  window.addEventListener('keydown', onKey);
  window.addEventListener('resize', fit);

  // 遮罩内滚轮缩放（预览细节）
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const z = Math.min(2, Math.max(0.2, vp.zoom * (e.deltaY < 0 ? 1.12 : 0.89)));
    if (z === vp.zoom) return;
    const cw = canvas.clientWidth;
    const ch = canvas.clientHeight;
    // 以画布中心为锚缩放
    const cx = cw / 2;
    const cy = ch / 2;
    vp = {
      zoom: z,
      panX: cx - ((cx - vp.panX) / vp.zoom) * z,
      panY: cy - ((cy - vp.panY) / vp.zoom) * z,
    };
    repaint();
  }, { passive: false });

  // 等布局完成再首帧
  requestAnimationFrame(() => fit());

  // 调试/自动化句柄（e2e 与浏览器控制台用）
  window.__gameuiPreview = {
    vp: () => vp,
    state: () => state,
    world: () => entitySession?.world ?? null,
  };
}

declare global {
  interface Window {
    __gameuiPreview?: {
      vp: () => Viewport;
      state: () => PreviewState;
      world: () => World | null;
    };
  }
}

/* ── 状态样式映射 ── */

/** 交互瞬时态渲染：hoverId/pressedId 命中的元素换肤，未定义状态的元素原样返回 */
function mapPreviewElements(
  els: readonly Element[],
  hoverId: string | null,
  pressedId: string | null,
): Element[] {
  return els.map((el) => {
    if (el.states?.pressed && pressedId === el.id) return applyStyle(el, 'pressed');
    if (el.states?.hover && hoverId === el.id) return applyStyle(el, 'hover');
    if (el.type === 'button' && el.disabled === true) return applyStyle(el, 'disabled');
    return el;
  });
}

function applyStyle(el: Element, uiState: UiState): Element {
  const rs = resolveStateStyle(el, uiState);
  const out: Record<string, unknown> = { ...el };
  if (rs.fill !== undefined && 'fill' in el) out['fill'] = rs.fill;
  if (rs.textColor !== undefined && el.type === 'button') out['textColor'] = rs.textColor;
  if (rs.radius !== undefined && 'radius' in el) out['radius'] = rs.radius;
  if (rs.opacity !== undefined) out['opacity'] = rs.opacity;
  return out as unknown as Element;
}
