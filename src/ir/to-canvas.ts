/**
 * IR → 画布适配器
 *
 * 把资产管线 IR 还原成编辑器可以直接渲染的 Page / Element：
 * - 归一化坐标 × 画布尺寸，四舍五入到整像素
 * - UI 类型反向映射成 ElementType，未知类型统一回退 rect
 * - 元素几何/样式缺省时交给 createElement 的类型默认值兜底
 * - 不假设 task_type 一定是 'ui'：角色、动作的 layers 也照转，不抛错
 */
import { createElement } from '../core/doc';
import type { Element, ElementPage, ElementType } from '../core/types';
import type { IdGen } from '../core/id';
import type { BBox, IrDoc, IrLayer, UiType } from './types';
import { ROOT_ID } from './types';

/** IR 没给 canvas 时的默认画布 */
export const DEFAULT_CANVAS_W = 750;
export const DEFAULT_CANVAS_H = 1334;
/** 新页面默认底色 */
export const DEFAULT_PAGE_BG = '#0b0f0d';

/** IR 类型 → Element 类型（其余一律 rect） */
const UI_TO_ELEMENT: Record<UiType, ElementType> = {
  page: 'rect',
  group: 'rect',
  container: 'rect',
  button: 'button',
  icon: 'rect',
  image: 'image',
  text: 'text',
  label: 'rect',
  tag: 'rect',
  badge: 'rect',
  bar: 'rect',
  progress_bar: 'rect',
  slider: 'rect',
  joystick: 'rect',
  minimap: 'rect',
  card: 'rect',
  list: 'list',
  list_item: 'rect',
  input: 'rect',
  popup: 'rect',
  toast: 'rect',
  tooltip: 'rect',
  divider: 'rect',
  decoration: 'ellipse',
  background: 'rect',
  animation_frame: 'ellipse',
  unknown: 'rect',
};

/** 反向类型映射，运行期遇到非法 type 也回退 rect */
export function elementTypeOf(type: UiType | string): ElementType {
  return UI_TO_ELEMENT[type as UiType] ?? 'rect';
}

/** 画布尺寸：优先 meta.canvas，非法/缺失时回落默认 750x1334 */
function canvasOf(ir: IrDoc): { w: number; h: number } {
  const canvas = ir.meta?.canvas ?? null;
  const w = canvas && Number.isFinite(canvas.w) && canvas.w > 0 ? canvas.w : DEFAULT_CANVAS_W;
  const h = canvas && Number.isFinite(canvas.h) && canvas.h > 0 ? canvas.h : DEFAULT_CANVAS_H;
  return { w, h };
}

/** 归一化比值 → 整像素 */
function px(ratio: number, total: number): number {
  if (!Number.isFinite(ratio) || !Number.isFinite(total)) return 0;
  return Math.round(ratio * total);
}

/** bbox 运行时容错：缺失或长度不对时当零矩形 */
function bboxOf(layer: IrLayer): BBox {
  const raw = layer.bbox;
  if (Array.isArray(raw) && raw.length === 4) return raw as BBox;
  return [0, 0, 0, 0];
}

function clamp01(value: number): number {
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

/** 展示名：name_cn ?? name_en（空串视为缺省），最后兜底 asset_name */
function displayName(layer: IrLayer): string {
  const cn = layer.name_cn;
  if (typeof cn === 'string' && cn.length > 0) return cn;
  const en = layer.name_en;
  if (typeof en === 'string' && en.length > 0) return en;
  const asset = layer.asset_name;
  if (typeof asset === 'string' && asset.length > 0) return asset;
  return 'layer';
}

/** 单个 IrLayer → Element */
function layerToElement(layer: IrLayer, canvasW: number, canvasH: number, ids: IdGen): Element {
  const bbox = bboxOf(layer);
  const type = elementTypeOf(layer.type);
  const name = displayName(layer);
  const overrides: Record<string, unknown> = { name };

  const fill = layer.style?.fill ?? null;
  if (typeof fill === 'string' && fill.length > 0) overrides['fill'] = fill;

  const radius = layer.style?.radius ?? null;
  if (typeof radius === 'number' && Number.isFinite(radius)) overrides['radius'] = radius;

  const opacity = layer.style?.opacity ?? null;
  if (typeof opacity === 'number' && Number.isFinite(opacity)) overrides['opacity'] = clamp01(opacity);

  if (type === 'text') {
    overrides['text'] = layer.text ?? '';
    const typography = layer.style?.typography ?? null;
    if (typography) {
      if (typeof typography.fontSize === 'number' && Number.isFinite(typography.fontSize)) {
        overrides['fontSize'] = typography.fontSize;
      }
      if (typeof typography.color === 'string' && typography.color.length > 0) {
        overrides['color'] = typography.color;
      }
      if (typography.align) overrides['align'] = typography.align;
      if (typeof typography.fontWeight === 'number' && typography.fontWeight >= 600) {
        overrides['bold'] = true;
      }
    }
  }

  // button 的文案与展示名同源：name_cn || name_en
  if (type === 'button') overrides['label'] = name;

  // 图片九宫格：bbox 归一化 → 元素 px 切边（bbox 宽高即元素几何）
  if (type === 'image') {
    const w = px(bbox[2], canvasW);
    const h = px(bbox[3], canvasH);
    const ns = layer.asset?.nineSlice;
    if (ns && w > 0 && h > 0) {
      const l = Math.round(ns.left * w);
      const r = Math.round(ns.right * w);
      const tp = Math.round(ns.top * h);
      const b = Math.round(ns.bottom * h);
      if (l + r < w && tp + b < h) {
        overrides['nineSlice'] = { left: l, top: tp, right: r, bottom: b };
      }
    }
  }

  return createElement(
    ids,
    type,
    {
      x: px(bbox[0], canvasW),
      y: px(bbox[1], canvasH),
      w: px(bbox[2], canvasW),
      h: px(bbox[3], canvasH),
    },
    overrides,
  );
}

/**
 * IR 文档 → 画布页面
 * root 层只承载页面尺寸，不生成元素。
 */
export function irToPage(ir: IrDoc, ids: IdGen, name?: string): ElementPage {
  const { w, h } = canvasOf(ir);
  const elements: Element[] = [];
  for (const layer of ir.layers ?? []) {
    if (layer.id === ROOT_ID) continue;
    elements.push(layerToElement(layer, w, h, ids));
  }
  return {
    id: ids.next('pg'),
    name: name ?? 'Page',
    w,
    h,
    bg: DEFAULT_PAGE_BG,
    elements,
  };
}
