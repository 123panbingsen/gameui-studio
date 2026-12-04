/**
 * IR（Intermediate Representation）JSON Schema 常量
 *
 * 三阶段管线（生图 → 解析(IR) → 代码生成）的外层契约：
 * - 坐标一律归一化 0-1
 * - asset_name 必须匹配 ^[a-z][a-z0-9]*(_[a-z0-9]+)*$
 * - layer 的全部字段都必须出现，不适用填 null / {}
 *
 * 这里只描述结构、枚举与必填字段；跨字段语义规则（bbox 溢出、父子环、
 * root 约束、九宫格越界等）由 validate.ts 负责，两者保持同一份字段清单。
 */

import { ACTION_TYPES, PART_TYPES, ROLES, SIDES, SLOTS, STATES, UI_TYPES } from './types';

/** IR 的 task_type 允许值（与 types.ts 的 TaskType 一一对应）。 */
export const TASK_TYPES = ['ui', 'character', 'action'] as const;

/** 极简 JSON Schema 子集类型；不用 any，同时保证嵌套 properties 可读。 */
export interface JsonSchemaNode {
  readonly $schema?: string;
  readonly title?: string;
  readonly description?: string;
  readonly type?: string | readonly string[];
  readonly enum?: readonly (string | number | boolean | null)[];
  readonly const?: string | number | boolean | null;
  readonly required?: readonly string[];
  readonly properties?: Readonly<Record<string, JsonSchemaNode>>;
  readonly items?: JsonSchemaNode;
  readonly additionalProperties?: boolean | JsonSchemaNode;
  readonly minItems?: number;
  readonly maxItems?: number;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly pattern?: string;
  readonly default?: unknown;
  readonly deprecated?: boolean;
}

/**
 * IrLayer 的全部字段名。
 *
 * 提示词包要求「不适用也要出现」：这里按 types.ts 中 IrLayer 的声明顺序
 * 列出每一个字段（含管线内部使用的 component_key / sliceable），
 * validate.ts 逐条检查是否缺字段，IR_JSON_SCHEMA 直接复用它作为 required。
 */
export const LAYER_REQUIRED_FIELDS = [
  'id',
  'parent_id',
  'asset_name',
  'name_en',
  'name_cn',
  'type',
  'role',
  'bbox',
  'z_index',
  'state',
  'text',
  'localization_key',
  'style',
  'layout',
  'asset',
  'code_hint',
  'part_type',
  'slot',
  'side',
  'skeleton_hint',
  'swap_slot',
  'expression_slot',
  'occlusion',
  'uncertain',
  'confidence',
  'notes',
  'component_key',
  'sliceable',
];

/** IrAction 的必填字段名（动作类型任务使用）。 */
const ACTION_REQUIRED_FIELDS = [
  'action_id',
  'action_name',
  'action_type',
  'loop',
  'duration',
  'fps',
  'root_motion',
  'key_poses',
  'bones',
  'events',
  'hitboxes',
  'cancel_window',
  'state_machine',
  'engine_hint',
  'uncertain',
  'confidence',
  'notes',
];

/** IrMeta 的必填字段名。 */
const META_REQUIRED_FIELDS = [
  'source',
  'style',
  'proportion',
  'palette',
  'canvas',
  'facing',
  'pose',
  'engine_hint',
];

/** IrDoc 的根必填字段名。 */
const DOC_REQUIRED_FIELDS = ['task_type', 'meta', 'layers', 'actions', 'warnings', 'errors'];

/**
 * IrDoc 的 JSON Schema。
 *
 * 普通对象常量，`as const satisfies JsonSchemaNode` 保证结构自洽且字面量精确，
 * 可直接 JSON.stringify 交给外部模型 / 工具链当输出契约。
 */
