/**
 * 实体-组件场景图测试（1.3.0，含评审修订：ShapeComponent / 双解析器 / 不写盘派生）
 */
import { describe, it, expect } from 'vitest';
import { IdGen } from '../src/core/id';
import { createElement, createDemoDoc, deserialize, serialize } from '../src/core/doc';
import type { ButtonElement, Element, Entity, EntityPage, GameUIDoc, NativeEntity, Page, RectElement, TextElement } from '../src/core/types';
import {
  setComponent,
  removeComponent,
  query,
  childrenOf,
  findEntity,
  elementToEntity,
  elementsToEntities,
  resolveEntities,
  resolveElements,
  entityToElement,
  sourceElementType,
  projectionLoss,
  isEntityNative,
  validateEntityGraph,
  hasEntityGraphBlockingIssues,
  rootsOf,
  reparentEntities,
  renumberSiblingOrders,
} from '../src/core/scene-graph';
import { getExporters, registerBuiltins } from '../src/exporters/index';

registerBuiltins();

const gen = new IdGen(() => 0.5);
const el = (type: Parameters<typeof createElement>[1], over: Record<string, unknown> = {}): Element =>
  createElement(gen, type, { x: 10, y: 20, w: 100, h: 50 }, over);

const entity = (id: string, over: Partial<Entity> = {}): Entity => ({
  id,
  name: id,
  components: {
    transform: { x: 0, y: 0, w: 10, h: 10, rotation: 0, scaleX: 1, scaleY: 1 },
  },
  ...over,
});

/** 事实源实体（无 legacySource，可直接落 Page.entities —— DerivedEntity 会被类型拒绝） */
const native = (id: string, over: Partial<NativeEntity> = {}): NativeEntity => entity(id, over) as NativeEntity;

describe('setComponent / removeComponent', () => {
  it('新增组件不可变：原实体不受影响', () => {
    const e = entity('a');
    const next = setComponent(e, 'sprite', { src: 'x.png' });
    expect(next.components.sprite).toEqual({ src: 'x.png' });
    expect(e.components.sprite).toBeUndefined();
    expect(e.components).not.toBe(next.components);
  });

  it('替换已有组件保留其余组件', () => {
    const e = setComponent(entity('a'), 'text', { content: 'hi', fontSize: 16 });
    const next = setComponent(e, 'text', { content: 'yo', fontSize: 20 });
    expect(next.components.text).toEqual({ content: 'yo', fontSize: 20 });
    expect(e.components.text).toEqual({ content: 'hi', fontSize: 16 });
  });

  it('移除非 transform 组件；transform 守卫与未命中返回原引用', () => {
    const e = setComponent(entity('a'), 'collider', { shape: 'box', isTrigger: false, offsetX: 0, offsetY: 0 });
    const next = removeComponent(e, 'collider');
    expect(next.components.collider).toBeUndefined();
    expect(removeComponent(e, 'transform')).toBe(e);
    const plain = entity('p');
    expect(removeComponent(plain, 'sound')).toBe(plain);
  });
});

describe('query / childrenOf / findEntity', () => {
  const list = [
    entity('t'),
    setComponent(entity('s'), 'sprite', { src: 'a.png' }),
    setComponent(setComponent(entity('sc'), 'sprite', { src: 'b.png' }), 'collider', {
      shape: 'circle',
      isTrigger: true,
      offsetX: 1,
      offsetY: 2,
    }),
  ];

  it('单键过滤', () => {
    expect(query(list, 'sprite').map((e) => e.id)).toEqual(['s', 'sc']);
    expect(query(list, 'sound')).toEqual([]);
  });

  it('多键 AND 过滤（shape → sprite → text 组件键）', () => {
    expect(query(list, 'sprite', 'collider').map((e) => e.id)).toEqual(['sc']);
    const btn = setComponent(
      setComponent(entity('b'), 'shape', { shape: 'rect', fill: '#22c55e', radius: 10 }),
      'text',
      { content: '进入', fontSize: 18 },
    );
    expect(query([btn], 'shape', 'text').map((e) => e.id)).toEqual(['b']);
  });

  it('childrenOf：根/子级 + order 排序；无 order 保持原序不被重排', () => {
    const tree = [
      entity('root'),
      entity('c2', { parentId: 'root', order: 2 }),
      entity('c1', { parentId: 'root', order: 1 }),
      entity('grand', { parentId: 'c1' }),
    ];
    expect(childrenOf(tree, null).map((e) => e.id)).toEqual(['root']);
    expect(childrenOf(tree, 'root').map((e) => e.id)).toEqual(['c1', 'c2']);
    // 混合：无 order 者按当前位置落位（?? index）——m1 在 index 0 原地保持
    const mixed = [entity('m1', { parentId: 'r' }), entity('m0', { parentId: 'r', order: 0 }), entity('m2', { parentId: 'r' })];
    expect(childrenOf(mixed, 'r').map((e) => e.id)).toEqual(['m1', 'm0', 'm2']);
    // 全员无 order：保持数组原序
    const plain = [entity('a', { parentId: 'r' }), entity('b', { parentId: 'r' })];
    expect(childrenOf(plain, 'r').map((e) => e.id)).toEqual(['a', 'b']);
    expect(childrenOf(tree, 'missing')).toEqual([]);
  });

  it('findEntity 命中与未命中', () => {
    expect(findEntity(list, 's')?.name).toBe('s');
    expect(findEntity(list, 'zz')).toBeUndefined();
  });
});

