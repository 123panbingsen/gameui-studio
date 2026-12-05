/**
 * 场景预览运行时 — 纯状态机（零 DOM 依赖，可直接单测）
 * 管理三件事：当前页、跳转历史栈、元素显隐覆盖表。
 * 不可变原则贯穿：任何未发生变化的路径一律返回原引用。
 */
import type { Element, GameUIDoc, InteractionAction } from '../core/types';
import { resolveElements } from '../core/scene-graph';
import { resolvePage } from '../core/resolve';

export interface PreviewState {
  /** 当前页 id */
  pageId: string;
  /** 跳转历史栈（不含当前页） */
  history: string[];
  /** 元素显隐覆盖表（元素 id → 是否可见），未覆盖回落元素自身 visible */
  visibility: Record<string, boolean>;
}

/** 创建预览初始状态：默认停在文档第一页；startPageId 无效时回落第一页 */
export function createPreviewState(doc: GameUIDoc, startPageId?: string): PreviewState {
  const first = doc.pages[0];
  if (!first) throw new Error('createPreviewState: doc.pages must not be empty');
  const pageId =
    startPageId !== undefined && doc.pages.some((p) => p.id === startPageId)
      ? startPageId
      : first.id;
  return { pageId, history: [], visibility: {} };
}

/** 当前页元素列表（按文档绘制顺序；组件实例已物化） */
export function currentElements(state: PreviewState, doc: GameUIDoc): Element[] {
  const page = doc.pages.find((p) => p.id === state.pageId);
  if (!page) return [];
  const resolved = resolvePage(page, doc.components);
  return [...resolved.elements];
}

/** 元素是否可见：覆盖表优先，缺省回落 visible !== false */
export function isVisible(state: PreviewState, el: Element): boolean {
  return state.visibility[el.id] ?? (el.visible !== false);
}

/**
 * 点击命中元素并依次执行其 interactions.click 动作序列。
 * 命中元素不存在 / 无 click 动作 / 按钮禁用 → 返回原 state（引用相等）；
 * 动作全部被忽略（目标不存在）时同样返回原引用。
 */
export function handleClick(state: PreviewState, doc: GameUIDoc, elementId: string): PreviewState {
  const el = findElementOnPage(doc, state.pageId, elementId);
  const actions = el?.interactions?.click;
  if (!el || !actions || actions.length === 0) return state;
  if (el.type === 'button' && el.disabled === true) return state;

  let next = state;
  for (const action of actions) {
    next = applyAction(next, doc, action);
  }
  return next;
}

/** 返回上一页：history 弹栈、覆盖表清空；空栈返回原引用 */
export function goBack(state: PreviewState): PreviewState {
  const last = state.history.at(-1);
  if (last === undefined) return state;
  return { pageId: last, history: state.history.slice(0, -1), visibility: {} };
}

/** 是否可回退（历史栈非空） */
export function canBack(state: PreviewState): boolean {
  return state.history.length > 0;
}

/* ── 内部工具 ── */

/** 在指定页上查找元素 */
function findElementOnPage(doc: GameUIDoc, pageId: string, elId: string): Element | undefined {
  const page = doc.pages.find((p) => p.id === pageId);
  return page ? resolveElements(page).find((e) => e.id === elId) : undefined;
}

/** 执行单个交互动作；动作被忽略时返回原引用 */
function applyAction(state: PreviewState, doc: GameUIDoc, action: InteractionAction): PreviewState {
  switch (action.kind) {
    case 'navigate': {
      // 目标页存在才跳转：当前页入 history、切页、覆盖表重置；目标不存在则忽略
      if (!doc.pages.some((p) => p.id === action.pageId)) return state;
      return { pageId: action.pageId, history: [...state.history, state.pageId], visibility: {} };
    }
    case 'show':
      return applyVisibility(state, doc, action.targetId, true);
    case 'hide':
      return applyVisibility(state, doc, action.targetId, false);
    case 'toggle': {
      // 翻转目标当前可见性（覆盖表优先于基础 visible）
      const target = findElementOnPage(doc, state.pageId, action.targetId);
      if (!target) return state;
      const visible = !isVisible(state, target);
      return { ...state, visibility: { ...state.visibility, [action.targetId]: visible } };
    }
  }
}

/** 写入显隐覆盖表；目标元素不在当前页则忽略，返回原引用 */
function applyVisibility(
  state: PreviewState,
  doc: GameUIDoc,
  targetId: string,
  visible: boolean,
): PreviewState {
  if (!findElementOnPage(doc, state.pageId, targetId)) return state;
  return { ...state, visibility: { ...state.visibility, [targetId]: visible } };
}
