/**
 * IR 校验器
 *
 * 纯函数、零 DOM、零依赖：只读取 types.ts 的枚举常量与 schema.ts 的字段清单。
 * 一次跑完全部规则再返回，不做首错即停；ok = issues.length === 0。
 */

import {
  NAME_RE,
  PART_TYPES,
  ROOT_ID,
  ROLES,
  SIDES,
  SLOTS,
  STATES,
  UI_TYPES,
} from './types';
import { LAYER_REQUIRED_FIELDS, TASK_TYPES } from './schema';

/** 单条校验问题。code 稳定可用于机器分支，path 采用 $.layers[i].field 形式。 */
export interface ValidationIssue {
  code: string;
  path: string;
  message: string;
}

/** 校验结果；ok 为 true 当且仅当 issues 为空。 */
export interface ValidationResult {
  ok: boolean;
  issues: ValidationIssue[];
}

/** bbox 边界容差（x+w / y+h 允许到 1 + 1e-4）。 */
const BBOX_TOLERANCE = 1e-4;

const TASK_TYPE_SET: ReadonlySet<string> = new Set<string>(TASK_TYPES);
const UI_TYPE_SET: ReadonlySet<string> = new Set<string>(UI_TYPES);
const ROLE_SET: ReadonlySet<string> = new Set<string>(ROLES);
const PART_TYPE_SET: ReadonlySet<string> = new Set<string>(PART_TYPES);
const SLOT_SET: ReadonlySet<string> = new Set<string>(SLOTS);
const SIDE_SET: ReadonlySet<string> = new Set<string>(SIDES);
const STATE_SET: ReadonlySet<string> = new Set<string>(STATES);

interface EnumField {
  readonly key: string;
  readonly allowed: ReadonlySet<string>;
}

/** 需要做枚举校验的 layer 字段（字段名 → 允许值集合）。 */
const LAYER_ENUM_FIELDS: readonly EnumField[] = [
  { key: 'type', allowed: UI_TYPE_SET },
  { key: 'role', allowed: ROLE_SET },
  { key: 'part_type', allowed: PART_TYPE_SET },
  { key: 'slot', allowed: SLOT_SET },
  { key: 'side', allowed: SIDE_SET },
  { key: 'state', allowed: STATE_SET },
];

/** 归一化 bbox 解包结果。 */
interface Bbox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** layer 的 id / parent 事实，第二遍用于 parent 存在性与环检测。 */
interface LayerEntry {
  index: number;
  id: string | null;
  parentId: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function inUnit(value: number): boolean {
  return value >= 0 && value <= 1;
}

/** 字段是否真的存在（undefined 视同缺省，与 JSON 语义一致）。 */
function hasField(record: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key) && record[key] !== undefined;
}

function round4(value: number): number {
  return Math.round(value * 1e4) / 1e4;
}

/** 给报错消息用的可读值描述，避免对任意对象做 JSON.stringify。 */
function describeValue(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

/**
 * 校验 bbox：必须是长度 4 的数字数组，x/y ∈ [0,1]，w/h ∈ (0,1]。
 * 返回 null 表示形状或范围已不合法，后续溢出检查不再进行。
 */
function checkBbox(value: unknown, path: string, issues: ValidationIssue[]): Bbox | null {
  if (!Array.isArray(value) || value.length !== 4) {
    issues.push({
      code: 'E_BBOX_RANGE',
      path,
      message: 'bbox 必须是长度为 4 的数字数组 [x, y, w, h]',
    });
    return null;
  }

  const arr: readonly unknown[] = value;
  const x = arr[0];
  const y = arr[1];
  const w = arr[2];
  const h = arr[3];
  if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(w) || !isFiniteNumber(h)) {
    issues.push({
      code: 'E_BBOX_RANGE',
      path,
      message: 'bbox 的四个分量必须都是有限数字',
    });
    return null;
  }

  let valid = true;
  if (!inUnit(x)) {
    valid = false;
    issues.push({
      code: 'E_BBOX_RANGE',
      path: `${path}[0]`,
      message: `bbox.x 必须在 0-1 之间，实际为 ${describeValue(x)}`,
    });
  }
  if (!inUnit(y)) {
    valid = false;
    issues.push({
      code: 'E_BBOX_RANGE',
      path: `${path}[1]`,
      message: `bbox.y 必须在 0-1 之间，实际为 ${describeValue(y)}`,
    });
  }
  if (!(w > 0 && w <= 1)) {
    valid = false;
    issues.push({
      code: 'E_BBOX_RANGE',
      path: `${path}[2]`,
      message: `bbox.w 必须大于 0 且不超过 1，实际为 ${describeValue(w)}`,
    });
  }
  if (!(h > 0 && h <= 1)) {
    valid = false;
    issues.push({
      code: 'E_BBOX_RANGE',
      path: `${path}[3]`,
      message: `bbox.h 必须大于 0 且不超过 1，实际为 ${describeValue(h)}`,
    });
  }

  return valid ? { x, y, w, h } : null;
}

