/**
 * 画布 → IR 适配器
 *
 * 把编辑器里的 Page / Element（扁平元素数组 + 像素坐标）翻译成资产管线 IR：
 * - 坐标归一化到 0-1，4 位小数，越界 clamp
 * - asset_name 按 NAME_RE 规则由 element.name 生成
 * - 每个 Element 一个 IrLayer，parent_id 全部指向 root（本项目元素是扁平的）
 * - 所有 IrLayer 必有字段都显式落值，不出现 undefined
 */
import type { Element, ElementType, Page } from '../core/types';
import { resolveElements } from '../core/scene-graph';
import type { IdGen } from '../core/id';
import type {
  AssetRef,
  BBox,
  CodeHint,
  IrDoc,
  IrLayer,
  Layout,
  Role,
  Style,
  Typography,
  UiType,
} from './types';
import { NAME_RE, ROOT_ID } from './types';

/** 名称无法推导出合法 asset_name 时的兜底 */
export const UNKNOWN_ASSET_NAME = 'unknown';

/** 归一化精度：4 位小数 */
const PRECISION = 10000;

/**
 * element.name → 合法 asset_name
 * 小写 → 非字母数字转下划线 → 折叠重复下划线 → 去首尾下划线 → 首字符非字母补 el_ → 仍不合法则 unknown
 */
export function slugifyAssetName(raw: string): string {
  if (typeof raw !== 'string') return UNKNOWN_ASSET_NAME;
  const squeezed = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (squeezed.length === 0) return UNKNOWN_ASSET_NAME;
  const prefixed = /^[a-z]/.test(squeezed) ? squeezed : `el_${squeezed}`;
  return NAME_RE.test(prefixed) ? prefixed : UNKNOWN_ASSET_NAME;
}

/** 把比值截断到 [0,1] 并保留 4 位小数，顺带消灭 -0 */
function normalize(value: number, total: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(total) || total <= 0) return 0;
  const ratio = value / total;
  if (ratio <= 0) return 0;
  if (ratio >= 1) return 1;
  return Math.round(ratio * PRECISION) / PRECISION;
}

/** 最小可见尺寸：bbox.w / bbox.h 必须大于 0（IR 校验要求） */
const MIN_SPAN = 1 / PRECISION;

/** 起点：clamp 到 [0, 1-MIN_SPAN]，给尺寸留出至少最小可见量 */
function normalizeStart(value: number, total: number): number {
  return Math.min(normalize(value, total), 1 - MIN_SPAN);
}

/** 尺寸：至少 MIN_SPAN，且按 [起点, 1] 的剩余空间封顶，保证 x+w ≤ 1（不触发 bbox 溢出） */
function normalizeSpan(value: number, start: number, total: number): number {
  const span = normalize(value, total);
  const limit = Math.round((1 - start) * PRECISION) / PRECISION;
  if (span < MIN_SPAN) return MIN_SPAN;
  if (span > limit) return limit;
  return span;
}

/** 空 style（每个 layer 各拿一份新对象，避免跨层别名） */
export function defaultStyle(): Style {
  return {
    fill: null,
    stroke: null,
    radius: null,
    shadow: null,
    opacity: null,
    typography: null,
    gradient: null,
    blendMode: null,
  };
}

/** 空 layout（本项目是扁平绝对定位，布局语义留空给下游推断） */
export function defaultLayout(): Layout {
  return {
    display: null,
    direction: null,
    gap: null,
    padding: null,
    margin: null,
    align: null,
    justify: null,
    constraints: null,
    anchor: null,
    responsiveHint: null,
  };
}

/** 空 asset 引用 */
export function defaultAssetRef(): AssetRef {
  return {
    exportFormat: null,
    scales: [],
    transparent: false,
    pivot: null,
    nineSlice: null,
    atlasGroup: null,
    pixelAligned: false,
  };
}

/** 空代码提示 */
export function defaultCodeHint(): CodeHint {
  return {
    suggestedTag: null,
    suggestedComponent: null,
    className: null,
    role: null,
    eventHint: null,
    childrenLayoutHint: null,
    todo: [],
  };
}

/** 元素类型 → IR 类型 */
const TYPE_MAP: Record<ElementType, UiType> = {
  rect: 'container',
  ellipse: 'decoration',
  text: 'text',
  image: 'image',
  button: 'button',
  list: 'list',
  hotspot: 'container',
};

function elementRole(el: Element): Role {
  if (el.type === 'button') return 'button';
  if (el.type === 'text') return 'text';
  return 'unknown';
}

function elementFill(el: Element): string | null {
  switch (el.type) {
    case 'rect':
    case 'ellipse':
    case 'button':
    case 'list':
      return el.fill;
    default:
      return null;
  }
}

function elementStroke(el: Element): string | null {
  return el.type === 'rect' ? (el.stroke ?? null) : null;
}

function elementRadius(el: Element): number | null {
  switch (el.type) {
    case 'rect':
    case 'button':
    case 'list':
      return el.radius;
    default:
      return null;
  }
}

