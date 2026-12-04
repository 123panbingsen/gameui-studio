/**
 * 资产管线 IR（Intermediate Representation）类型
 * 三阶段管线的共同契约：生图 → 解析(IR) → 代码生成
 *
 * 设计约束（对应提示词包）：
 * - 坐标一律归一化 0-1，4 位小数
 * - asset_name 必须匹配 ^[a-z][a-z0-9]*(_[a-z0-9]+)*$
 * - 所有 layer 字段必须出现，不适用填 null / {}
 * - 只描述语义与结构；像素 mask 由外部分割模型给出
 */

export type TaskType = 'ui' | 'character' | 'action';

export const NAME_RE = /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/;

/** 归一化 bbox：[x, y, w, h] */
export type BBox = [number, number, number, number];
/** 归一化点：[x, y] */
export type Point = [number, number];

export const UI_TYPES = [
  'page', 'group', 'container', 'button', 'icon', 'image', 'text', 'label', 'tag', 'badge',
  'bar', 'progress_bar', 'slider', 'joystick', 'minimap', 'card', 'list', 'list_item',
  'input', 'popup', 'toast', 'tooltip', 'divider', 'decoration', 'background',
  'animation_frame', 'unknown',
] as const;
export type UiType = (typeof UI_TYPES)[number];

export const ROLES = [
  'root', 'header', 'footer', 'nav', 'content', 'button', 'icon', 'text', 'image',
  'bar_track', 'bar_fill', 'badge', 'card', 'list', 'list_item', 'overlay', 'unknown',
] as const;
export type Role = (typeof ROLES)[number];

export const PART_TYPES = [
  'character_root', 'group', 'head', 'hair', 'face', 'eye', 'eyebrow', 'mouth', 'ear', 'neck',
  'torso', 'arm_upper', 'arm_lower', 'hand', 'leg_upper', 'leg_lower', 'foot',
  'clothing_top', 'clothing_bottom', 'coat', 'cape', 'skirt', 'accessory', 'weapon',
  'tail', 'wing', 'unknown',
] as const;
export type PartType = (typeof PART_TYPES)[number];

export const SLOTS = [
  'head', 'hair', 'face', 'body', 'top', 'bottom', 'shoes', 'gloves',
  'accessory', 'weapon', 'back', 'unknown',
] as const;
export type Slot = (typeof SLOTS)[number];

export const SIDES = ['left', 'right', 'center', 'none'] as const;
export type Side = (typeof SIDES)[number];

export const STATES = [
  'static', 'default', 'hover', 'pressed', 'disabled', 'selected', 'active', 'checked',
  'unchecked', 'loading', 'error', 'cooldown', 'locked', 'unknown',
] as const;
export type State = (typeof STATES)[number];

export const ACTION_TYPES = [
  'idle', 'walk', 'run', 'jump', 'fall', 'land', 'attack_light', 'attack_heavy', 'skill',
  'hit', 'death', 'cast', 'block', 'dodge', 'interact', 'emote', 'unknown',
] as const;
export type ActionType = (typeof ACTION_TYPES)[number];

