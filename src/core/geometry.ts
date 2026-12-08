/**
 * 几何工具 — 全引擎导出共用的坐标换算
 * 各引擎的锚点差异全部收敛到这里：uGUI 中心锚点、Cocos 中心偏移、Godot/其余 左上原点。
 */
import type { AnchorConstraint, AnchorPreset } from './types';

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/* ── 锚点/约束（多分辨率适配） ── */

/** 单轴约束策略：钉起点 / 钉终点 / 钉中心 / 拉伸 */
export type AxisPlan = 'start' | 'end' | 'center' | 'stretch';

/** 锚点预设 → 水平/垂直两轴的策略 */
export const PRESET_AXES: Record<AnchorPreset, { h: AxisPlan; v: AxisPlan }> = {
  'top-left': { h: 'start', v: 'start' },
  'top-center': { h: 'center', v: 'start' },
  'top-right': { h: 'end', v: 'start' },
  'middle-left': { h: 'start', v: 'center' },
  center: { h: 'center', v: 'center' },
  'middle-right': { h: 'end', v: 'center' },
  'bottom-left': { h: 'start', v: 'end' },
  'bottom-center': { h: 'center', v: 'end' },
  'bottom-right': { h: 'end', v: 'end' },
  'stretch-top': { h: 'stretch', v: 'start' },
  'stretch-bottom': { h: 'stretch', v: 'end' },
  'stretch-left': { h: 'start', v: 'stretch' },
  'stretch-right': { h: 'end', v: 'stretch' },
  'stretch-all': { h: 'stretch', v: 'stretch' },
};

/** 元素在设计稿中到页面四边的距离（stretch 预设的缺省边距） */
export interface AnchorExtents {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export function anchorExtents(el: Box, design: { w: number; h: number }): AnchorExtents {
  return {
    left: el.x,
    top: el.y,
    right: design.w - el.x - el.w,
    bottom: design.h - el.y - el.h,
  };
}

/**
 * 把设计稿坐标下的元素按锚点约束映射到运行时尺寸。
 * - 无 anchor 或 preset='top-left'：原样返回（左上角自由布局）
 * - start/end/center 轴：保持到对应边/中心的像素偏移，尺寸不变
 * - stretch 轴：按边距（缺省用设计稿中的四边距离）拉伸填充
 * 设计稿尺寸与运行时尺寸一致时，结果与元素原位置重合。
 *
 * 空间语义：el/design/runtime 必须同属**锚点容器**的局部坐标空间——
 * 根元素传页面矩形；嵌套元素传父实体锚点解析后的局部矩形（此时 margin 是父局部单位，
 * 会被父链 scale 一并放大，与 uGUI offsetMin/offsetMax 在父局部空间的行为一致）。
 */
export function anchoredBox(
  el: Box & { anchor?: AnchorConstraint },
  design: { w: number; h: number },
  runtime: { w: number; h: number },
): Box {
  const base = { x: el.x, y: el.y, w: el.w, h: el.h };
  const a = el.anchor;
  if (!a || a.preset === 'top-left') return base;

  const axes = PRESET_AXES[a.preset];
  const ext = anchorExtents(el, design);
  const m = a.margin ?? { left: ext.left, top: ext.top, right: ext.right, bottom: ext.bottom };
  const out = { ...base };

  // 水平轴
  if (axes.h === 'start') out.x = el.x;
  else if (axes.h === 'end') out.x = runtime.w - ext.right - el.w;
  else if (axes.h === 'center') {
    const cx = el.x + el.w / 2 - design.w / 2;
    out.x = runtime.w / 2 + cx - el.w / 2;
  } else {
    out.x = m.left;
    out.w = Math.max(0, runtime.w - m.left - m.right);
  }

  // 垂直轴
  if (axes.v === 'start') out.y = el.y;
  else if (axes.v === 'end') out.y = runtime.h - ext.bottom - el.h;
  else if (axes.v === 'center') {
    const cy = el.y + el.h / 2 - design.h / 2;
    out.y = runtime.h / 2 + cy - el.h / 2;
  } else {
    out.y = m.top;
    out.h = Math.max(0, runtime.h - m.top - m.bottom);
  }

  return out;
}

/** 左上原点 → 中心点（uGUI anchoredPosition，画布中心为原点） */
export function toCenterAnchor(el: Box, page: { w: number; h: number }): { cx: number; cy: number } {
  return { cx: el.x + el.w / 2 - page.w / 2, cy: page.h / 2 - el.y - el.h / 2 };
}

/** 颜色解析：#rgb/#rrggbb → {r,g,b,a}，非法输入回退白色 */
export interface RGBA {
  r: number;
  g: number;
  b: number;
  a: number;
}

export function parseHex(hex: string | undefined): RGBA {
  const fallback: RGBA = { r: 255, g: 255, b: 255, a: 1 };
  if (!hex) return fallback;
  let h = hex.replace('#', '');
  if (h.length === 3) h = h
    .split('')
    .map((c) => c + c)
    .join('');
  if (h.length === 6) h += 'ff';
  if (h.length !== 8) return fallback;
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  const a = parseInt(h.slice(6, 8), 16) / 255;
  if ([r, g, b].some(Number.isNaN)) return fallback;
  return { r, g, b, a };
}

export function hexToUnity32(hex: string | undefined): string {
  const { r, g, b } = parseHex(hex);
  return `new Color32(${r}, ${g}, ${b}, 255)`;
}

export function hexToGodot(hex: string | undefined): string {
  const { r, g, b } = parseHex(hex);
  return `${(r / 255).toFixed(3)}, ${(g / 255).toFixed(3)}, ${(b / 255).toFixed(3)}, 1`;
}

export function hexToFlutter(hex: string | undefined): string {
  const { r, g, b, a } = parseHex(hex);
  return `Color(0x${Math.round(a * 255).toString(16).padStart(2, '0')}${[r, g, b]
    .map((v) => v.toString(16).padStart(2, '0'))
    .join('')})`;
}

export function hexToSwift(hex: string | undefined): string {
  const { r, g, b, a } = parseHex(hex);
  return `Color(red: ${(r / 255).toFixed(3)}, green: ${(g / 255).toFixed(3)}, blue: ${(b / 255).toFixed(3)}, opacity: ${a.toFixed(2)})`;
}

/** 代码生成用的字符串转义（各语言共用基础版） */
export function escString(s: string, quote: '"' | "'"): string {
  const q = quote === '"' ? '"' : "'";
  return s
    .replace(/\\/g, '\\\\')
    .replace(new RegExp(q, 'g'), `\\${q}`)
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '');
}

/** 缩放限制 */
export function clampZoom(z: number, min = 0.08, max = 4): number {
  return Math.min(max, Math.max(min, z));
}

/** 网格对齐 */
export function snap(v: number, grid: number): number {
  return Math.round(v / grid) * grid;
}

/** 元素 fill 安全访问（跨类型） */
export function elFill(el: unknown): string {
  const v = (el as { fill?: unknown }).fill;
  return typeof v === 'string' ? v : '#1a1f1b';
}

/** 元素 radius 安全访问（跨类型） */
export function elRadius(el: unknown): number {
  const v = (el as { radius?: unknown }).radius;
  return typeof v === 'number' ? v : 0;
}
