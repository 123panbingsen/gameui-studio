/**
 * 实体-组件场景图（ECS-lite）— 纯函数操作层
 * 设计：不走继承走组合；transform 必有；所有操作不可变（返回新实体/新数组）。
 *
 * 双解析器（决策 2，1.2.0 resolve 模式复用）：
 * - 每个页面任一时刻只有一个事实源（Page.model 标记，缺省 'elements'）
 * - element-native 页面：resolveEntities 派生 + WeakMap memo（键为 elements 数组身份，
 *   页面包装对象更换不影响命中），实体只在内存，永不写盘
 * - entities-native 页面（1.4.0 起）：resolveElements 投影回元素视图供旧消费端过渡，
 *   带 legacySource 的派生实体以原始元素作底 → 往返无损；纯组件实体按具体接口投影，
 *   表达不了的字段进 projectionLoss 清单（产 TODO 不静默丢弃）
 * - 渲染器/导出器/IR 一律走双解析器，不直接读裸字段
 */
import type { ButtonElement, ComponentBag, Entity, ElementType, EllipseElement, HotspotElement, ImageElement, Page, RectElement, TextElement } from './types';
import { ELEMENT_META, ELEMENT_TAG, ELEMENT_TYPES, isElementNative, isElementType, isEntityNative } from './types';
import type { BaseElement, DerivedEntity, Element, NativeEntity } from './types';
/** 页面事实源谓词统一从 types 转出（防 === / !== 判据漂移） */
export { isElementNative, isEntityNative };

/** 不可变地给实体加/换一个组件（value 收紧为非空：清组件只许走 removeComponent，避免袋里留 undefined 键） */
export function setComponent<K extends keyof ComponentBag>(
  entity: Entity,
  key: K,
  value: NonNullable<ComponentBag[K]>,
): Entity {
  return { ...entity, components: { ...entity.components, [key]: value } };
}

/** 移除组件（transform 不可移除，原引用返回；无变化时也返回原引用，保住上游身份比较缓存） */
export function removeComponent(entity: Entity, key: keyof ComponentBag): Entity {
  if (key === 'transform') return entity;
  if (entity.components[key] === undefined) return entity;
  const next = { ...entity.components };
  delete next[key];
  return { ...entity, components: next };
}

/** 按组件类型查询实体：所有给定键都挂载才命中（AND 语义）；零键调用返回全部实体——这是有意边界，不是 bug */
export function query(
  entities: readonly Entity[],
  ...keys: ReadonlyArray<keyof ComponentBag>
): Entity[] {
  return entities.filter((e) => keys.every((k) => e.components[k] !== undefined));
}

/** 根实体 = 无 parentId，或 parentId 指向不存在的实体（孤儿按根处理，绝不让它从树里消失）。
 *  树遍历入口统一从这里起步，childrenOf(entities, null) 等价于 rootsOf(entities)。 */
export function rootsOf(entities: readonly Entity[]): Entity[] {
  const ids = new Set(entities.map((e) => e.id));
  return entities.filter((e) => !e.parentId || !ids.has(e.parentId));
}

/** 直接子实体（null 视为根，含孤儿；见 rootsOf）。同父内按 order 排序；
 *  全员无 order 时保持数组原序（不做无意义重排），混合时无 order 者按当前位置落位 */
export function childrenOf(entities: readonly Entity[], parentId: string | null): Entity[] {
  const kids =
    parentId === null
      ? rootsOf(entities)
      : entities.filter((e) => e.parentId === parentId);
  if (kids.every((e) => e.order === undefined)) return kids;
  return kids
    .map((e, i) => ({ e, k: e.order ?? i }))
    .sort((a, b) => a.k - b.k)
    .map((p) => p.e);
}

/** 按 id 查找实体 */
export function findEntity(entities: readonly Entity[], id: string): Entity | undefined {
  return entities.find((e) => e.id === id);
}

/* ── 图完整性校验（1.4.0 前置：系统启动闸门） ── */

export type GraphIssueCode = 'DUPLICATE_ID' | 'MISSING_PARENT' | 'PARENT_CYCLE';

export interface GraphIssue {
  code: GraphIssueCode;
  entityId: string;
  message: string;
}