export const EVENT_TYPES = [
  'attack_start', 'hit_frame', 'attack_end', 'footstep', 'sound', 'effect',
  'camera_shake', 'invincible_start', 'invincible_end',
  'combo_window_open', 'combo_window_close',
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export const HITBOX_SHAPES = ['box', 'sphere', 'capsule', 'polygon'] as const;
export type HitboxShape = (typeof HITBOX_SHAPES)[number];

export const FSM_STATES = [
  'idle', 'walk', 'run', 'jump', 'fall', 'land', 'attack', 'hit', 'death', 'cast',
  'block', 'dodge', 'interact',
] as const;
export type FsmState = (typeof FSM_STATES)[number];

export const EXPORT_FORMATS = ['PNG', 'SVG', 'JPG'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export const DISPLAY_MODES = ['flex', 'grid', 'absolute'] as const;
export type DisplayMode = (typeof DISPLAY_MODES)[number];

export type FillDirection = 'left_to_right' | 'right_to_left' | 'bottom_to_top' | 'top_to_bottom';

export interface Typography {
  fontFamily: string | null;
  fontSize: number | null;
  fontWeight: number | null;
  lineHeight: number | null;
  color: string | null;
  align: 'left' | 'center' | 'right' | null;
}

export interface Style {
  fill: string | null;
  stroke: string | null;
  radius: number | null;
  shadow: string | null;
  opacity: number | null;
  typography: Typography | null;
  gradient: string | null;
  blendMode: string | null;
}

export interface Layout {
  display: DisplayMode | null;
  direction: 'row' | 'column' | null;
  gap: number | null;
  padding: [number, number, number, number] | null;
  margin: [number, number, number, number] | null;
  align: string | null;
  justify: string | null;
  constraints: Record<string, unknown> | null;
  anchor: Point | null;
  responsiveHint: string | null;
  fillDirection?: FillDirection | null;
}

export interface AssetRef {
  exportFormat: ExportFormat | null;
  scales: number[];
  transparent: boolean;
  pivot: Point | null;
  nineSlice: { left: number; top: number; right: number; bottom: number } | null;
  atlasGroup: string | null;
  pixelAligned: boolean;
}

export interface CodeHint {
  suggestedTag: string | null;
  suggestedComponent: string | null;
  className: string | null;
  role: string | null;
  eventHint: string | null;
  childrenLayoutHint: string | null;
  todo: string[];
}

export interface SkeletonHint {
  boneName: string | null;
  parentBone: string | null;
  jointType: string | null;
  pivot: Point | null;
  rotationRangeHint: [number, number] | null;
}

/** 统一 layer（UI 与角色共用） */
export interface IrLayer {
  id: string;
  parent_id: string | null;
  asset_name: string;
  name_en: string;
  name_cn: string | null;
  type: UiType;
  role: Role;
  bbox: BBox;
  z_index: number;
  state: State;
  text: string | null;
  localization_key: string | null;
  style: Style;
  layout: Layout;
  asset: AssetRef;
  code_hint: CodeHint;
  part_type: PartType;
  slot: Slot;
  side: Side;
  skeleton_hint: SkeletonHint | null;
  swap_slot: string | null;
  expression_slot: string | null;
  occlusion: string | null;
  uncertain: boolean;
  confidence: number;
  notes: string | null;
  /** 重复/对称组件分组键（非 schema 要求，管线内部用于复用） */
  component_key?: string | null;
  /** 组节点不切图 */
  sliceable?: boolean;
}

export interface KeyPose {
  index: number;
  time: number;
  pose_name: string;
  bone_rotations_hint: Record<string, number> | null;
  root_offset_hint: Point | null;
  notes: string | null;
}

export interface BoneDef {
  boneName: string;
  parentBone: string | null;
  rotationRangeHint: [number, number] | null;
  constraintHint: string | null;
}

export interface AnimEvent {
  time: number;
  eventType: EventType;
  eventName: string;
  payload: Record<string, unknown> | null;
}

export interface Hitbox {
  timeStart: number;
  timeEnd: number;
  shape: HitboxShape;
  bbox: BBox;
  damageType: string | null;
  notes: string | null;
}

export interface CancelWindow {
  start: number;
  end: number;
  cancelTo: string[];
}

export interface FsmTransition {
  fromState: FsmState;
  toState: FsmState;
  condition: string;
  priority: number;
}

export interface IrAction {
  action_id: string;
  action_name: string;
  action_type: ActionType;
  loop: boolean;
  duration: number;
  fps: number;
  root_motion: boolean;
  key_poses: KeyPose[];
  bones: BoneDef[];
  events: AnimEvent[];
  hitboxes: Hitbox[];
  cancel_window: CancelWindow | null;
  state_machine: FsmTransition[];
  engine_hint: Record<string, unknown>;
  uncertain: boolean;
  confidence: number;
  notes: string | null;
}

export interface IrMeta {
  source: string | null;
  style: string | null;
  proportion: string | null;
  palette: string[];
  canvas: { w: number; h: number } | null;
  facing: 'front' | 'side' | 'back' | null;
  pose: string | null;
  engine_hint: Record<string, unknown>;
}

export interface IrDoc {
  task_type: TaskType;
  meta: IrMeta;
  layers: IrLayer[];
  actions: IrAction[];
  warnings: string[];
  errors: string[];
}

export const ROOT_ID = 'root';

/** 目标技术栈 */
export type TargetStack = 'unity_ugui' | 'unity_animator' | 'unreal_umg' | 'unreal_animbp' | 'web_react' | 'spine';

export interface CodegenResult {
  files: Array<{ path: string; content: string }>;
  assets: string[];
  components: string[];
  todos: string[];
}