export const IR_JSON_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'GameUI Studio IR (IrDoc)',
  description: '生图 → 解析(IR) → 代码生成三阶段共用的中间表示；坐标归一化 0-1。',
  type: 'object',
  required: DOC_REQUIRED_FIELDS,
  additionalProperties: true,
  properties: {
    task_type: {
      type: 'string',
      enum: TASK_TYPES,
      description: '任务类型：ui / character / action，决定 layers 与 actions 的语义。',
    },
    meta: {
      type: 'object',
      required: META_REQUIRED_FIELDS,
      additionalProperties: true,
      properties: {
        source: { type: ['string', 'null'] },
        style: { type: ['string', 'null'] },
        proportion: { type: ['string', 'null'] },
        palette: { type: 'array', items: { type: 'string' } },
        canvas: {
          type: ['object', 'null'],
          properties: {
            w: { type: 'number' },
            h: { type: 'number' },
          },
          additionalProperties: true,
        },
        facing: { type: ['string', 'null'], enum: ['front', 'side', 'back', null] },
        pose: { type: ['string', 'null'] },
        engine_hint: { type: 'object', additionalProperties: true },
      },
    },
    layers: {
      type: 'array',
      description: '图层 / 部件列表；根层 id 固定为 "root"，bbox 为 [0,0,1,1]。',
      items: {
        type: 'object',
        required: LAYER_REQUIRED_FIELDS,
        additionalProperties: true,
        properties: {
          id: { type: 'string', description: '层唯一 id；根层固定 "root"。' },
          parent_id: { type: ['string', 'null'], description: '父层 id；根层为 null。' },
          asset_name: {
            type: 'string',
            pattern: '^[a-z][a-z0-9]*(_[a-z0-9]+)*$',
            description: '产物文件名（snake_case）。',
          },
          name_en: { type: 'string' },
          name_cn: { type: ['string', 'null'] },
          type: { type: 'string', enum: UI_TYPES },
          role: { type: 'string', enum: ROLES },
          bbox: {
            type: 'array',
            description: '归一化 [x, y, w, h]；x/y ∈ [0,1]，w/h ∈ (0,1]。',
            minItems: 4,
            maxItems: 4,
            items: { type: 'number', minimum: 0, maximum: 1 },
          },
          z_index: { type: 'integer', description: '绘制顺序；根层为 0。' },
          state: { type: 'string', enum: STATES },
          text: { type: ['string', 'null'] },
          localization_key: { type: ['string', 'null'] },
          style: { type: 'object', additionalProperties: true },
          layout: { type: 'object', additionalProperties: true },
          asset: {
            type: 'object',
            additionalProperties: true,
            properties: {
              exportFormat: { type: ['string', 'null'] },
              scales: { type: 'array', items: { type: 'number' } },
              transparent: { type: 'boolean' },
              pivot: {
                type: ['array', 'null'],
                minItems: 2,
                maxItems: 2,
                items: { type: 'number', minimum: 0, maximum: 1 },
              },
              nineSlice: {
                type: ['object', 'null'],
                properties: {
                  left: { type: 'number' },
                  top: { type: 'number' },
                  right: { type: 'number' },
                  bottom: { type: 'number' },
                },
                additionalProperties: true,
              },
              atlasGroup: { type: ['string', 'null'] },
              pixelAligned: { type: 'boolean' },
            },
          },
          code_hint: { type: 'object', additionalProperties: true },
          part_type: { type: 'string', enum: PART_TYPES },
          slot: { type: 'string', enum: SLOTS },
          side: { type: 'string', enum: SIDES },
          skeleton_hint: { type: ['object', 'null'] },
          swap_slot: { type: ['string', 'null'] },
          expression_slot: { type: ['string', 'null'] },
          occlusion: { type: ['string', 'null'] },
          uncertain: { type: 'boolean' },
          confidence: { type: 'number', minimum: 0, maximum: 1 },
          notes: { type: ['string', 'null'] },
          component_key: { type: ['string', 'null'] },
          sliceable: { type: 'boolean' },
        },
      },
    },
    actions: {
      type: 'array',
      description: '动作列表；task_type = action 时使用。',
      items: {
        type: 'object',
        required: ACTION_REQUIRED_FIELDS,
        additionalProperties: true,
        properties: {
          action_id: { type: 'string' },
          action_name: { type: 'string' },
          action_type: { type: 'string', enum: ACTION_TYPES },
          loop: { type: 'boolean' },
          duration: { type: 'number', minimum: 0 },
          fps: { type: 'number', minimum: 1 },
          root_motion: { type: 'boolean' },
          key_poses: { type: 'array', items: { type: 'object', additionalProperties: true } },
          bones: { type: 'array', items: { type: 'object', additionalProperties: true } },
          events: { type: 'array', items: { type: 'object', additionalProperties: true } },
          hitboxes: { type: 'array', items: { type: 'object', additionalProperties: true } },
          cancel_window: { type: ['object', 'null'], additionalProperties: true },
          state_machine: { type: 'array', items: { type: 'object', additionalProperties: true } },
          engine_hint: { type: 'object', additionalProperties: true },
          uncertain: { type: 'boolean' },
          confidence: { type: 'number', minimum: 0, maximum: 1 },
          notes: { type: ['string', 'null'] },
        },
      },
    },
    warnings: { type: 'array', items: { type: 'string' } },
    errors: { type: 'array', items: { type: 'string' } },
  },
} as const satisfies JsonSchemaNode;