/**
 * 校验实体图的引用完整性（纯函数，不修改输入）：
 * - DUPLICATE_ID：同 id 出现多次（byId 以最后一次为准，行为确定）
 * - MISSING_PARENT：parentId 指向不存在的实体（消费端按 rootsOf 降级为根，不丢实体）
 * - PARENT_CYCLE：沿 parentId 上溯回到已访问节点
 * 三色标记单趟遍历：每个节点只走一次（done 剪枝），环只报一次。
 * transformSystem 等层级系统运行前必须先过这道闸，否则可能死循环。
 */
export function validateEntityGraph(entities: readonly Entity[]): GraphIssue[] {
  const issues: GraphIssue[] = [];
  const byId = new Map<string, Entity>();

  for (const entity of entities) {
    if (byId.has(entity.id)) {
      issues.push({
        code: 'DUPLICATE_ID',
        entityId: entity.id,
        message: `Duplicate entity id: ${entity.id}`,
      });
    }
    byId.set(entity.id, entity);
  }

  const state = new Map<string, 'visiting' | 'done'>();

  for (const start of entities) {
    const path: string[] = [];
    let current: Entity | undefined = start;

    while (current) {
      const seen = state.get(current.id);
      if (seen === 'done') break;
      if (seen === 'visiting') {
        const from = path.indexOf(current.id);
        issues.push({
          code: 'PARENT_CYCLE',
          entityId: current.id,
          message: `Parent cycle: ${[...path.slice(from), current.id].join(' -> ')}`,
        });
        break;
      }
      state.set(current.id, 'visiting');
      path.push(current.id);
      if (!current.parentId) break;
      const parent = byId.get(current.parentId);
      if (!parent) {
        issues.push({
          code: 'MISSING_PARENT',
          entityId: current.id,
          message: `Entity ${current.id} references missing parent ${current.parentId}`,
        });
        break;
      }
      current = parent;
    }

    for (const id of path) state.set(id, 'done');
  }

  return issues;
}

/** 阻塞级问题（DUPLICATE_ID / PARENT_CYCLE）：存在即禁止启动系统；MISSING_PARENT 仅告警 */
export function hasEntityGraphBlockingIssues(entities: readonly Entity[]): boolean {
  return validateEntityGraph(entities).some(
    (issue) => issue.code === 'DUPLICATE_ID' || issue.code === 'PARENT_CYCLE',
  );
}

/* ── 层级重排（1.4.0 前置：order 是同父语义，不是全局下标） ── */

/** 目标父不得是被移动子树内部的任何节点（自身也算）。
 *  文档里已有环时返回 false（沿链有 guard 防死循环），交给 validateEntityGraph 报告。 */
