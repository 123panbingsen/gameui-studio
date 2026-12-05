/**
 * 文档操作 API — 所有画布变更的纯函数入口
 * UI 层只允许通过这些函数改文档，保证历史记录与导出的一致性。
 */
import type { Element, ElementPage, ElementType, EntityPage, GameUIDoc, Page, ComponentDef } from './types';
import { ELEMENT_META, isElementNative, isEntityNative } from './types';
import type { IdGen } from './id';
import { resolveElement, instancesOfComponent } from './resolve';
import { resolveElements, validateEntityGraph } from './scene-graph';

export function createPage(idGen: IdGen, name: string, w: number, h: number, bg = '#0d0f0e'): ElementPage {
  return { id: idGen.next('pg'), name, w, h, bg, elements: [] };
}

export function createElement(idGen: IdGen, type: ElementType, geom: { x: number; y: number; w: number; h: number }, overrides: Record<string, unknown> = {}): Element {
  const meta = ELEMENT_META[type];
  const base = {
    id: idGen.next('el'),
    type,
    name: (overrides['name'] as string | undefined) ?? meta.defaultName,
    ...geom,
  };
  // overrides 是动态表单用的松散记录，合并结果无法静态收敛 → 单层断言；
  // 必填默认值完整性已由 ElementMeta<T> 在类型层兜住
  return { ...base, ...meta.defaults, ...overrides, type } as Element;
}

export function findPage(doc: GameUIDoc, pageId: string): Page | undefined {
  return doc.pages.find((p) => p.id === pageId);
}

/** 元素视图读取（entity-native 页由投影提供） */
export function findElement(doc: GameUIDoc, pageId: string, elId: string): Element | undefined {
  const page = findPage(doc, pageId);
  return page ? resolveElements(page).find((e) => e.id === elId) : undefined;
}

/**
 * 元素写路径闸门：仅元素原生页允许改 elements。
 * 实体原生页必须显式报错——静默 no-op 会把「写错页」变成看不见的数据丢失。
 */
function mapPageElements(
  doc: GameUIDoc,
  pageId: string,
  fn: (els: Element[]) => Element[],
): GameUIDoc {
  const target = doc.pages.find((p) => p.id === pageId);
  if (!target) return doc;
  if (!isElementNative(target)) {
    throw new Error(`Page ${pageId} is entity-native: convert to element page before editing elements`);
  }
  return {
    ...doc,
    pages: doc.pages.map((p) => (p.id === pageId ? { ...target, elements: fn(target.elements) } : p)),
  };
}

/** 不可变更新元素属性（浅替换） */
export function updateElement(doc: GameUIDoc, pageId: string, elId: string, patch: Partial<Element>): GameUIDoc {
  return mapPageElements(doc, pageId, (els) =>
    els.map((e) => (e.id === elId ? ({ ...e, ...patch } as Element) : e)),
  );
}

export function deleteElement(doc: GameUIDoc, pageId: string, elId: string): GameUIDoc {
  return mapPageElements(doc, pageId, (els) => els.filter((e) => e.id !== elId));
}

export function appendElement(doc: GameUIDoc, pageId: string, el: Element): GameUIDoc {
  return mapPageElements(doc, pageId, (els) => [...els, el]);
}

/* ── 组件（符号）操作 ── */

/**
 * 从选中元素创建组件：视觉样式沉入模板，原元素就地转为首个实例。
 * 实例保留 id/name/几何；模板记录完整样式快照。
 */
export function createComponentFrom(doc: GameUIDoc, pageId: string, elId: string, idGen: IdGen, name?: string): { doc: GameUIDoc; componentId: string } {
  const el = findElement(doc, pageId, elId);
  if (!el) throw new Error(`Element not found: ${elId}`);
  const componentId = idGen.next('cp');
  const def: ComponentDef = {
    id: componentId,
    name: name ?? `${el.name} 组件`,
    // 模板 = 元素快照（去 componentId，几何与样式一并保留，几何作缺省尺寸）
    template: { ...el, id: `${componentId}-tpl`, componentId: undefined } as Element,
  };
  const withComponents: GameUIDoc = {
    ...doc,
    components: [...(doc.components ?? []), def],
  };
  // 首个实例剥离样式字段（与 resetInstanceOverrides 同构），模板从第一天即可传播
  const nextDoc = mapPageElements(withComponents, pageId, (els) =>
    els.map((e) =>
      e.id === elId
        ? ({
            id: el.id,
            type: el.type,
            name: el.name,
            x: el.x,
            y: el.y,
            w: el.w,
            h: el.h,
            componentId,
            ...(el.anchor ? { anchor: el.anchor } : {}),
            ...(el.interactions ? { interactions: el.interactions } : {}),
            ...(el.locked !== undefined ? { locked: el.locked } : {}),
            ...(el.visible !== undefined ? { visible: el.visible } : {}),
          } as Element)
        : e,
    ),
  );
  return { doc: nextDoc, componentId };
}

