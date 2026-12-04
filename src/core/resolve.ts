/**
 * 组件（符号）解析 — 模板 ⇄ 实例的合并规则，渲染/导出/预览/IR 共用
 *
 * 合并语义（与 Figma symbol 一致的精神，落到本项目的扁平模型）：
 * - 实例字段优先：实例上出现的字段覆盖模板（undefined 视为未覆盖）
 * - id / name / x / y / w / h 恒为实例本地值（放置属性不随组件走）
 * - anchor / interactions / locked / visible：实例本地（放置与行为属于场景）
 * - 视觉样式（fill/textColor/radius/fontSize/text/label/states/nineSlice…）：模板为基线
 * - w/h：模板尺寸仅在实例未显式给出时作为缺省（创建实例时通常已拷贝，因此等价实例优先）
 */
import type { ComponentDef, Element, GameUIDoc, Page } from './types';

/** 拆分：哪些字段永远属于实例（放置/身份/行为），不得被模板覆盖 */
const INSTANCE_FIELDS: ReadonlySet<string> = new Set([
  'id',
  'name',
  'type',
  'x',
  'y',
  'w',
  'h',
  'anchor',
  'interactions',
  'locked',
  'visible',
  'componentId',
]);

/** 深合并两个普通对象（一层够用：states/nineSlice 都是扁平结构） */
function mergeStyle(base: Record<string, unknown>, over: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const k of Object.keys(over)) {
    if (INSTANCE_FIELDS.has(k)) continue;
    const v = over[k];
    if (v === undefined) continue;
    const b = base[k];
    if (b && typeof b === 'object' && v && typeof v === 'object' && !Array.isArray(b) && !Array.isArray(v)) {
      out[k] = { ...(b as object), ...(v as object) };
    } else {
      out[k] = v;
    }
  }
  return out;
}

/** 解析单个元素：非实例原样返回（同一引用，零开销） */
export function resolveElement(el: Element, components: readonly ComponentDef[] | undefined): Element {
  if (!el.componentId || !components) return el;
  const def = components.find((c) => c.id === el.componentId);
  if (!def) return el;
  const merged = mergeStyle(def.template as unknown as Record<string, unknown>, el as unknown as Record<string, unknown>);
  // 实例字段强制本地值
  merged.id = el.id;
  merged.name = el.name;
  merged.x = el.x;
  merged.y = el.y;
  merged.w = el.w;
  merged.h = el.h;
  merged.type = el.type;
  merged.componentId = el.componentId;
  return merged as unknown as Element;
}

/** 解析整页：实例物化为完整元素，导出器/渲染器零改动消费 */
export function resolvePage(page: Page, components: readonly ComponentDef[] | undefined): Page {
  if (!components?.length || !page.elements.some((e) => e.componentId)) return page;
  return { ...page, elements: page.elements.map((e) => resolveElement(e, components)) };
}

/** 便捷入口：文档 → 当前页解析（MCP / CLI 等外部调用用） */
export function resolveDocPage(doc: GameUIDoc, pageId: string): Page | undefined {
  const page = doc.pages.find((p) => p.id === pageId);
  return page ? resolvePage(page, doc.components) : undefined;
}

/** 找出组件的全部实例（跨页） */
export function instancesOfComponent(doc: GameUIDoc, componentId: string): { pageId: string; el: Element }[] {
  const out: { pageId: string; el: Element }[] = [];
  for (const p of doc.pages) {
    for (const el of p.elements) {
      if (el.componentId === componentId) out.push({ pageId: p.id, el });
    }
  }
  return out;
}

/** 实例的覆盖字段（相对模板的差异，用于「复位覆盖」与调试） */
export function instanceOverrides(el: Element, components: readonly ComponentDef[] | undefined): Record<string, unknown> {
  if (!el.componentId || !components) return {};
  const def = components.find((c) => c.id === el.componentId);
  if (!def) return {};
  const t = def.template as unknown as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(el as unknown as Record<string, unknown>)) {
    if (INSTANCE_FIELDS.has(k)) continue;
    const v = (el as unknown as Record<string, unknown>)[k];
    if (v === undefined) continue;
    if (JSON.stringify(v) !== JSON.stringify(t[k])) out[k] = v;
  }
  return out;
}
