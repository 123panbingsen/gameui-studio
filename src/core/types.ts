/**
 * GameUI Studio — 核心文档模型类型定义
 * 所有 UI 编辑器状态的本质：页面 → 元素树，加上每个引擎关心的属性。
 * 设计原则：schema 是单一事实来源，序列化版本号从 v1 开始。
 */

/** 支持的控件类型（与 Unity/Cocos/Godot 通用控件一一对应） */
export const ELEMENT_TYPES = ['rect', 'ellipse', 'text', 'image', 'button', 'list', 'hotspot'] as const;
export type ElementType = (typeof ELEMENT_TYPES)[number];

export function isElementType(v: unknown): v is ElementType {
  return typeof v === 'string' && (ELEMENT_TYPES as readonly string[]).includes(v);
}

/** 实体溯源标签前缀：`element:button` 形式，投影据此还原原控件类型（tags 用户可写，前缀命名空间避免撞名） */
export const ELEMENT_TAG = 'element:' as const;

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

export interface PageBase {
  id: string;
  name: string;
  w: number;
  h: number;
  bg: string;
}

/** 元素原生页（旧文档缺省形态，零迁移）：elements 是事实源 */
export interface ElementPage extends PageBase {
  model?: 'elements';
  elements: Element[];
  /** 派生视图只在内存，不落盘 */
  entities?: never;
}

/** 实体原生页：entities 是事实源；元素视图一律走 resolveElements(page) 投影获取，
 *  页面本体不再携带 elements，双事实源在类型层即被禁止 */
export interface EntityPage extends PageBase {
  model: 'entities';
  entities: NativeEntity[];
  elements?: never;
}

/** 页面：判别联合。每个页面任一时刻只有一个事实源，永不双写 */
export type Page = ElementPage | EntityPage;

/* ── 实体-组件场景图（ECS-lite，1.3.0） ── */

/**
 * 变换组件：必有。
 * 坐标语义：x/y 为**父实体局部坐标**（parentId 为空时等同页面坐标），
 * w/h 为未经 scale 的基准尺寸，scaleX/scaleY 对子树乘法继承。
 * 世界坐标由 1.4.0 transformSystem 自顶向下累积，不缓存在组件里。
 */
export interface TransformComponent {
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  scaleX: number;
  scaleY: number;
  anchor?: AnchorConstraint;
}

/** 形状组件：可辨识联合的纯色矢量（与 sprite 的贴图路径互斥并存）；绘制顺序固定 shape → sprite → text */
export type ShapeComponent =
  | { shape: 'rect'; fill: string; radius?: number; stroke?: string; /** 线宽，缺省 1（导出器统一按此回落，不各猜各的） */ strokeWidth?: number }
  | { shape: 'ellipse'; fill: string; stroke?: string; /** 线宽，缺省 1 */ strokeWidth?: number };

/** 精灵组件：图片渲染（src 复用资产去重，九宫格复用 1.1.0 模型）；tint 为叠乘染色（受击闪白/阵营换色），不承担纯色填充 */
export interface SpriteComponent {
  src: string;
  fit?: 'fill' | 'cover' | 'contain';
  tint?: string;
  nineSlice?: NineSlice;
  flipX?: boolean;
  flipY?: boolean;
}

/** 文本组件：content/fontSize 必有，其余可选回落默认 */
export interface TextComponent {
  content: string;
  fontSize: number;
  color?: string;
  bold?: boolean;
  align?: 'left' | 'center' | 'right';
}

/** 碰撞组件：可辨识联合；box.w/h、circle.radius 缺省时由 transform 推导（w/h 即边长、radius 即半径），offset 相对 transform 左上角 */
export type ColliderComponent =
  | { shape: 'box'; w?: number; h?: number; offsetX: number; offsetY: number; isTrigger: boolean }
  | { shape: 'circle'; radius?: number; offsetX: number; offsetY: number; isTrigger: boolean };

/** 脚本组件：指向可视化事件图（1.5.0 交付解释器） */
export interface ScriptComponent {
  graphId: string;
}

/** 动画剪辑定义：文档级共享（与 doc.components 同构），帧名优先消费 1.1.0 图集（atlas.json TexturePacker 兼容） */
export interface AnimationClip {
  id: string;
  name: string;
  /** 图集帧名（优先）或独立资产 src */
  frames: string[];
  /** 指向 1.1.0 产出的 atlas.json */
  atlas?: string;
  fps: number;
  loop: boolean;
}