describe('elementToEntity（评审修订后映射）', () => {
  it('rect → shape(rect, fill/radius/stroke)', () => {
    const e = elementToEntity(el('rect', { fill: '#111', radius: 12, stroke: '#fff' }));
    expect(e.components.shape).toEqual({ shape: 'rect', fill: '#111', radius: 12, stroke: '#fff' });
    expect(e.components.sprite).toBeUndefined();
  });

  it('ellipse → shape(ellipse)', () => {
    const e = elementToEntity(el('ellipse', { fill: '#22c55e' }));
    expect(e.components.shape).toEqual({ shape: 'ellipse', fill: '#22c55e' });
  });

  it('image → transform + sprite（src/fit/nineSlice）', () => {
    const e = elementToEntity(el('image', {
      src: 'assets/bg.png', fit: 'cover',
      nineSlice: { left: 8, top: 8, right: 8, bottom: 8 },
    }));
    expect(e.components.transform).toMatchObject({ x: 10, y: 20, w: 100, h: 50, rotation: 0, scaleX: 1, scaleY: 1 });
    expect(e.components.sprite).toEqual({
      src: 'assets/bg.png', fit: 'cover',
      nineSlice: { left: 8, top: 8, right: 8, bottom: 8 },
    });
    expect(e.tags).toEqual(['element', 'element:image']);
    expect(e.legacySource).toBeDefined();
  });

  it('text → content 取 el.text（非 name），样式随行', () => {
    const e = elementToEntity(el('text', { text: '开始游戏', fontSize: 24, color: '#fff', bold: true, align: 'left' }));
    expect(e.components.text).toEqual({ content: '开始游戏', fontSize: 24, color: '#fff', bold: true, align: 'left' });
  });

  it('button → shape(fill/radius) + text(label)：语义完整不丢视觉', () => {
    const e = elementToEntity(el('button', { label: '进入', fill: '#22c55e', textColor: '#000', radius: 14, fontSize: 18 }));
    expect(e.components.shape).toEqual({ shape: 'rect', fill: '#22c55e', radius: 14 });
    expect(e.components.text).toEqual({ content: '进入', fontSize: 18, color: '#000', bold: true });
  });

  it('hotspot → collider(isTrigger)：天然可被点击检测消费', () => {
    const e = elementToEntity(el('hotspot'));
    expect(e.components.collider).toEqual({ shape: 'box', offsetX: 0, offsetY: 0, isTrigger: true });
  });

  it('opacity 提升到实体级；locked/visible 随行', () => {
    const raw = el('rect', { fill: '#111', radius: 0 });
    raw.opacity = 0.6;
    raw.locked = true;
    raw.visible = false;
    const e = elementToEntity(raw);
    expect(e.opacity).toBe(0.6);
    expect(e.locked).toBe(true);
    expect(e.visible).toBe(false);
  });

  it('批量升级：order 写入数组下标（sibling index 稳定）', () => {
    const ents = elementsToEntities([
      el('rect', { fill: '#000', radius: 0 }),
      el('ellipse', { fill: '#111' }),
      el('text', { text: 't', fontSize: 12, color: '#fff' }),
    ]);
    expect(ents.map((e) => e.order)).toEqual([0, 1, 2]);
    expect(ents.map((e) => e.id)).toEqual(ents.map((e) => e.id));
  });
});

describe('validateEntityGraph（1.4.0 前置：成环检测上移 core）', () => {
  it('合法树无问题、不阻塞', () => {
    const ents = [entity('root'), entity('a', { parentId: 'root' }), entity('b', { parentId: 'root' })];
    expect(validateEntityGraph(ents)).toEqual([]);
    expect(hasEntityGraphBlockingIssues(ents)).toBe(false);
  });

  it('重复 id 报 DUPLICATE_ID（阻塞）', () => {
    const ents = [entity('a'), entity('a')];
    expect(validateEntityGraph(ents).map((i) => i.code)).toContain('DUPLICATE_ID');
    expect(hasEntityGraphBlockingIssues(ents)).toBe(true);
  });

  it('缺失父报 MISSING_PARENT（仅告警，不阻塞）', () => {
    const ents = [entity('child', { parentId: 'missing' })];
    expect(validateEntityGraph(ents)).toEqual([
      expect.objectContaining({ code: 'MISSING_PARENT', entityId: 'child' }),
    ]);
    expect(hasEntityGraphBlockingIssues(ents)).toBe(false);
  });

  it('三节点环报 PARENT_CYCLE（阻塞）', () => {
    const ents = [entity('a', { parentId: 'b' }), entity('b', { parentId: 'c' }), entity('c', { parentId: 'a' })];
    expect(validateEntityGraph(ents).map((i) => i.code)).toContain('PARENT_CYCLE');
    expect(hasEntityGraphBlockingIssues(ents)).toBe(true);
  });

  it('自指环（parentId === id）同样报 PARENT_CYCLE', () => {
    expect(validateEntityGraph([entity('a', { parentId: 'a' })]).map((i) => i.code)).toContain('PARENT_CYCLE');
  });

  it('孤儿按根处理：dangling parent 的实体不得从树遍历消失', () => {
    const ents = [entity('root'), entity('orphan', { parentId: 'missing' })];
    expect(rootsOf(ents).map((e) => e.id)).toEqual(['root', 'orphan']);
    // 树遍历统一入口：childrenOf(null) 等价 rootsOf
    expect(childrenOf(ents, null).map((e) => e.id)).toEqual(['root', 'orphan']);
  });

  it('单趟三色：10k 链 + 一个三元环只报 1 条 PARENT_CYCLE', () => {
    const ents: Entity[] = [];
    for (let i = 0; i < 10_000; i += 1) {
      ents.push(entity(`n${i}`, i === 0 ? {} : { parentId: `n${i - 1}` }));
    }
    ents.push(
      entity('a', { parentId: 'b' }),
      entity('b', { parentId: 'c' }),
      entity('c', { parentId: 'a' }),
    );
    const cycles = validateEntityGraph(ents).filter((i) => i.code === 'PARENT_CYCLE');
    expect(cycles).toHaveLength(1);
    expect(cycles[0]?.message).toContain('a -> b -> c -> a');
  });
});