/** 校验 pivot：存在时必须是长度 2、分量 ∈ [0,1] 的数字数组。 */
function checkPivot(value: unknown, path: string, issues: ValidationIssue[]): void {
  if (!Array.isArray(value) || value.length !== 2) {
    issues.push({
      code: 'E_PIVOT',
      path,
      message: 'pivot 必须是长度为 2 的数字数组 [x, y]',
    });
    return;
  }

  const arr: readonly unknown[] = value;
  const px = arr[0];
  const py = arr[1];
  if (!isFiniteNumber(px) || !isFiniteNumber(py) || !inUnit(px) || !inUnit(py)) {
    issues.push({
      code: 'E_PIVOT',
      path,
      message: 'pivot 的两个分量必须是 0-1 之间的数字',
    });
  }
}

/** 校验 nineSlice：left+right 与 top+bottom 都必须小于 1（bbox 比例）。 */
function checkNineSlice(value: unknown, path: string, issues: ValidationIssue[]): void {
  if (!isRecord(value)) {
    issues.push({
      code: 'E_NINESLICE',
      path,
      message: 'nineSlice 必须是对象 { left, top, right, bottom }',
    });
    return;
  }

  const left = value['left'];
  const top = value['top'];
  const right = value['right'];
  const bottom = value['bottom'];
  if (!isFiniteNumber(left) || !isFiniteNumber(top) || !isFiniteNumber(right) || !isFiniteNumber(bottom)) {
    issues.push({
      code: 'E_NINESLICE',
      path,
      message: 'nineSlice 的 left/top/right/bottom 必须都是有限数字',
    });
    return;
  }

  if (left + right >= 1) {
    issues.push({
      code: 'E_NINESLICE',
      path,
      message: `nineSlice left+right 必须小于 1，实际为 ${round4(left + right)}`,
    });
  }
  if (top + bottom >= 1) {
    issues.push({
      code: 'E_NINESLICE',
      path,
      message: `nineSlice top+bottom 必须小于 1，实际为 ${round4(top + bottom)}`,
    });
  }
}

/** root 层的 bbox 必须是 [0, 0, 1, 1]（带容差）。 */
function isRootBbox(value: unknown): boolean {
  if (!Array.isArray(value) || value.length !== 4) return false;
  const arr: readonly unknown[] = value;
  const expected = [0, 0, 1, 1];
  for (let i = 0; i < 4; i += 1) {
    const part = arr[i];
    const target = expected[i];
    if (!isFiniteNumber(part) || target === undefined) return false;
    if (Math.abs(part - target) > BBOX_TOLERANCE) return false;
  }
  return true;
}

/** 沿 parent 链做三色遍历，报告每个环一次。 */
function detectCycles(
  parentOf: ReadonlyMap<string, string>,
  idToIndex: ReadonlyMap<string, number>,
  issues: ValidationIssue[],
): void {
  const VISITING = 1;
  const DONE = 2;
  const color = new Map<string, number>();

  for (const start of parentOf.keys()) {
    if (color.get(start) === DONE) continue;

    const stack: string[] = [];
    const stackIndex = new Map<string, number>();
    let cursor: string | undefined = start;
    let cycleAt = -1;

    while (cursor !== undefined) {
      const state = color.get(cursor);
      if (state === DONE) break;
      if (state === VISITING) {
        cycleAt = stackIndex.get(cursor) ?? 0;
        break;
      }
      color.set(cursor, VISITING);
      stackIndex.set(cursor, stack.length);
      stack.push(cursor);
      cursor = parentOf.get(cursor);
    }

    for (const node of stack) color.set(node, DONE);

    if (cycleAt < 0) continue;
    const cycle = stack.slice(cycleAt);
    const head = cycle[0];
    if (head === undefined) continue;
    issues.push({
      code: 'E_CYCLE',
      path: `$.layers[${idToIndex.get(head) ?? 0}].parent_id`,
      message: `parent 链存在环：${[...cycle, head].join(' -> ')}`,
    });
  }
}