/** 更新组件模板（浅替换 patch），返回新 doc；实例覆盖不受影响 */
export function updateComponent(doc: GameUIDoc, componentId: string, patch: Partial<ComponentDef>): GameUIDoc {
  return {
    ...doc,
    components: (doc.components ?? []).map((c) => (c.id === componentId ? { ...c, ...patch } : c)),
  };
}

/** 用实例当前样式回写模板（「同步到组件」）：覆盖字段沉回基线 */
export function syncInstanceToComponent(doc: GameUIDoc, pageId: string, elId: string): GameUIDoc {
  const el = findElement(doc, pageId, elId);
  if (!el?.componentId) return doc;
  const merged = resolveElement(el, doc.components);
  const tpl: Element = { ...(merged as object), id: `${el.componentId}-tpl`, name: merged.name, componentId: undefined } as Element;
  return updateComponent(doc, el.componentId, { template: tpl });
}

/** 脱离组件：实例物化为普通元素（保留当前解析样式） */
export function detachInstance(doc: GameUIDoc, pageId: string, elId: string): GameUIDoc {
  const el = findElement(doc, pageId, elId);
  if (!el?.componentId) return doc;
  const merged = resolveElement(el, doc.components);
  const materialized = { ...(merged as object), componentId: undefined } as Element;
  return updateElement(doc, pageId, elId, materialized);
}

/** 复位实例覆盖：实例回到纯几何 + componentId（模板样式全量生效） */
export function resetInstanceOverrides(doc: GameUIDoc, pageId: string, elId: string): GameUIDoc {
  const el = findElement(doc, pageId, elId);
  if (!el?.componentId) return doc;
  const fresh: Element = { id: el.id, type: el.type, name: el.name, x: el.x, y: el.y, w: el.w, h: el.h, componentId: el.componentId } as Element;
  // 保留实例放置/行为字段
  if (el.anchor) fresh.anchor = el.anchor;
  if (el.interactions) fresh.interactions = el.interactions;
  if (el.locked !== undefined) fresh.locked = el.locked;
  if (el.visible !== undefined) fresh.visible = el.visible;
  // 整体替换（updateElement 是浅合并，无法清除旧覆盖字段）
  return mapPageElements(doc, pageId, (els) => els.map((e) => (e.id === elId ? fresh : e)));
}

/** 删除组件：全部实例先物化（不丢样式），再移除定义 */
export function deleteComponent(doc: GameUIDoc, componentId: string): GameUIDoc {
  let next = doc;
  for (const { pageId, el } of instancesOfComponent(doc, componentId)) {
    next = detachInstance(next, pageId, el.id);
  }
  return { ...next, components: (next.components ?? []).filter((c) => c.id !== componentId) };
}

/** 创建组件实例元素（几何缺省取模板尺寸） */
export function createComponentInstance(idGen: IdGen, doc: GameUIDoc, componentId: string, geom: { x: number; y: number }): Element | null {
  const def = (doc.components ?? []).find((c) => c.id === componentId);
  if (!def) return null;
  const t = def.template;
  return {
    id: idGen.next('el'),
    type: t.type,
    name: t.name,
    x: geom.x,
    y: geom.y,
    w: t.w,
    h: t.h,
    componentId,
  } as Element;
}

/** 返回元素（含 bounds）列表按绘制顺序（后画在上层）；entity-native 页走投影视图 */
export function hitTest(page: Page, x: number, y: number): Element | null {
  const els = resolveElements(page);
  for (let i = els.length - 1; i >= 0; i--) {
    const e = els[i];
    if (!e || e.visible === false || e.locked) continue;
    if (x >= e.x && x <= e.x + e.w && y >= e.y && y <= e.y + e.h) return e;
  }
  return null;
}