describe('reparentEntities / renumberSiblingOrders（1.4.0 前置：同父 order 语义）', () => {
  const tree = (): NativeEntity[] => [
    native('a', { order: 0 }),
    native('b', { order: 1 }),
    native('c', { order: 2 }),
  ];

  it('插入根级中间：目标父 siblings 重编号 0..n，数组序即投影序', () => {
    const next = reparentEntities([...tree(), native('d')], ['d'], null, 1);
    expect(next.map((e) => e.id)).toEqual(['a', 'd', 'b', 'c']);
    expect(childrenOf(next, null).map((e) => e.order)).toEqual([0, 1, 2, 3]);
  });

  it('跨父移动：源组与目标组各自从 0 重编号', () => {
    const ents = [
      native('p1'),
      native('x', { parentId: 'p1', order: 0 }),
      native('y', { parentId: 'p1', order: 1 }),
      native('p2'),
      native('z', { parentId: 'p2', order: 0 }),
    ];
    const next = reparentEntities(ents, ['x'], 'p2', 0);
    expect(next.map((e) => e.id)).toEqual(['p1', 'y', 'p2', 'x', 'z']);
    expect(childrenOf(next, 'p1').map((e) => [e.id, e.order])).toEqual([['y', 0]]);
    expect(childrenOf(next, 'p2').map((e) => [e.id, e.order])).toEqual([['x', 0], ['z', 1]]);
  });

  it('insertIndex 越界钳制到 [0, siblings.length]', () => {
    const head = reparentEntities(tree(), ['c'], null, -5);
    expect(childrenOf(head, null).map((e) => e.id)).toEqual(['c', 'a', 'b']);
    const tail = reparentEntities(tree(), ['a'], null, 99);
    expect(childrenOf(tail, null).map((e) => e.id)).toEqual(['b', 'c', 'a']);
  });

  it('多选移动保持源数组相对顺序（与 ids 传参顺序无关）', () => {
    const next = reparentEntities(tree(), ['c', 'a'], null, 0);
    expect(childrenOf(next, null).map((e) => e.id)).toEqual(['a', 'c', 'b']);
  });

  it('同父内移动 = 重排序，不产生重复条目', () => {
    const next = reparentEntities(tree(), ['b'], null, 0);
    expect(childrenOf(next, null).map((e) => e.id)).toEqual(['b', 'a', 'c']);
    expect(next).toHaveLength(3);
  });

  it('renumberSiblingOrders：只重写 order，数组顺序不变（同父按数组位置 0..n）', () => {
    const ents = [
      native('p'),
      native('b', { parentId: 'p', order: 5 }),
      native('a', { parentId: 'p', order: 2 }),
      native('r2', { order: 7 }),
      native('r1', { order: 1 }),
    ];
    const next = renumberSiblingOrders(ents);
    expect(next.map((e) => e.id)).toEqual(['p', 'b', 'a', 'r2', 'r1']);
    expect(next.map((e) => e.order)).toEqual([0, 0, 1, 1, 2]);
    expect(childrenOf(next, 'p').map((e) => [e.id, e.order])).toEqual([['b', 0], ['a', 1]]);
    expect(childrenOf(next, null).map((e) => [e.id, e.order])).toEqual([['p', 0], ['r2', 1], ['r1', 2]]);
  });

  it('renumberSiblingOrders：order 未变化时返回原对象引用（不击穿 memo）', () => {
    const a = native('a', { order: 0 });
    const b = native('b', { order: 1 });
    const next = renumberSiblingOrders([a, b]);
    expect(next[0]).toBe(a);
    expect(next[1]).toBe(b);
  });

  it('拒绝把父实体拖进自身或其子孙（reparent 不造环）', () => {
    const ents = [
      native('root'),
      native('child', { parentId: 'root' }),
      native('grand', { parentId: 'child' }),
      native('other'),
    ];
    expect(() => reparentEntities(ents, ['root'], 'root', 0)).toThrow(/inside the moved subtree/);
    expect(() => reparentEntities(ents, ['root'], 'grand', 0)).toThrow(/inside the moved subtree/);
    expect(() => reparentEntities(ents, ['child', 'grand'], 'grand', 0)).toThrow(/inside the moved subtree/);
    // 合法方向：整棵子树拖进无关节点
    expect(() => reparentEntities(ents, ['root'], 'other', 0)).not.toThrow();
  });

  it('回归锁：reparent 后 resolveElements 的 id 序列 = 数组顺序（不是 order 字段）', () => {
    const rect = (id: string): NativeEntity =>
      native(id, {
        components: {
          transform: { x: 0, y: 0, w: 10, h: 10, rotation: 0, scaleX: 1, scaleY: 1 },
          shape: { shape: 'rect', fill: '#000', radius: 0 },
        },
      });
    const entities = [rect('r1'), rect('r2'), rect('r3')];
    const page: EntityPage = { id: 'p', name: 'P', w: 100, h: 100, bg: '#000', model: 'entities', entities };
    expect(resolveElements(page).map((e) => e.id)).toEqual(['r1', 'r2', 'r3']);

    const moved = reparentEntities(entities, ['r3'], null, 0);
    const nextPage: EntityPage = { ...page, entities: moved };
    expect(resolveElements(nextPage).map((e) => e.id)).toEqual(['r3', 'r1', 'r2']);
  });
});

