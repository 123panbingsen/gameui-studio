/**
 * GameUI Studio — 核心文档模型类型定义
 * 所有 UI 编辑器状态的本质：页面 → 元素树，加上每个引擎关心的属性。
 * 设计原则：schema 是单一事实来源，序列化版本号从 v1 开始。
 */

/** 支持的控件类型（与 Unity/Cocos/Godot 通用控件一一对应） */
export type ElementType = 'rect' | 'ellipse' | 'text' | 'image' | 'button' | 'list' | 'hotspot';

/** 文档 schema 版本号 — 每次破坏性变更递增并写迁移器 */
export const DOC_SCHEMA_VERSION = 1;

/* ── 锚点/约束（多分辨率适配） ── */

/** 锚点预设：元素相对页面边缘的吸附与拉伸策略 */
export type AnchorPreset =
  | 'top-left' | 'top-center' | 'top-right'
  | 'middle-left' | 'center' | 'middle-right'
  | 'bottom-left' | 'bottom-center' | 'bottom-right'
  | 'stretch-top' | 'stretch-bottom' | 'stretch-left' | 'stretch-right'
  | 'stretch-all';

/** stretch 类预设需要 margin；其余预设以锚点为基准保持自身尺寸 */
export interface AnchorConstraint {
  preset: AnchorPreset;
  /** 相对页面各边的边距（px），stretch 预设下决定拉伸范围 */
  margin?: { left: number; top: number; right: number; bottom: number };
}

/** 锚点预设元信息（属性面板/导出器共用） */
export interface AnchorPresetMeta {
  key: AnchorPreset;
  label: string;
  stretches: boolean;
}

export const ANCHOR_PRESETS: readonly AnchorPresetMeta[] = [
  { key: 'top-left', label: '左上', stretches: false },
  { key: 'top-center', label: '顶中', stretches: false },
  { key: 'top-right', label: '右上', stretches: false },
  { key: 'middle-left', label: '左中', stretches: false },
  { key: 'center', label: '居中', stretches: false },
  { key: 'middle-right', label: '右中', stretches: false },
  { key: 'bottom-left', label: '左下', stretches: false },
  { key: 'bottom-center', label: '底中', stretches: false },
  { key: 'bottom-right', label: '右下', stretches: false },
  { key: 'stretch-top', label: '顶部拉伸', stretches: true },
  { key: 'stretch-bottom', label: '底部拉伸', stretches: true },
  { key: 'stretch-left', label: '左侧拉伸', stretches: true },
  { key: 'stretch-right', label: '右侧拉伸', stretches: true },
  { key: 'stretch-all', label: '全屏拉伸', stretches: true },
];

/** 默认锚点：自由布局（等价 top-left，不强制吸附） */
export const DEFAULT_ANCHOR: AnchorPreset = 'top-left';

/* ── 控件状态外观 ── */

/** 状态样式覆盖：只覆盖出现的字段，其余回落到元素基础样式 */
export interface StateStyle {
  fill?: string;
  textColor?: string;
  radius?: number;
  opacity?: number;
}

/** 控件多状态（hover / pressed / disabled） */
export interface ElementStates {
  hover?: StateStyle;
  pressed?: StateStyle;
  disabled?: StateStyle;
}

/* ── 九宫格（资产闭环） ── */