/** 序列化 / 反序列化（带版本校验与迁移钩子） */
export function serialize(doc: GameUIDoc): string {
  // element-native 页面在类型层就不携带 entities（派生视图只在内存），因此这里只需处理
  // entities-native 页面：剥离 legacySource（带它即派生视图，半迁移状态也不落盘，事实以组件为准）。
  const payload: GameUIDoc = {
    ...doc,
    pages: doc.pages.map((p) => {
      if (!isEntityNative(p)) return p;
      if (!p.entities.some((e) => e.legacySource !== undefined)) return p;
      return {
        ...p,
        entities: p.entities.map((e) => {
          if (e.legacySource === undefined) return e;
          const copy = { ...e };
          delete copy.legacySource;
          return copy;
        }),
      };
    }),
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * 反序列化：外部/历史 JSON 的**唯一归一化入口**。
 * - model:'entities' → EntityPage（实体事实源；内存中允许残留 legacySource，写盘时由 serialize 剥离）
 * - 其余 → ElementPage（elements 事实源；丢弃可能残留的派生 entities）
 * 归一化后 serialize 输出与旧文件字节级一致（model 字段缺省不写回）。
 */
function normalizePage(raw: Record<string, unknown>): Page {
  const base = {
    id: raw['id'] as string,
    name: raw['name'] as string,
    w: raw['w'] as number,
    h: raw['h'] as number,
    bg: raw['bg'] as string,
  };
  if (raw['model'] === 'entities') {
    const entities = Array.isArray(raw['entities']) ? (raw['entities'] as EntityPage['entities']) : [];
    const page: EntityPage = { ...base, model: 'entities', entities };
    return page;
  }
  const elements = Array.isArray(raw['elements']) ? (raw['elements'] as ElementPage['elements']) : [];
  const page: ElementPage = { ...base, elements };
  // 旧文档若显式写了 model:'elements'，保留以维持字节级往返
  if (raw['model'] === 'elements') page.model = 'elements';
  return page;
}

export function deserialize(raw: string): GameUIDoc {
  const parsed = JSON.parse(raw) as Partial<GameUIDoc>;
  if (!parsed.pages || !Array.isArray(parsed.pages) || parsed.pages.length === 0) {
    throw new Error('Invalid GameUI doc: pages[] required');
  }
  const version = parsed.version ?? 0;
  if (version > 1) throw new Error(`Unsupported doc version ${version} (supported: <= 1)`);
  const pages = parsed.pages.map((p) => normalizePage(p as unknown as Record<string, unknown>));
  // 实体原生页进内存前必须过图闸门：坏 parentId 进文档后树遍历/系统都会踩雷。
  // 重复 id 与成环阻塞加载；缺失父仅告警（消费端按 rootsOf 降级为根，不丢实体）。
  for (const page of pages) {
    if (!isEntityNative(page)) continue;
    const blocking = validateEntityGraph(page.entities).filter(
      (issue) => issue.code === 'DUPLICATE_ID' || issue.code === 'PARENT_CYCLE',
    );
    if (blocking.length > 0) {
      throw new Error(`Invalid entity page ${page.id}: ${blocking.map((issue) => issue.message).join('; ')}`);
    }
  }
  return {
    version: 1,
    name: parsed.name ?? 'Untitled',
    pages,
    assets: parsed.assets ?? [],
    components: parsed.components,
    animations: parsed.animations,
  };
}

/** 演示文档（首屏用）：一个像样的游戏主界面，展示画布能力 */
export function createDemoDoc(idGen: IdGen, W = 750, H = 1334): GameUIDoc {
  const mk = (
    type: Parameters<typeof createElement>[1],
    geom: { x: number; y: number; w: number; h: number },
    props: Record<string, unknown>,
  ): Element => createElement(idGen, type, geom, props);

  // ── 页面 1：主界面 ──
  const els: Element[] = [];
  els.push(mk('rect', { x: 0, y: 0, w: W, h: H }, { name: '背景', fill: '#0b0f0d', radius: 0, locked: true, anchor: { preset: 'stretch-all', margin: { left: 0, top: 0, right: 0, bottom: 0 } } }));
  // 顶部渐变光晕（用大圆角矩形模拟）
  els.push(mk('ellipse', { x: -120, y: -260, w: 990, h: 620 }, { name: '光晕', fill: '#16331f', opacity: 0.55 }));
  // 状态栏
  els.push(mk('text', { x: 32, y: 34, w: 120, h: 24 },
    { name: '状态栏时间', text: '9:41', fontSize: 15, color: '#8a968f', align: 'left' }));
  els.push(mk('text', { x: W - 152, y: 34, w: 120, h: 24 },
    { name: '状态栏信号', text: '◉ ⌾ ▮', fontSize: 14, color: '#8a968f', align: 'right' }));

  // 主标题区
  els.push(mk('text', { x: 48, y: 150, w: 654, h: 56 },
    { name: '主标题', text: '设计游戏', fontSize: 44, bold: true, color: '#eef4f0', align: 'left' }));
  els.push(mk('text', { x: 48, y: 212, w: 654, h: 34 },
    { name: '副标题', text: '从画布直连游戏引擎', fontSize: 19, color: '#7c8a82', align: 'left' }));

  // 主视觉卡
  els.push(mk('rect', { x: 48, y: 290, w: 654, h: 300 }, { name: '主视觉卡', fill: '#141a16', radius: 24 }));
  els.push(mk('rect', { x: 76, y: 318, w: 96, h: 26 }, { name: '徽标', fill: '#22c55e', radius: 13 }));
  els.push(mk('text', { x: 76, y: 318, w: 96, h: 26 },
    { name: '徽标文字', text: 'NEW', fontSize: 12, bold: true, color: '#04140a' }));
  els.push(mk('text', { x: 76, y: 366, w: 540, h: 40 },
    { name: '卡片标题', text: '画布 · 图层 · 组件', fontSize: 26, bold: true, color: '#eef4f0', align: 'left' }));
  els.push(mk('text', { x: 76, y: 416, w: 540, h: 80 },
    { name: '卡片描述', text: '一处设计，导出 Unity / Cocos / Godot\nFlutter / SwiftUI / Web 六种目标。', fontSize: 16, color: '#9aa8a0', align: 'left' }));
  els.push(mk('button', { x: 76, y: 508, w: 168, h: 52 },
    { name: '了解更多', label: '了解更多', fill: '#22c55e', textColor: '#04140a', radius: 12, fontSize: 16 }));

  // 三张功能卡
  const feats: Array<[string, string, string]> = [
    ['画布', '多选 · 吸附 · 对齐', '#22c55e'],
    ['导出', '六种引擎目标', '#4d8dff'],
    ['AI', '生成 · 换肤 · 优化', '#f5a623'],
  ];
  feats.forEach(([title, desc, color], i) => {
    const x = 48 + i * 222;
    els.push(mk('rect', { x, y: 626, w: 210, h: 150 }, { name: `功能卡${i + 1}`, fill: '#141a16', radius: 20 }));
    els.push(mk('ellipse', { x: x + 22, y: 648, w: 32, h: 32 }, { name: `功能图标${i + 1}`, fill: color, opacity: 0.9 }));
    els.push(mk('text', { x: x + 22, y: 700, w: 166, h: 28 },
      { name: `功能标题${i + 1}`, text: title, fontSize: 18, bold: true, color: '#eef4f0', align: 'left' }));
    els.push(mk('text', { x: x + 22, y: 732, w: 166, h: 26 },
      { name: `功能描述${i + 1}`, text: desc, fontSize: 13, color: '#7c8a82', align: 'left' }));
  });

  // 底部主按钮
  els.push(mk('button', { x: 48, y: 1180, w: 654, h: 76 },
    { name: '开始游戏', label: '开始游戏', fill: '#22c55e', textColor: '#04140a', radius: 18, fontSize: 22 }));
  els.push(mk('text', { x: 48, y: 1272, w: 654, h: 24 },
    { name: '页脚', text: 'GameUI Studio · 开源游戏 UI 设计器', fontSize: 12, color: '#5a6660' }));

  const p1: Page = { id: idGen.next('pg'), name: 'Start', w: W, h: H, bg: '#0b0f0d', elements: els };

  // ── 页面 2：商店列表 ──
  const p2Id = idGen.next('pg');
  // 主按钮：点击跳商店页（试玩预览可体验），悬停/按下换肤
  const startBtn = els.find((e) => e.name === '开始游戏');
  if (startBtn) {
    startBtn.interactions = { click: [{ kind: 'navigate', pageId: p2Id }] };
    startBtn.states = { hover: { fill: '#4ade80' }, pressed: { fill: '#16a34a' } };
  }
  const shop: Element[] = [
    mk('rect', { x: 0, y: 0, w: W, h: H }, { name: '背景', fill: '#0b0f0d', radius: 0, locked: true, anchor: { preset: 'stretch-all', margin: { left: 0, top: 0, right: 0, bottom: 0 } } }),
    mk('rect', { x: 0, y: 0, w: W, h: 168 }, { name: '顶栏', fill: '#101613', radius: 0, anchor: { preset: 'stretch-top', margin: { left: 0, top: 0, right: 0, bottom: 1334 - 168 } } }),
    mk('text', { x: 48, y: 76, w: 400, h: 44 }, { name: '页面标题', text: '商店', fontSize: 32, bold: true, color: '#eef4f0', align: 'left' }),
    mk('text', { x: W - 168, y: 84, w: 120, h: 28 }, { name: '余额', text: '◆ 1,280', fontSize: 16, color: '#22c55e', align: 'right' }),
    mk('list', { x: 32, y: 200, w: 686, h: 900 }, { name: '商品列表', items: 6, itemH: 132, gap: 14, fill: '#141a16', radius: 18 }),
  ];
  const p2: Page = { id: p2Id, name: 'Shop', w: W, h: H, bg: '#0b0f0d', elements: shop };

  return { version: 1, name: 'GameUI Demo', pages: [p1, p2], assets: [] };
}