/**
 * 校验任意输入是否是一个合法的 IrDoc。
 *
 * 全部规则跑完再返回，issues 顺序稳定（按 layer 下标、字段顺序），便于测试与 diff。
 */
export function validateIr(input: unknown): ValidationResult {
  const issues: ValidationIssue[] = [];

  if (!isRecord(input)) {
    issues.push({
      code: 'E_NOT_OBJECT',
      path: '$',
      message: 'IR 根节点必须是非空对象',
    });
    return { ok: false, issues };
  }

  // ---- task_type ----
  const taskType = input['task_type'];
  if (typeof taskType !== 'string' || !TASK_TYPE_SET.has(taskType)) {
    issues.push({
      code: 'E_TASK_TYPE',
      path: '$.task_type',
      message: `task_type 必须是 ${TASK_TYPES.join(' / ')} 之一，实际为 ${describeValue(taskType)}`,
    });
  }

  // ---- layers / actions 容器 ----
  const rawLayers = input['layers'];
  if (!Array.isArray(rawLayers)) {
    issues.push({
      code: 'E_MISSING_FIELD',
      path: '$.layers',
      message: 'layers 必须是数组',
    });
  }

  const rawActions = input['actions'];
  if (!Array.isArray(rawActions)) {
    issues.push({
      code: 'E_MISSING_FIELD',
      path: '$.actions',
      message: 'actions 必须是数组',
    });
  }

  const layers: readonly unknown[] = Array.isArray(rawLayers) ? rawLayers : [];

  const seenIds = new Set<string>();
  const idToIndex = new Map<string, number>();
  const parentOf = new Map<string, string>();
  const entries: LayerEntry[] = [];

  layers.forEach((raw, index) => {
    const path = `$.layers[${index}]`;

    if (!isRecord(raw)) {
      issues.push({
        code: 'E_NOT_OBJECT',
        path,
        message: 'layer 必须是对象',
      });
      entries.push({ index, id: null, parentId: null });
      return;
    }

    // 1) 必填字段：全部字段都要出现，不适用也要填 null / {}
    for (const field of LAYER_REQUIRED_FIELDS) {
      if (!hasField(raw, field)) {
        issues.push({
          code: 'E_MISSING_FIELD',
          path: `${path}.${field}`,
          message: `layer 缺少必填字段 ${field}`,
        });
      }
    }

    // 2) id 与其唯一性
    const rawId = raw['id'];
    const id = typeof rawId === 'string' && rawId.length > 0 ? rawId : null;
    if (id !== null) {
      if (seenIds.has(id)) {
        issues.push({
          code: 'E_DUPLICATE_ID',
          path: `${path}.id`,
          message: `layer id 重复：${id}`,
        });
      } else {
        seenIds.add(id);
        idToIndex.set(id, index);
      }
    }

    // 3) asset_name 命名规范
    if (hasField(raw, 'asset_name')) {
      const assetName = raw['asset_name'];
      if (typeof assetName !== 'string' || !NAME_RE.test(assetName)) {
        issues.push({
          code: 'E_NAME_FORMAT',
          path: `${path}.asset_name`,
          message: `asset_name 不匹配 ${NAME_RE.source}，实际为 ${describeValue(assetName)}`,
        });
      }
    }

    // 4) bbox 形状 / 分量范围
    if (hasField(raw, 'bbox')) {
      const box = checkBbox(raw['bbox'], `${path}.bbox`, issues);
      // 5) bbox 溢出画布
      if (
        box !== null &&
        (box.x + box.w > 1 + BBOX_TOLERANCE || box.y + box.h > 1 + BBOX_TOLERANCE)
      ) {
        issues.push({
          code: 'E_BBOX_OVERFLOW',
          path: `${path}.bbox`,
          message: `bbox 超出画布：x+w=${round4(box.x + box.w)}，y+h=${round4(box.y + box.h)}（上限 1）`,
        });
      }
    }

    // 6) z_index 必须是整数
    if (hasField(raw, 'z_index')) {
      const zIndex = raw['z_index'];
      if (typeof zIndex !== 'number' || !Number.isInteger(zIndex)) {
        issues.push({
          code: 'E_Z_INDEX',
          path: `${path}.z_index`,
          message: `z_index 必须是整数，实际为 ${describeValue(zIndex)}`,
        });
      }
    }

    // 7) 枚举字段
    for (const field of LAYER_ENUM_FIELDS) {
      if (!hasField(raw, field.key)) continue;
      const value = raw[field.key];
      if (typeof value !== 'string' || !field.allowed.has(value)) {
        issues.push({
          code: 'E_ENUM',
          path: `${path}.${field.key}`,
          message: `${field.key} 必须是 ${[...field.allowed].join(' / ')} 之一，实际为 ${describeValue(value)}`,
        });
      }
    }

    // 8) confidence 与 uncertain 的一致性
    if (hasField(raw, 'confidence')) {
      const confidence = raw['confidence'];
      if (!isFiniteNumber(confidence) || !inUnit(confidence)) {
        issues.push({
          code: 'E_CONFIDENCE',
          path: `${path}.confidence`,
          message: `confidence 必须是 0-1 的数字，实际为 ${describeValue(confidence)}`,
        });
      }
    }
    if (raw['uncertain'] === true) {
      const confidence = raw['confidence'];
      if (isFiniteNumber(confidence) && confidence >= 0.5) {
        issues.push({
          code: 'E_UNCERTAIN_CONFIDENCE',
          path: `${path}.confidence`,
          message: `uncertain 为 true 时 confidence 必须小于 0.5，实际为 ${confidence}`,
        });
      }
    }

    // 9) asset.nineSlice / asset.pivot
    const asset = raw['asset'];
    if (isRecord(asset)) {
      const nineSlice = asset['nineSlice'];
      if (nineSlice !== null && nineSlice !== undefined) {
        checkNineSlice(nineSlice, `${path}.asset.nineSlice`, issues);
      }
      const pivot = asset['pivot'];
      if (pivot !== null && pivot !== undefined) {
        checkPivot(pivot, `${path}.asset.pivot`, issues);
      }
    }

    // 10) parent 自身引用
    const rawParent = raw['parent_id'];
    const parentId = typeof rawParent === 'string' && rawParent.length > 0 ? rawParent : null;
    if (parentId !== null && id !== null) {
      if (parentId === id) {
        issues.push({
          code: 'E_PARENT_SELF',
          path: `${path}.parent_id`,
          message: 'parent_id 不能指向自身',
        });
      }
      if (!parentOf.has(id)) parentOf.set(id, parentId);
    }

    // 11) root 层硬约束
    if (id === ROOT_ID) {
      if (hasField(raw, 'parent_id') && raw['parent_id'] !== null) {
        issues.push({
          code: 'E_ROOT_BAD',
          path: `${path}.parent_id`,
          message: `id 为 ${ROOT_ID} 时 parent_id 必须为 null，实际为 ${describeValue(raw['parent_id'])}`,
        });
      }
      if (hasField(raw, 'bbox') && !isRootBbox(raw['bbox'])) {
        issues.push({
          code: 'E_ROOT_BAD',
          path: `${path}.bbox`,
          message: `id 为 ${ROOT_ID} 时 bbox 必须为 [0,0,1,1]`,
        });
      }
      if (hasField(raw, 'z_index') && raw['z_index'] !== 0) {
        issues.push({
          code: 'E_ROOT_BAD',
          path: `${path}.z_index`,
          message: `id 为 ${ROOT_ID} 时 z_index 必须为 0，实际为 ${describeValue(raw['z_index'])}`,
        });
      }
    }

    entries.push({ index, id, parentId });
  });

  // ---- 12) parent 存在性（需要全量 id 集合，故第二遍）----
  for (const entry of entries) {
    if (entry.parentId === null) continue;
    if (!seenIds.has(entry.parentId)) {
      issues.push({
        code: 'E_PARENT_MISSING',
        path: `$.layers[${entry.index}].parent_id`,
        message: `parent_id 指向不存在的 layer：${entry.parentId}`,
      });
    }
  }

  // ---- 13) parent 链环 ----
  detectCycles(parentOf, idToIndex, issues);

  return { ok: issues.length === 0, issues };
}
