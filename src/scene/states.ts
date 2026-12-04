/**
 * 控件状态样式解析 — 预览渲染用（零 DOM 依赖）
 * normal 取元素自身外观；hover/pressed/disabled 用 el.states 覆盖对应字段，
 * 未覆盖字段回落 normal 值；禁用按钮强制按 disabled 外观解析。
 */
import type { Element, StateStyle } from '../core/types';

export type UiState = 'normal' | 'hover' | 'pressed' | 'disabled';

export interface ResolvedStyle {
  fill?: string;
  textColor?: string;
  radius?: number;
  opacity?: number;
}

/** 元素 normal 外观：按字段存在性跨类型安全读取 */
function baseStyle(el: Element): ResolvedStyle {
  const base: ResolvedStyle = {};
  if ('fill' in el) base.fill = el.fill;
  if ('textColor' in el) base.textColor = el.textColor;
  if ('radius' in el) base.radius = el.radius;
  if (el.opacity !== undefined) base.opacity = el.opacity;
  return base;
}

/** overlay 中出现的字段覆盖 base，未出现的字段保持 base 回落值 */
function mergeOverlay(base: ResolvedStyle, overlay: StateStyle): ResolvedStyle {
  const merged: ResolvedStyle = { ...base };
  if (overlay.fill !== undefined) merged.fill = overlay.fill;
  if (overlay.textColor !== undefined) merged.textColor = overlay.textColor;
  if (overlay.radius !== undefined) merged.radius = overlay.radius;
  if (overlay.opacity !== undefined) merged.opacity = overlay.opacity;
  return merged;
}

/** 解析元素在指定 UI 状态下的渲染样式 */
export function resolveStateStyle(el: Element, state: UiState): ResolvedStyle {
  const base = baseStyle(el);
  // 禁用按钮：任何请求都强制解析为 disabled 外观（states.disabled 缺省时回落 normal）
  const requested: UiState = el.type === 'button' && el.disabled === true ? 'disabled' : state;
  if (requested === 'normal') return base;
  const overlay = el.states?.[requested];
  return overlay ? mergeOverlay(base, overlay) : base;
}