describe('resolveEntities / resolveElements 双解析器', () => {
  it('element-native：派生 + memo 命中返回同一数组', () => {
    const page: Page = { id: 'p', name: 'P', w: 100, h: 100, bg: '#000', elements: [el('rect', { fill: '#000', radius: 0 })] };
    const a = resolveEntities(page);
    const b = resolveEntities(page);
    expect(a).toBe(b);
    expect(a[0]!.components.shape).toEqual({ shape: 'rect', fill: '#000', radius: 0 });
  });

  it('elements 数组身份变化后缓存失效重算', () => {
    const page: Page = { id: 'p', name: 'P', w: 100, h: 100, bg: '#000', elements: [el('rect', { fill: '#000', radius: 0 })] };
    expect(resolveEntities(page)).toHaveLength(1);
    page.elements = [...page.elements, el('ellipse', { fill: '#111' })];
    expect(resolveEntities(page)).toHaveLength(2);
  });

  it('派生不落盘：resolve 后 page.entities 仍为 undefined', () => {
    const page: Page = { id: 'p', name: 'P', w: 100, h: 100, bg: '#000', elements: [el('rect', { fill: '#000', radius: 0 })] };
    resolveEntities(page);
    expect(page.entities).toBeUndefined();
  });

  it('entities-native：直接返回事实数据（同一引用）', () => {
    const ents: NativeEntity[] = [native('e1')];
    const page: Page = { id: 'p', name: 'P', w: 100, h: 100, bg: '#000', model: 'entities', entities: ents };
    expect(resolveEntities(page)).toBe(ents);
  });

  it('判别联合类型闸门：elements / entities 互斥只存在于编译期', () => {
    const ents: NativeEntity[] = [native('a')];
    const ep: EntityPage = { id: 'p', name: 'P', w: 1, h: 1, bg: '#000', model: 'entities', entities: ents };
    expect(isEntityNative(ep)).toBe(true);

    // @ts-expect-error entities-native 页面不允许同时持有 elements（单一事实源）
    const doubleEntity: Page = { id: 'p', name: 'P', w: 1, h: 1, bg: '#000', model: 'entities', entities: ents, elements: [] };
    void doubleEntity;

    // @ts-expect-error element-native 页面不允许同时持有 entities
    const doubleElement: Page = { id: 'p', name: 'P', w: 1, h: 1, bg: '#000', elements: [], entities: ents };
    void doubleElement;
  });

  it('resolveElements：element-native 原样返回', () => {
    const els = [el('rect', { fill: '#000', radius: 0 })];
    const page = { id: 'p', name: 'P', w: 100, h: 100, bg: '#000', elements: els };
    expect(resolveElements(page)).toBe(els);
  });

  it('元素页 id 序列回归锁：树序改造不影响数组序', () => {
    const els = [el('rect', { fill: '#000', radius: 0 }), el('text'), el('button')];
    const page: Page = { id: 'p', name: 'P', w: 100, h: 100, bg: '#000', elements: els };
    expect(resolveElements(page).map((e) => e.id)).toEqual(els.map((e) => e.id));
  });

  it('实体页投影按树序：rootsOf → childrenOf DFS，父在子前', () => {
    const page: EntityPage = {
      id: 'p', name: 'P', w: 100, h: 100, bg: '#000', model: 'entities',
      entities: [
        native('child', { parentId: 'parent', order: 0 }),
        native('root2'),
        native('parent'),
        native('root1'),
      ],
    };
    expect(resolveElements(page).map((e) => e.id)).toEqual(['root2', 'parent', 'child', 'root1']);
  });

  it('实体页孤儿按根参与树序投影（不静默消失）', () => {
    const page: EntityPage = {
      id: 'p', name: 'P', w: 100, h: 100, bg: '#000', model: 'entities',
      entities: [native('orphan', { parentId: 'missing' }), native('root')],
    };
    expect(resolveElements(page).map((e) => e.id)).toEqual(['orphan', 'root']);
  });

  it('防御性 seen：已有环的坏图投影不挂死且每个实体只出现一次', () => {
    const page: EntityPage = {
      id: 'p', name: 'P', w: 100, h: 100, bg: '#000', model: 'entities',
      entities: [native('a', { parentId: 'b' }), native('b', { parentId: 'a' }), native('root')],
    };
    expect(resolveElements(page).map((e) => e.id)).toEqual(['root', 'a', 'b']);
  });
});