function elementOpacity(el: Element): number | null {
  const value = el.opacity;
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.round(value * PRECISION) / PRECISION;
}

function elementTypography(el: Element): Typography | null {
  if (el.type !== 'text') return null;
  return {
    fontFamily: null,
    fontSize: el.fontSize,
    fontWeight: el.bold === true ? 700 : null,
    lineHeight: null,
    color: el.color,
    align: el.align ?? null,
  };
}

function elementText(el: Element): string | null {
  return el.type === 'text' ? el.text : null;
}

/** 根层：整页容器 */
function rootLayer(): IrLayer {
  return {
    id: ROOT_ID,
    parent_id: null,
    asset_name: ROOT_ID,
    name_en: ROOT_ID,
    name_cn: null,
    type: 'page',
    role: 'root',
    bbox: [0, 0, 1, 1],
    z_index: 0,
    state: 'static',
    text: null,
    localization_key: null,
    style: defaultStyle(),
    layout: defaultLayout(),
    asset: defaultAssetRef(),
    code_hint: defaultCodeHint(),
    // 画布根不是角色骨骼，character_root 不适用 → group
    part_type: 'group',
    slot: 'unknown',
    side: 'none',
    skeleton_hint: null,
    swap_slot: null,
    expression_slot: null,
    occlusion: null,
    uncertain: false,
    confidence: 0,
    notes: null,
    component_key: null,
    sliceable: false,
  };
}

/** 单个元素 → IrLayer */
function elementToLayer(el: Element, index: number, page: Page, ids: IdGen): IrLayer {
  const style = defaultStyle();
  style.fill = elementFill(el);
  style.stroke = elementStroke(el);
  style.radius = elementRadius(el);
  style.opacity = elementOpacity(el);
  style.typography = elementTypography(el);

  const type = TYPE_MAP[el.type];
  const slug = slugifyAssetName(el.name);
  // 中文名无法推导 ASCII 名时，退化为「类型+序号」的可读名（比 unknown 有用得多）
  const assetName =
    slug === UNKNOWN_ASSET_NAME ? `${type}_${String(index + 1).padStart(2, '0')}` : slug;
  const rawName = typeof el.name === 'string' && el.name.length > 0 ? el.name : null;
  const x = normalizeStart(el.x, page.w);
  const y = normalizeStart(el.y, page.h);

  // 图片元素：九宫格 px 切边 → bbox 归一化（校验要求 left+right < 1、top+bottom < 1，不满足留在 null）
  const asset = defaultAssetRef();
  if (el.type === 'image' && el.src) {
    asset.exportFormat = 'PNG';
    asset.scales = [1];
    if (el.nineSlice && el.w > 0 && el.h > 0) {
      const l = el.nineSlice.left / el.w;
      const r = el.nineSlice.right / el.w;
      const tp = el.nineSlice.top / el.h;
      const b = el.nineSlice.bottom / el.h;
      if (l + r < 1 && tp + b < 1) {
        asset.nineSlice = {
          left: Math.round(l * PRECISION) / PRECISION,
          top: Math.round(tp * PRECISION) / PRECISION,
          right: Math.round(r * PRECISION) / PRECISION,
          bottom: Math.round(b * PRECISION) / PRECISION,
        };
      }
    }
  }

  return {
    id: ids.next('layer'),
    parent_id: ROOT_ID,
    asset_name: assetName,
    name_en: assetName,
    name_cn: rawName,
    type,
    role: elementRole(el),
    bbox: [
      x,
      y,
      normalizeSpan(el.w, x, page.w),
      normalizeSpan(el.h, y, page.h),
    ] as BBox,
    z_index: index + 1,
    state: 'static',
    text: elementText(el),
    localization_key: null,
    style,
    layout: defaultLayout(),
    asset,
    code_hint: defaultCodeHint(),
    part_type: 'unknown',
    slot: 'unknown',
    side: 'none',
    skeleton_hint: null,
    swap_slot: null,
    expression_slot: null,
    occlusion: null,
    uncertain: false,
    confidence: 0,
    notes: null,
    component_key: null,
    sliceable: type !== 'page' && type !== 'group' && type !== 'container',
  };
}

/**
 * 画布页面 → IR 文档
 * root 层固定第一项（z_index 0），元素按数组顺序 z_index 递增（1 起）。
 */
export function pageToIr(page: Page, ids: IdGen): IrDoc {
  const layers: IrLayer[] = [rootLayer()];
  const elements = resolveElements(page);
  elements.forEach((el, index) => {
    layers.push(elementToLayer(el, index, page, ids));
  });

  return {
    task_type: 'ui',
    meta: {
      source: page.name,
      style: null,
      proportion: null,
      palette: [],
      canvas: { w: page.w, h: page.h },
      facing: null,
      pose: null,
      engine_hint: {},
    },
    layers,
    actions: [],
    warnings: [],
    errors: [],
  };
}