function isInsideMovedSubtree(
  entities: readonly NativeEntity[],
  candidateId: string,
  moving: ReadonlySet<string>,
): boolean {
  const byId = new Map(entities.map((e) => [e.id, e]));
  const guard = new Set<string>();
  let cur = byId.get(candidateId);
  while (cur) {
    if (moving.has(cur.id)) return true;
    if (guard.has(cur.id)) return false;
    guard.add(cur.id);
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return false;
}

/**
 * 把 ids 指向的实体重挂到 parentId 下并插入指定位置（不可变，返回新数组）：
 * - 拒绝把父实体拖进自己的子树（含自身）：否则本函数会亲手造出 validateEntityGraph 刚学会检测的环
 * - movers 保持源数组相对顺序；全局数组在目标兄弟位整段 splice，不分组重建
 * - insertIndex 越界钳制到 [0, siblings.length]；空组落到父实体之后
 * - 返回后同父 order 连续 0..n，数组自身顺序即投影顺序（resolveElements 走数组序）
 */
export function reparentEntities(
  entities: readonly NativeEntity[],
  ids: readonly string[],
  parentId: string | null,
  insertIndex: number,
): NativeEntity[] {
  const moving = new Set(ids);
  if (parentId !== null && isInsideMovedSubtree(entities, parentId, moving)) {
    throw new Error(`Cannot reparent entity under ${parentId}: target is inside the moved subtree`);
  }

  const movers = entities
    .filter((e) => moving.has(e.id))
    .map((e) => ({ ...e, parentId: parentId ?? undefined }));
  const rest = entities.filter((e) => !moving.has(e.id));

  const siblings = rest.filter((e) => (e.parentId ?? null) === parentId);
  const clamped = Math.max(0, Math.min(insertIndex, siblings.length));
  const anchor =
    clamped < siblings.length
      ? rest.indexOf(siblings[clamped]!)
      : siblings.length > 0
        ? rest.indexOf(siblings[siblings.length - 1]!) + 1
        : parentId
          ? rest.findIndex((e) => e.id === parentId) + 1
          : rest.length;

  return renumberSiblingOrders([...rest.slice(0, anchor), ...movers, ...rest.slice(anchor)]);
}

/**
 * 只重写 order（同父 0 起连续），**绝不改变 entities 数组自身的顺序**：
 * resolveElements 是 src.map(entityToElement)，数组序就是渲染/导出序；
 * 重排数组会让投影顺序与 order 出现两套语义。无变化返回原对象，保住下游 memo 身份。
 */
export function renumberSiblingOrders(entities: readonly NativeEntity[]): NativeEntity[] {
  const counters = new Map<string, number>();
  return entities.map((entity) => {
    const key = entity.parentId ?? '__root__';
    const order = counters.get(key) ?? 0;
    counters.set(key, order + 1);
    return entity.order === order ? entity : { ...entity, order };
  });
}

/** 实体溯源标签（预建共享，10k 实体不再各造数组）；tags[0] 为命名空间标记。
 *  由 ELEMENT_TYPES 派生：新增控件类型时这里自动跟上，不会静默漏项 */
const TAGS_BY_TYPE: Record<ElementType, readonly string[]> = Object.freeze(
  Object.fromEntries(
    ELEMENT_TYPES.map((t) => [t, Object.freeze(['element', `${ELEMENT_TAG}${t}`])]),
  ),
) as Record<ElementType, readonly string[]>;

/** 溯源判别位：实体派生自哪种控件（投影据此还原，避免 shape+text 的「带标题面板」误判为按钮）。
 *  取第一个「前缀匹配且类型合法」的 tag——用户写个 element:boss 不会让整个溯源失效 */
export function sourceElementType(e: Entity): ElementType | undefined {
  const tag = e.tags?.find(
    (t) => t.startsWith(ELEMENT_TAG) && isElementType(t.slice(ELEMENT_TAG.length)),
  );
  return tag ? (tag.slice(ELEMENT_TAG.length) as ElementType) : undefined;
}

function transformOf(el: Element): ComponentBag['transform'] {
  return {
    x: el.x,
    y: el.y,
    w: el.w,
    h: el.h,
    rotation: el.rotation ?? 0,
    scaleX: 1,
    scaleY: 1,
    ...(el.anchor ? { anchor: el.anchor } : {}),
  };
}

/**
 * 旧 UI Element 升级为实体（零迁移兼容的关键路径）：
 * - rect/ellipse → shape；image → sprite(src/fit/nineSlice)；text → text(content=el.text)；
 *   button → shape(fill/radius) + text(label)；hotspot → collider(isTrigger)
 * - opacity 提升到实体级；legacySource 保留原始元素引用（零拷贝，投影无损的根基）
 * - order 作为第二参传入（由 elementsToEntities 给数组下标），省掉一次整对象展开
 */
export function elementToEntity(el: Element, order?: number): DerivedEntity {
  const components: ComponentBag = { transform: transformOf(el) };
  switch (el.type) {
    case 'rect':
      components.shape = {
        shape: 'rect',
        fill: el.fill,
        radius: el.radius,
        ...(el.stroke ? { stroke: el.stroke } : {}),
      };
      break;
    case 'ellipse':
      components.shape = { shape: 'ellipse', fill: el.fill };
      break;
    case 'image':
      components.sprite = {
        src: el.src,
        fit: el.fit,
        ...(el.nineSlice ? { nineSlice: el.nineSlice } : {}),
      };
      break;
    case 'text':
      components.text = {
        content: el.text,
        fontSize: el.fontSize,
        color: el.color,
        ...(el.bold ? { bold: true } : {}),
        ...(el.align ? { align: el.align } : {}),
      };
      break;
    case 'button':
      components.shape = { shape: 'rect', fill: el.fill, radius: el.radius };
      components.text = {
        content: el.label,
        fontSize: el.fontSize ?? 20,
        color: el.textColor,
        bold: true,
      };
      break;
    case 'hotspot':
      components.collider = { shape: 'box', offsetX: 0, offsetY: 0, isTrigger: true };
      break;
    default:
      // list：布局语义随 1.4.0 转换工具物化为组件；几何已入 transform，其余靠 legacySource 保真
      break;
  }
  return {
    id: el.id,
    name: el.name,
    components,
    tags: TAGS_BY_TYPE[el.type],
    legacySource: el,
    ...(order !== undefined ? { order } : {}),
    ...(el.opacity !== undefined ? { opacity: el.opacity } : {}),
    ...(el.locked ? { locked: true } : {}),
    visible: el.visible !== false,
  };
}

/** 批量升级：Page.elements → Entity[]。order 为全局数组下标（1.3.0 全根节点等价 sibling index；
 *  1.4.0 reparent 必须改为按父分组重编号） */
export function elementsToEntities(elements: readonly Element[]): DerivedEntity[] {
  return elements.map((el, i) => elementToEntity(el, i));
}

/* ── 双解析器（决策 2） ── */

/** memo 键为 elements 数组身份：resolvePage 包装出新 page 对象但复用同一数组时仍命中。
 *  值为冻结的只读派生体——把「只读」从注释变成运行时事实，消费端误改会当场抛错 */
const entitiesMemo = new WeakMap<readonly Element[], readonly DerivedEntity[]>();
const elementsMemo = new WeakMap<readonly Entity[], readonly Element[]>();

/**
 * 实体视图单一消费入口（只读）：
 * - element-native 页面：按 elements 派生并 memo（冻结），结果只读派生、不落 Page、不序列化
 * - entities-native 页面：直接返回事实数据
 * 需要可变副本的调用方显式 [...resolveEntities(page)]，一眼可见。
 *
 * 冻结不对称（有意）：派生结果冻结，防原地改写污染 memo；entities-native 的事实数组
 * **不冻结**——事实源必须允许 store 以不可变方式整体替换，冻结会锁死后续编辑。
 */
export function resolveEntities(page: Page): readonly Entity[] {
  if (isEntityNative(page)) return page.entities;
  const src: readonly Element[] = page.elements;
  const cached = entitiesMemo.get(src);
  if (cached) return cached;
  const entities: readonly DerivedEntity[] = Object.freeze(elementsToEntities(src));
  entitiesMemo.set(src, entities);
  return entities;
}

/**
 * 实体树的绘制序：rootsOf → childrenOf 深度优先（父在子前）。
 * 合法文档是无环森林；seen 是防御——外部直接构造的坏图不能把投影拖进死循环，
 * 坏图应在 deserialize / 系统启动前被 validateEntityGraph 拦住。
 * 实现先建一次 children 索引再 DFS（O(n)）：逐节点调 childrenOf 会退化成 O(n²)，
 * 10k 级实体下 transformSystem 每帧都会踩到。
 */
export function entitiesInTreeOrder(entities: readonly Entity[]): Entity[] {
  const byId = new Set(entities.map((e) => e.id));
  const roots: Entity[] = [];
  const childMap = new Map<string, Entity[]>();

  for (const entity of entities) {
    if (!entity.parentId || !byId.has(entity.parentId)) {
      roots.push(entity);
      continue;
    }
    const bucket = childMap.get(entity.parentId);
    if (bucket) bucket.push(entity);
    else childMap.set(entity.parentId, [entity]);
  }

  // 与 childrenOf 同序：同父内任一实体带 order 时按 order ?? 原下标排序
  for (const [parentId, kids] of childMap) {
    if (kids.every((e) => e.order === undefined)) continue;
    childMap.set(
      parentId,
      kids
        .map((e, i) => ({ e, k: e.order ?? i }))
        .sort((a, b) => a.k - b.k)
        .map((p) => p.e),
    );
  }

  const ordered: Entity[] = [];
  const seen = new Set<string>();
  const visit = (entity: Entity): void => {
    if (seen.has(entity.id)) return;
    seen.add(entity.id);
    ordered.push(entity);
    for (const child of childMap.get(entity.id) ?? []) visit(child);
  };

  for (const root of roots) visit(root);
  // 坏图兜底：环上节点不可达任何根，按数组序补在末尾（不让实体静默消失）；
  // seen 保证每个 id 只投影一次，递归必然终止
  for (const entity of entities) {
    if (!seen.has(entity.id)) visit(entity);
  }
  return ordered;
}

/**
 * 元素视图单一消费入口（只读，renderer / exporters / IR 过渡期统一走这里）：
 * - element-native 页面：原样返回事实数据
 * - entities-native 页面：按树序投影 + memo（冻结；渲染循环每帧调用，不做重复分配）
 */
export function resolveElements(page: Page): readonly Element[] {
  if (isElementNative(page)) return page.elements;
  const src: readonly Entity[] = page.entities;
  const cached = elementsMemo.get(src);
  if (cached) return cached;
  const elements: readonly Element[] = Object.freeze(entitiesInTreeOrder(src).map(entityToElement));
  elementsMemo.set(src, elements);
  return elements;
}

/* ── 投影（typed，禁双层 cast） ── */

type ElementBaseFields = Omit<BaseElement, 'type'>;

/** 投影默认色的单一事实源（仅颜色这类无中性值的字段允许回落 schema 定义；
 *  radius / strokeWidth 等有中性值的量一律回落中性值，不编造样式） */
const DEFAULT_TEXT_COLOR = ELEMENT_META.text.defaults.color;
const DEFAULT_BUTTON_TEXT_COLOR = ELEMENT_META.button.defaults.textColor;

/** 几何/可见性以实体 transform 为准的公共字段 */
function baseFrom(e: Entity): ElementBaseFields {
  const t = e.components.transform;
  return {
    id: e.id,
    name: e.name,
    x: t.x,
    y: t.y,
    w: t.w,
    h: t.h,
    ...(t.rotation ? { rotation: t.rotation } : {}),
    ...(e.opacity !== undefined ? { opacity: e.opacity } : {}),
    ...(e.locked ? { locked: true } : {}),
    ...(e.visible === false ? { visible: false } : {}),
    ...(t.anchor ? { anchor: t.anchor } : {}),
  };
}

/** 无视觉/无法表达的实体占位：全透明黑（六导出器颜色换算只认 hex，禁颜色关键字） */
function placeholder(base: ElementBaseFields): RectElement {
  return { ...base, type: 'rect', fill: '#000000', opacity: 0, radius: 0 };
}

/**
 * 实体 → 元素投影：
 * - 带 legacySource（派生视图）：原始元素作底，但**先摘掉实体权威字段**再整体覆盖——
 *   条件展开的键在实体侧缺失时不会出现在 base 里，若直接 Object.assign 会让旧值穿透
 *   （visible:true 投影后仍 false、解锁仍 locked、rotation 转回 0 仍旋转…）。
 *   其余字段（list 五字段 / button.disabled / states / interactions / componentId）原样保留 → 往返无损
 * - 纯组件实体（entities-native）：按具体元素接口投影，表达不了的下沉 projectionLoss
 */
export function entityToElement(e: Entity): Element {
  const base = baseFrom(e);
  if (!e.legacySource) return projectComponents(e, base);
  // 解构丢弃实体权威键（rest 剩余字段含 type），再整体覆盖；联合类型上展开会分发，无需 cast
  const {
    x: _x,
    y: _y,
    w: _w,
    h: _h,
    rotation: _rotation,
    opacity: _opacity,
    locked: _locked,
    visible: _visible,
    anchor: _anchor,
    ...rest
  } = e.legacySource;
  return { ...rest, ...base };
}

function projectComponents(e: Entity, base: ElementBaseFields): Element {
  const { shape, sprite, text, collider } = e.components;
  const kind = sourceElementType(e);

  // button：判别位优先（shape+text 的「带标题面板」不再误判）；无溯源时 shape+text 回落按钮
  if (kind === 'button' || (kind === undefined && shape && text)) {
    if (!shape || !text) return placeholder(base);
    const radius = shape.shape === 'rect' ? shape.radius : undefined;
    const el: ButtonElement = {
      ...base,
      type: 'button',
      label: text.content,
      fill: shape.fill,
      textColor: text.color ?? DEFAULT_BUTTON_TEXT_COLOR,
      radius: radius ?? 0,
      fontSize: text.fontSize,
    };
    return el;
  }
  // list：语义无组件承载，转换工具物化前投影为占位（projectionLoss 提示）
  if (kind === 'list') return placeholder(base);
  if (kind === 'ellipse' || (!kind && shape?.shape === 'ellipse')) {
    if (!shape || shape.shape !== 'ellipse') return placeholder(base);
    const el: EllipseElement = { ...base, type: 'ellipse', fill: shape.fill };
    return el;
  }
  if (kind === 'rect' || (!kind && shape?.shape === 'rect')) {
    if (!shape || shape.shape !== 'rect') return placeholder(base);
    const el: RectElement = {
      ...base,
      type: 'rect',
      fill: shape.fill,
      radius: shape.radius ?? 0,
      ...(shape.stroke ? { stroke: shape.stroke } : {}),
    };
    return el;
  }
  if (kind === 'image' || (!kind && sprite)) {
    if (!sprite) return placeholder(base);
    const el: ImageElement = {
      ...base,
      type: 'image',
      src: sprite.src,
      fit: sprite.fit ?? 'fill',
      ...(sprite.nineSlice ? { nineSlice: sprite.nineSlice } : {}),
    };
    return el;
  }
  if (kind === 'text' || (!kind && text)) {
    if (!text) return placeholder(base);
    const el: TextElement = {
      ...base,
      type: 'text',
      text: text.content,
      fontSize: text.fontSize,
      color: text.color ?? DEFAULT_TEXT_COLOR,
      ...(text.bold ? { bold: true } : {}),
      ...(text.align ? { align: text.align } : {}),
    };
    return el;
  }
  if (kind === 'hotspot' && collider !== undefined) {
    const el: HotspotElement = { ...base, type: 'hotspot' };
    return el;
  }
  return placeholder(base);
}

/** 投影保真度检查：entities-native 实体投影到元素时会丢什么
 *  （供 1.4.0 转换工具 / MCP / 导出产 TODO 而非静默丢弃）。
 *  分两类：① 组件之间的互斥冲突；② 元素模型根本没有对应字段的量。
 *  契约：返回空数组 ⟺ 投影无损（elementToEntity(entityToElement(e)) 组件袋等价）。 */
export function projectionLoss(e: Entity): string[] {
  if (e.legacySource) return [];
  const c = e.components;
  const loss: string[] = [];
  // ① 组件互斥：元素模型同一次只能表达一种视觉/交互角色
  if (c.shape && c.sprite) loss.push('sprite');
  if (c.sprite && c.text) loss.push('text');
  // collider：无 hotspot 溯源时（纯逻辑/伴随视觉组件）投影即丢失碰撞语义
  if (c.collider && sourceElementType(e) !== 'hotspot') loss.push('collider');
  if (c.script) loss.push('script');
  if (c.animator) loss.push('animator');
  if (c.sound) loss.push('sound');
  if (e.parentId) loss.push('parentId');
  if (sourceElementType(e) === 'list') loss.push('list-items');
  // ② 元素模型无对应字段的量（transformSystem 一写 scale 就会被投影静默吃掉）
  const t = c.transform;
  if (t.scaleX !== 1 || t.scaleY !== 1) loss.push('scale');
  if (c.sprite?.tint) loss.push('sprite.tint');
  if (c.sprite?.flipX || c.sprite?.flipY) loss.push('sprite.flip');
  if (c.shape?.strokeWidth !== undefined) loss.push('shape.strokeWidth');
  if (c.shape?.shape === 'ellipse' && c.shape.stroke) loss.push('shape.stroke');
  // hotspot 溯源时 collider 的尺寸/偏移也会丢（HotspotElement 只有几何）
  if (sourceElementType(e) === 'hotspot' && c.collider) {
    const col = c.collider;
    const sized = col.shape === 'box' ? col.w !== undefined || col.h !== undefined : col.radius !== undefined;
    if (sized || col.offsetX !== 0 || col.offsetY !== 0) loss.push('collider.geometry');
  }
  return loss;
}