describe('entityToElement 投影（entities-native 过渡视图）', () => {
  it('button（shape+text）无损往返', () => {
    const src = el('button', { label: '进入', fill: '#22c55e', textColor: '#000', radius: 14, fontSize: 18 });
    const back = entityToElement(elementToEntity(src));
    expect(back.type).toBe('button');
    expect(back).toMatchObject({ label: '进入', fill: '#22c55e', textColor: '#000', radius: 14, fontSize: 18 });
  });

  it('image / text / ellipse / hotspot 往返保型', () => {
    const img = el('image', { src: 'a.png', fit: 'contain' });
    expect(entityToElement(elementToEntity(img))).toMatchObject({ type: 'image', src: 'a.png', fit: 'contain' });
    const txt = el('text', { text: 'hi', fontSize: 20, color: '#fff' });
    expect(entityToElement(elementToEntity(txt))).toMatchObject({ type: 'text', text: 'hi', fontSize: 20, color: '#fff' });
    const ell = el('ellipse', { fill: '#111' });
    expect(entityToElement(elementToEntity(ell))).toMatchObject({ type: 'ellipse', fill: '#111' });
    const hot = el('hotspot');
    expect(entityToElement(elementToEntity(hot))).toMatchObject({ type: 'hotspot' });
  });

  it('resolveElements 对 entities-native 页面投影', () => {
    const page: Page = {
      id: 'p', name: 'P', w: 100, h: 100, bg: '#000',
      model: 'entities',
      entities: [
        native('img1', {
          components: {
            transform: { x: 0, y: 0, w: 20, h: 20, rotation: 0, scaleX: 1, scaleY: 1 },
            sprite: { src: 'a.png', fit: 'fill' },
          },
        }),
      ],
    };
    const projected = resolveElements(page);
    expect(projected).toHaveLength(1);
    expect(projected[0]).toMatchObject({ type: 'image', src: 'a.png' });
  });
});

describe('序列化铁律：派生实体不写盘', () => {
  it('老文档加载后序列化，字节与原文件一致', () => {
    const doc = createDemoDoc(new IdGen(() => 0.42));
    const raw = serialize(doc);
    expect(deserialize(raw) && serialize(deserialize(raw))).toBe(raw);
  });

  it('resolve 后再序列化仍不含 entities', () => {
    const doc = createDemoDoc(new IdGen(() => 0.42));
    for (const p of doc.pages) resolveEntities(p);
    const raw = serialize(doc);
    expect(raw).not.toContain('"entities"');
  });

  it('entities-native 页面的 entities 正常序列化', () => {
    const doc: GameUIDoc = {
      version: 1,
      name: 'T',
      pages: [{
        id: 'p1', name: 'P', w: 100, h: 100, bg: '#000', model: 'entities',
        entities: [native('r1', {
          components: {
            transform: { x: 0, y: 0, w: 10, h: 10, rotation: 0, scaleX: 1, scaleY: 1 },
            shape: { shape: 'rect', fill: '#000', radius: 0 },
          },
        })],
      }],
      assets: [],
    };
    const raw = serialize(doc);
    expect(raw).toContain('"entities"');
    expect(raw).toContain('"model"');
    const loaded = deserialize(raw);
    expect(loaded.pages[0]!.entities).toHaveLength(1);
  });

  it('外部 JSON 中带 legacySource 的实体：serialize 剥离（半迁移态运行时防御）+ 往返稳定', () => {
    // 类型契约禁止 entities-native 页持有 legacySource；此处模拟外部/半迁移 JSON 的运行时输入
    const external = JSON.stringify({
      version: 1,
      name: 'T',
      pages: [{
        id: 'p1', name: 'P', w: 100, h: 100, bg: '#000', model: 'entities',
        entities: [{
          ...native('e1', {
            components: {
              transform: { x: 0, y: 0, w: 10, h: 10, rotation: 0, scaleX: 1, scaleY: 1 },
              text: { content: '进入', fontSize: 20, color: '#000', bold: true as const },
            },
          }),
          legacySource: el('button', { label: '进入', fill: '#22c55e', textColor: '#000', radius: 14 }),
        }],
      }],
      assets: [],
    });
    const loaded = deserialize(external);
    const out = serialize(loaded);
    expect(out).not.toContain('"legacySource"');
    // 组件数据保留
    expect(JSON.parse(out).pages[0].entities[0].components.text.content).toBe('进入');
    // 剥离后往返稳定
    expect(serialize(deserialize(out))).toBe(out);
  });

  it('deserialize 图闸门：成环/重复 id 阻塞加载，缺失父降级放行', () => {
    const page = (entities: NativeEntity[]): string =>
      JSON.stringify({
        version: 1,
        name: 'Bad',
        pages: [{ id: 'p1', name: 'P', w: 10, h: 10, bg: '#000', model: 'entities', entities }],
        assets: [],
      });

    expect(() =>
      deserialize(page([native('a', { parentId: 'b' }), native('b', { parentId: 'a' })])),
    ).toThrow(/Parent cycle/);
    expect(() => deserialize(page([native('a'), native('a')]))).toThrow(/Duplicate entity id/);

    // 缺失父非阻塞：加载后按根处理，实体不丢
    const loaded = deserialize(page([native('orphan', { parentId: 'ghost' })]));
    expect(rootsOf(resolveEntities(loaded.pages[0]!)).map((e) => e.id)).toEqual(['orphan']);
  });
});