/** 九宫格切边：各边内缩像素值，四角保持原尺寸、四边单向拉伸、中心双向拉伸 */
export interface NineSlice {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/* ── 交互（场景预览） ── */

/** 交互动作：点击元素后执行 */
export type InteractionAction =
  | { kind: 'navigate'; pageId: string }
  | { kind: 'show'; targetId: string }
  | { kind: 'hide'; targetId: string }
  | { kind: 'toggle'; targetId: string };

export interface ElementInteractions {
  /** 点击触发，按顺序执行动作 */
  click?: InteractionAction[];
}

/* ── 组件复用（符号系统） ── */

/**
 * 组件定义：一个可复用的「符号」。
 * template 是完整元素（含视觉样式与默认尺寸），实例通过 componentId 引用，
 * 自身只保留 id/几何/名称等实例字段，其余字段为覆盖。
 */
export interface ComponentDef {
  id: string;
  name: string;
  template: Element;
}

/** 通用几何属性 */
export interface BaseElement {
  id: string;
  type: ElementType;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation?: number;
  opacity?: number;
  locked?: boolean;
  visible?: boolean;
  anchor?: AnchorConstraint;
  states?: ElementStates;
  interactions?: ElementInteractions;
  /** 组件实例：指向 doc.components 中的模板；设置后其余样式字段为覆盖 */
  componentId?: string;
}

export interface RectElement extends BaseElement {
  type: 'rect';
  fill: string;
  radius: number;
  stroke?: string;
}

export interface EllipseElement extends BaseElement {
  type: 'ellipse';
  fill: string;
}

export interface TextElement extends BaseElement {
  type: 'text';
  text: string;
  fontSize: number;
  color: string;
  bold?: boolean;
  align?: 'left' | 'center' | 'right';
}

export interface ImageElement extends BaseElement {
  type: 'image';
  src: string;
  fit: 'fill' | 'cover' | 'contain';
  /** 九宫格切边（px）；存在且四值合法时渲染与导出均按 9 宫格拉伸 */
  nineSlice?: NineSlice;
}

export interface ButtonElement extends BaseElement {
  type: 'button';
  label: string;
  fill: string;
  textColor: string;
  radius: number;
  fontSize?: number;
  /** 逻辑禁用态：预览与导出时禁用点击 */
  disabled?: boolean;
}

export interface ListElement extends BaseElement {
  type: 'list';
  items: number;
  itemH: number;
  gap: number;
  fill: string;
  radius: number;
}

export interface HotspotElement extends BaseElement {
  type: 'hotspot';
}

export type Element =
  | RectElement
  | EllipseElement
  | TextElement
  | ImageElement
  | ButtonElement
  | ListElement
  | HotspotElement;

export interface Page {
  id: string;
  name: string;
  w: number;
  h: number;
  bg: string;
  elements: Element[];
}

export type AssetKind = 'image' | 'font' | 'spine' | 'audio';

export interface Asset {
  id: string;
  name: string;
  kind: AssetKind;
  src?: string;
}

export interface GameUIDoc {
  version: number;
  name: string;
  pages: Page[];
  assets: Asset[];
  /** 组件（符号）库；旧文档缺省为空，零迁移 */
  components?: ComponentDef[];
}

/** 每个类型元信息：默认值工厂 + 图标 + 显示名 */
export interface ElementMeta {
  defaultName: string;
  icon: string;
  defaults: Record<string, unknown>;
}

export const ELEMENT_META: Record<ElementType, ElementMeta> = {
  rect: {
    defaultName: '矩形',
    icon: '▭',
    defaults: { fill: '#2a332b', radius: 8 },
  },
  ellipse: {
    defaultName: '椭圆',
    icon: '◯',
    defaults: { fill: '#22c55e' },
  },
  text: {
    defaultName: '文本',
    icon: 'T',
    defaults: { text: '文本', fontSize: 16, color: '#e8ece8' },
  },
  image: {
    defaultName: '图片',
    icon: '🖼',
    defaults: { src: '', fit: 'fill' },
  },
  button: {
    defaultName: '按钮',
    icon: '▣',
    defaults: { label: '按钮', fill: '#22c55e', textColor: '#04140a', radius: 10, fontSize: 20 },
  },
  list: {
    defaultName: '列表',
    icon: '☰',
    defaults: { items: 5, itemH: 90, gap: 10, fill: '#161b17', radius: 12 },
  },
  hotspot: {
    defaultName: '热区',
    icon: '◔',
    defaults: {},
  },
};