/** 动画组件：只引用剪辑定义，不含运行时状态（t/frame/playing 住 World，不进文档） */
export interface AnimatorComponent {
  clipIds: string[];
  /** 缺省取 clipIds 首个 */
  defaultClipId?: string;
  /** 播放速率，缺省 1 */
  speed?: number;
  autoPlay?: boolean;
}

/** 音频组件：channel 导出时直接映射 Unity AudioMixerGroup / Godot audio bus（缺省 'sfx'）；播放状态住 World */
export interface SoundComponent {
  src: string;
  /** 0..1，缺省 1 */
  volume?: number;
  loop?: boolean;
  autoPlay?: boolean;
  channel?: 'bgm' | 'sfx' | 'ui';
}

/** 组件袋：transform 必有，其余按需挂载（可辨识键，零 any）；绘制顺序固定 shape → sprite → text */
export interface ComponentBag {
  transform: TransformComponent;
  shape?: ShapeComponent;
  sprite?: SpriteComponent;
  text?: TextComponent;
  collider?: ColliderComponent;
  script?: ScriptComponent;
  animator?: AnimatorComponent;
  sound?: SoundComponent;
}

/** 游戏实体：id + 组件组合；parentId 扁平引用复用现有图层语义 */
export interface Entity {
  id: string;
  name: string;
  parentId?: string;
  /** 同父内排序（sibling index）；缺省按数组序。显式字段保证 reparent 不改变视觉层级，导出直接映射引擎 sibling index */
  order?: number;
  /** 实体级不透明度 0..1，对子树乘法继承（对应 Godot modulate.a / Unity CanvasGroup） */
  opacity?: number;
  components: ComponentBag;
  tags?: readonly string[];
  locked?: boolean;
  visible?: boolean;
  /**
   * 派生来源的原始元素（element-native 页面的只读派生视图专用）。
   * 不可变共享，零拷贝；投影时以它作底，几何/可见性以组件为准 → 往返无损。
   * 契约：entities-native 页面不得持有此字段（1.4.0 转换工具必须先把 states /
   * interactions / list 等语义物化为真正的组件，再剥离 legacySource）；
   * serialize 遇到带 legacySource 的实体一律视为派生视图，不落盘。
   */
  legacySource?: Element;
}

/** 场景：实体容器（Page 惰性升级后结构满足；World 同构） */
export interface Scene {
  id: string;
  name: string;
  entities: Entity[];
  /** 设计稿尺寸（实体页 = Page 尺寸）：根实体锚点解析的 design 基准；缺省 0（无锚点时无影响） */
  w?: number;
  h?: number;
}

/** 派生视图实体：必带溯源（element-native 页面 resolveEntities 的产物，只读派生、不落盘） */
export type DerivedEntity = Entity & { legacySource: Element };

/** 事实源实体：不得持有溯源。1.4.0 转换工具必须先把 states/interactions/list 等语义
 *  物化为真正的组件、生成可编译的 Element 投影，再剥离 legacySource 入库 */
export type NativeEntity = Entity & { legacySource?: never };

/** 实体原生页谓词（带类型守卫，消费端不必再看 model 字段） */
export function isEntityNative(page: Page): page is EntityPage {
  return page.model === 'entities';
}

/** 元素原生页谓词（model 缺省视为 elements） */
export function isElementNative(page: Page): page is ElementPage {
  return page.model !== 'entities';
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
  /** 动画剪辑定义库（文档级共享）；旧文档缺省为空，零迁移 */
  animations?: AnimationClip[];
}

/** 每个类型的元信息。
 *  注意 defaults 的语义：**创建新元素时的初始值**，不是投影缺字段时的回落值。
 *  投影回落请用中性值（如 radius 0），不要从 defaults 取——否则会凭空造出从未声明的样式。
 *  泛型约束保证：某控件新增必填字段时，这里漏配默认值会当场编译报错。 */
export interface ElementMeta<T extends ElementType = ElementType> {
  defaultName: string;
  icon: string;
  defaults: Omit<Extract<Element, { type: T }>, keyof BaseElement>;
}

export const ELEMENT_META: { [T in ElementType]: ElementMeta<T> } = {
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