describe('终签 1 · 投影无损（types/legacySource 回归锁）', () => {
  const inter = { interactions: { click: [{ kind: 'navigate' as const, pageId: 'pg2' }] } };
  const comp = { componentId: 'comp-1' };
  const states = { states: { hover: { fill: '#33d17a' }, pressed: { opacity: 0.9 } } };

  function lossless(type: Parameters<typeof createElement>[1], over: Record<string, unknown>): void {
    const src = el(type, over);
    const e = elementToEntity(src);
    expect(e.legacySource).toBe(src);
    const back = entityToElement(e);
    expect(back).toEqual(src);
  }

  it('七控件带 states/interactions/componentId 往返 deep-equal', () => {
    lossless('rect', { fill: '#111', radius: 6, ...inter, ...comp, ...states });
    lossless('ellipse', { fill: '#222', ...inter, ...comp });
    lossless('text', { text: '标题', fontSize: 22, color: '#fff', ...inter, ...comp });
    lossless('image', { src: 'a.png', fit: 'cover', ...inter, ...comp });
    lossless('button', { label: '进入', fill: '#22c55e', textColor: '#000', radius: 12, disabled: true, ...inter, ...comp, ...states });
    lossless('list', { items: 7, itemH: 80, gap: 12, fill: '#161b17', radius: 10, ...inter, ...comp });
    lossless('hotspot', { ...inter, ...comp });
  });

  it('button.disabled 与 list 五字段逐项保留', () => {
    const btn = el('button', { label: '禁用按钮', fill: '#333', textColor: '#fff', radius: 8, disabled: true });
    const backBtn = entityToElement(elementToEntity(btn)) as ButtonElement;
    expect(backBtn.disabled).toBe(true);
    expect(backBtn.label).toBe('禁用按钮');
    const list = el('list', { items: 9, itemH: 70, gap: 8, fill: '#161b17', radius: 14 });
    const backList = entityToElement(elementToEntity(list));
    expect(backList).toMatchObject({ items: 9, itemH: 70, gap: 8, fill: '#161b17', radius: 14 });
  });
});

describe('终签 2 · memo 真命中', () => {
  it('同一 elements 数组重复调用返回同一引用', () => {
    const els = [el('rect', { fill: '#000', radius: 0 }), el('text', { text: 't', fontSize: 12, color: '#fff' })];
    const page: Page = { id: 'p', name: 'P', w: 100, h: 100, bg: '#000', elements: els };
    const a = resolveEntities(page);
    const b = resolveEntities(page);
    expect(a).toBe(b);
  });

  it('resolvePage 包装新 page 对象但复用同一 elements 数组 → 仍命中', () => {
    const els = [el('rect', { fill: '#000', radius: 0 })];
    const p1: Page = { id: 'p', name: 'P', w: 100, h: 100, bg: '#000', elements: els };
    const a = resolveEntities(p1);
    // 模拟 store.page 的 resolvePage 包装（无组件实例时返回原对象；有实例时换壳保数组）
    const p2: Page = { ...p1, name: 'P-resolved' };
    const b = resolveEntities(p2);
    expect(b).toBe(a);
  });
});

describe('终签 3 · 投影产物喂六导出器', () => {
  it('纯逻辑实体占位投影导出，输出不含 NaN / undefined / transparent', () => {
    const logic: NativeEntity = {
      id: 'logic1',
      name: 'spawner',
      components: {
        transform: { x: 40, y: 40, w: 64, h: 64, rotation: 0, scaleX: 1, scaleY: 1 },
        collider: { shape: 'box', offsetX: 0, offsetY: 0, isTrigger: true },
        script: { graphId: 'g1' },
      },
      visible: true,
    };
    const page: Page = {
      id: 'pg', name: 'Native', w: 200, h: 200, bg: '#000000',
      model: 'entities', entities: [logic],
    };
    const projected = resolveElements(page);
    expect(projected[0]).toMatchObject({ type: 'rect', fill: '#000000', opacity: 0 });
    for (const ex of getExporters()) {
      // 导出器自行对 entity-native 页面投影，不再由测试双写 elements
      const r = ex.run(page);
      expect(r.code).not.toMatch(/NaN/);
      expect(r.code).not.toMatch(/undefined/);
      expect(r.code.toLowerCase()).not.toContain('transparent');
    }
  });

  it('projectionLoss 列出投影表达不了的语义', () => {
    const e: Entity = {
      id: 'x', name: 'x',
      components: {
        transform: { x: 0, y: 0, w: 1, h: 1, rotation: 0, scaleX: 1, scaleY: 1 },
        shape: { shape: 'rect', fill: '#111' },
        script: { graphId: 'g' },
      },
      parentId: 'p1',
    };
    expect(projectionLoss(e)).toEqual(['script', 'parentId']);
    // 派生视图零损失
    expect(projectionLoss(elementToEntity(el('list', { items: 3, itemH: 60, gap: 6, fill: '#111', radius: 4 })))).toEqual([]);
  });

  it('sourceElementType 判别位：list 标签的 shape+text 实体不再误判为 button', () => {
    const panel: Entity = {
      ...entity('panel'),
      tags: ['element', 'element:list'],
      components: {
        transform: { x: 0, y: 0, w: 200, h: 300, rotation: 0, scaleX: 1, scaleY: 1 },
        shape: { shape: 'rect', fill: '#161b17', radius: 12 },
        text: { content: '面板', fontSize: 16 },
      },
    };
    expect(sourceElementType(panel)).toBe('list');
    const projected = entityToElement(panel);
    expect(projected.type).toBe('rect'); // 占位，而非 button
    expect((projected as RectElement).opacity).toBe(0);
  });
});

describe('setComponent 类型收紧', () => {
  it('value 不接受 undefined（编译期拒绝，运行时宽松）', () => {
    const e = entity('a');
    // @ts-expect-error 组件值禁为 undefined：清组件只许走 removeComponent
    setComponent(e, 'shape', undefined);
  });
});

describe('终签锁 A · 实体侧字段权威性（条件展开不穿透）', () => {
  /** 构造一个「全套字段都在」的元素，升级后逐项改实体侧，断言投影跟实体走 */
  function sourceElement(): Element {
    const raw = el('button', {
      label: '进入', fill: '#22c55e', textColor: '#000', radius: 12,
      states: { hover: { fill: '#33d17a' } },
      interactions: { click: [{ kind: 'navigate' as const, pageId: 'pg2' }] },
      componentId: 'comp-x',
      disabled: true,
    });
    raw.rotation = 30;
    raw.opacity = 0.5;
    raw.locked = true;
    raw.visible = false;
    raw.anchor = { preset: 'center' };
    return raw;
  }

  it('改实体的 rotation 后投影跟实体走（不被 legacySource 旧值穿透）', () => {
    const e = elementToEntity(sourceElement());
    const turned = { ...e, components: { ...e.components, transform: { ...e.components.transform, rotation: 0 } } };
    const back = entityToElement(turned);
    expect(back.rotation).toBeUndefined();
  });

  it('改实体的 opacity / locked / visible / anchor 后投影跟实体走', () => {
    const e = elementToEntity(sourceElement());
    // 解锁、显示、去锚点、去不透明度
    const cleared: typeof e = {
      ...e,
      opacity: undefined,
      locked: undefined,
      visible: true,
      components: { ...e.components, transform: { ...e.components.transform, anchor: undefined } },
    };
    const back = entityToElement(cleared);
    expect(back.opacity).toBeUndefined();
    expect(back.locked).toBeUndefined();
    expect(back.visible).toBeUndefined(); // true 不写字段（配对：elementToEntity 的 ==! false）
    expect(back.anchor).toBeUndefined();
    // 非权威字段仍原样保留
    expect(back.states).toEqual({ hover: { fill: '#33d17a' } });
    expect(back.componentId).toBe('comp-x');
    expect((back as ButtonElement).disabled).toBe(true);
  });

  it('改实体的 geometries 后投影跟实体走，且顺序/交互字段不丢', () => {
    const e = elementToEntity(sourceElement());
    const moved: typeof e = {
      ...e,
      components: { ...e.components, transform: { ...e.components.transform, x: 99, y: 88, w: 7, h: 6 } },
    };
    const back = entityToElement(moved);
    expect([back.x, back.y, back.w, back.h]).toEqual([99, 88, 7, 6]);
    expect(back.interactions).toEqual({ click: [{ kind: 'navigate', pageId: 'pg2' }] });
  });
});

describe('终签锁 B · projectionLoss 完备性契约', () => {
  /** 投影可无损表达的组件袋（等价关系成立的那一侧） */
  const losslessBags: Array<[string, NativeEntity]> = [
    ['rect', native('a', {
      components: {
        transform: { x: 0, y: 0, w: 10, h: 10, rotation: 0, scaleX: 1, scaleY: 1 },
        shape: { shape: 'rect', fill: '#111', radius: 4 },
      },
    })],
    ['ellipse', native('b', {
      components: {
        transform: { x: 0, y: 0, w: 10, h: 10, rotation: 0, scaleX: 1, scaleY: 1 },
        shape: { shape: 'ellipse', fill: '#222' },
      },
    })],
    ['image', native('c', {
      components: {
        transform: { x: 0, y: 0, w: 10, h: 10, rotation: 0, scaleX: 1, scaleY: 1 },
        sprite: { src: 'a.png', fit: 'cover' },
      },
      tags: ['element', 'element:image'],
    })],
    ['text', native('d', {
      components: {
        transform: { x: 0, y: 0, w: 10, h: 10, rotation: 0, scaleX: 1, scaleY: 1 },
        text: { content: 'hi', fontSize: 16, color: '#e8ece8' },
      },
    })],
    ['hotspot（collider 默认几何）', native('e', {
      components: {
        transform: { x: 0, y: 0, w: 10, h: 10, rotation: 0, scaleX: 1, scaleY: 1 },
        collider: { shape: 'box', offsetX: 0, offsetY: 0, isTrigger: true },
      },
      tags: ['element', 'element:hotspot'],
    })],
    ['button', native('f', {
      components: {
        transform: { x: 0, y: 0, w: 10, h: 10, rotation: 0, scaleX: 1, scaleY: 1 },
        shape: { shape: 'rect', fill: '#22c55e', radius: 8 },
        text: { content: 'go', fontSize: 18, color: '#000' },
      },
      tags: ['element', 'element:button'],
    })],
  ];

  it('loss 为空 ⟺ 投影后组件袋等价（正向：无损集合逐个往返等价）', () => {
    for (const [label, e] of losslessBags) {
      expect(projectionLoss(e), `${label} 应零损失`).toEqual([]);
      const back = entityToElement(e);
      // 经元素重新升级后：sourceElementType 与视觉语义一致，组件袋关键字段等价
      const re = elementToEntity(back);
      expect(re.components.shape, label).toEqual(e.components.shape);
      if (e.components.sprite) expect(re.components.sprite, label).toEqual(e.components.sprite);
      if (e.components.text) {
        expect({ ...re.components.text, bold: e.components.text.bold ?? false }).toEqual({
          ...e.components.text,
          bold: e.components.text.bold ?? false,
        });
      }
      const t = re.components.transform;
      expect([t.x, t.y, t.w, t.h, t.rotation, t.scaleX, t.scaleY], label).toEqual([0, 0, 10, 10, 0, 1, 1]);
    }
  });

  it('每项丢失都必须被上报（反向：有损集合逐个命中；未知就漏报即失败）', () => {
    const base = (): NativeEntity => native('z', {
      components: {
        transform: { x: 0, y: 0, w: 10, h: 10, rotation: 0, scaleX: 1, scaleY: 1 },
        shape: { shape: 'rect', fill: '#111' },
      },
    });
    const withT = (patch: (e: NativeEntity) => NativeEntity) => patch(base());

    expect(projectionLoss(withT((e) => ({ ...e, components: { ...e.components, transform: { ...e.components.transform, scaleX: 2 } } })))).toContain('scale');
    expect(projectionLoss(withT((e) => ({ ...e, components: { ...e.components, sprite: { src: 'a.png', tint: '#f00' } } })))).toEqual(expect.arrayContaining(['sprite', 'sprite.tint']));
    expect(projectionLoss(withT((e) => ({ ...e, components: { ...e.components, sprite: { src: 'a.png', flipX: true } } })))).toContain('sprite.flip');
    expect(projectionLoss(withT((e) => ({
      ...e,
      components: { ...e.components, shape: { shape: 'rect', fill: '#111', strokeWidth: 3 } },
    })))).toContain('shape.strokeWidth');
    expect(projectionLoss(withT((e) => ({
      ...e,
      components: { ...e.components, shape: { shape: 'ellipse', fill: '#111', stroke: '#fff' } },
    })))).toContain('shape.stroke');
    // hotspot 溯源下 collider 的非默认几何
    expect(projectionLoss(native('h', {
      components: {
        transform: { x: 0, y: 0, w: 10, h: 10, rotation: 0, scaleX: 1, scaleY: 1 },
        collider: { shape: 'circle', radius: 7, offsetX: 2, offsetY: 0, isTrigger: true },
      },
      tags: ['element', 'element:hotspot'],
    }))).toContain('collider.geometry');
    // 其余既有项
    expect(projectionLoss(native('p', { components: { transform: { x: 0, y: 0, w: 1, h: 1, rotation: 0, scaleX: 1, scaleY: 1 }, script: { graphId: 'g' } }, parentId: 'root' }))).toEqual(expect.arrayContaining(['script', 'parentId']));
  });

  it('派生视图一律零损失（legacySource 短路）', () => {
    const raw = el('list', { items: 3, itemH: 60, gap: 6, fill: '#111', radius: 4 });
    raw.rotation = 45;
    raw.opacity = 0.3;
    raw.anchor = { preset: 'stretch-all' };
    expect(projectionLoss(elementToEntity(raw))).toEqual([]);
  });

  it('文本缺 color 时投影物化 schema 默认色：是「物化」不是「丢失」（loss 仍为空）', () => {
    const e = native('t2', {
      components: {
        transform: { x: 0, y: 0, w: 10, h: 10, rotation: 0, scaleX: 1, scaleY: 1 },
        text: { content: 'hi', fontSize: 16 },
      },
    });
    expect(projectionLoss(e)).toEqual([]);
    const back = entityToElement(e);
    // 唯一允许的字段增量：无中性值的颜色回落 schema 默认；round-trip 后再投影稳定（幂等）
    expect((back as TextElement).color).toBe('#e8ece8');
    expect(entityToElement(elementToEntity(back))).toEqual(back);
  });
});

describe('readonly 解析器（防原地改写污染 memo）', () => {
  const twoRects = (): Element[] => [
    el('rect', { fill: '#000', radius: 0 }),
    el('rect', { fill: '#111', radius: 0 }),
  ];

  it('element-native 派生结果被冻结：push / sort 原地改抛 TypeError', () => {
    const page: Page = { id: 'p', name: 'P', w: 100, h: 100, bg: '#000', elements: twoRects() };
    const ents = resolveEntities(page);
    expect(Object.isFrozen(ents)).toBe(true);
    expect(() => (ents as Entity[]).push(native('x'))).toThrow(TypeError);
    expect(() => { (ents as Entity[]).sort(() => 0); }).toThrow(TypeError);
  });

  it('entities-native 空页面直接返回事实数组（单一事实源，不做冻结拷贝）', () => {
    // 1.4.0：entities 必填，解析器零拷贝返回；冻结语义只约束派生投影
    const raw: NativeEntity[] = [];
    const page: Page = { id: 'p', name: 'P', w: 100, h: 100, bg: '#000', model: 'entities', entities: raw };
    const ents = resolveEntities(page);
    expect(ents).toBe(raw);
    expect(resolveEntities(page)).toBe(ents);
  });

  it('resolveElements 对 entities-native 结果同样冻结', () => {
    const rect = (id: string): NativeEntity => native(id, {
      components: {
        transform: { x: 0, y: 0, w: 10, h: 10, rotation: 0, scaleX: 1, scaleY: 1 },
        shape: { shape: 'rect', fill: '#111' },
      },
    });
    const page: Page = {
      id: 'p', name: 'P', w: 100, h: 100, bg: '#000', model: 'entities',
      entities: [rect('r1'), rect('r2')],
    };
    const els = resolveElements(page);
    expect(Object.isFrozen(els)).toBe(true);
    expect(() => (els as Element[]).reverse()).toThrow(TypeError);
    expect(() => (els as Element[]).push(el('rect', { fill: '#000', radius: 0 }))).toThrow(TypeError);
  });
});
