import { describe, it, expect } from 'vitest';
import { IdGen } from '../src/core/id';
import { createDemoDoc, createElement, updateElement, deleteElement, createComponentFrom, hitTest, serialize, deserialize, findPage } from '../src/core/doc';
import type { ElementMeta, GameUIDoc } from '../src/core/types';
import { ELEMENT_META, ELEMENT_TYPES } from '../src/core/types';
import { resolveElements, isElementNative } from '../src/core/scene-graph';

function demo(): GameUIDoc {
  return createDemoDoc(new IdGen(() => 0.42));
}

describe('doc', () => {
  it('ELEMENT_META 泛型闸门：控件新增必填字段而漏配默认值必须编译失败', () => {
    // 正向：七种控件都满足 ElementMeta<T>['defaults'] 约束（编译通过即证明 defaults 完整）
    for (const t of ELEMENT_TYPES) {
      expect(ELEMENT_META[t].defaults).toBeTypeOf('object');
      expect(ELEMENT_META[t].defaultName.length).toBeGreaterThan(0);
    }
    // 反向：rect 的 defaults 缺必填 radius 会被类型拒绝
    // @ts-expect-error 缺少 radius 必须编译失败（schema 单一事实源护栏）
    const badRect: ElementMeta<'rect'> = { defaultName: 'x', icon: 'x', defaults: { fill: '#fff' } };
    void badRect;
  });

  it('createDemoDoc 结构完整且确定性', () => {
    const a = demo();
    const b = demo();
    expect(a.version).toBe(1);
    expect(a.pages).toHaveLength(2);
    expect(a.pages[0]?.name).toBe('Start');
    expect(a.pages[1]?.name).toBe('Shop');
    expect(serialize(a)).toBe(serialize(b)); // 注入种子 → 可复现
  });

  it('createElement 应用默认值与覆盖', () => {
    const g = new IdGen(() => 0);
    const el = createElement(g, 'button', { x: 10, y: 20, w: 100, h: 50 }, { label: '开始' });
    expect(el.type).toBe('button');
    if (el.type !== 'button') return;
    expect(el.name).toBe('按钮');
    expect(el.fill).toBe('#22c55e'); // 默认
    expect(el.label).toBe('开始'); // 覆盖
    expect(el.id).toMatch(/^el_1_/);
  });

  it('updateElement / deleteElement 不可变更新', () => {
    const doc = demo();
    const before = JSON.stringify(doc);
    const page = doc.pages[0]!;
    const el = resolveElements(page)[0]!;
    const updated = updateElement(doc, page.id, el.id, { name: '改名' });
    expect(resolveElements(updated.pages[0]!)[0]?.name).toBe('改名');
    expect(resolveElements(doc.pages[0]!)[0]?.name).toBe('背景'); // 原文档不变
    expect(JSON.stringify(doc)).toBe(before);
    const removed = deleteElement(updated, page.id, el.id);
    expect(resolveElements(removed.pages[0]!)).toHaveLength(resolveElements(page).length - 1);
  });

  it('hitTest 命中顶层元素且跳过隐藏/锁定', () => {
    const doc = demo();
    const page = doc.pages[0]!;
    // 主标题 @ (48,150,654x56)
    const hit = hitTest(page, 300, 178);
    expect(hit?.name).toBe('主标题');
    // 背景 locked=true，纯背景区域不应命中
    expect(hitTest(page, 10, 990)).toBeNull();
    // 隐藏后不再命中
    const titleId = resolveElements(page).find((e) => e.name === '主标题')!.id;
    const hidden = updateElement(doc, page.id, titleId, { visible: false });
    expect(hitTest(hidden.pages[0]!, 300, 178)?.name).not.toBe('主标题');
  });

  it('serialize/deserialize 往返无损', () => {
    const doc = demo();
    const round = deserialize(serialize(doc));
    // 1.3.0 评审决策 2：element-native 页面不派生实体到文档对象（resolveEntities 按需 memo 派生）
    expect(round.pages[0]!.entities).toBeUndefined();
    const round2 = deserialize(serialize(round));
    expect(round2).toEqual(round);
    // 序列化字节级稳定（评审必改①：存量文档保存后 git diff 不受影响）
    expect(serialize(round)).toBe(serialize(doc));
  });

  it('1.4.0 Page 判别联合：旧 element-native 文档字节级不变', () => {
    // fixture 用真实演示文档（中文名 / 嵌套锚点几何），再叠加组件、资产、动画，
    // 覆盖 normalizePage 的键序敏感路径，而不是合成的最小文档
    const base = demo();
    const firstEl = resolveElements(base.pages[0]!)[0]!;
    const doc = createComponentFrom(base, base.pages[0]!.id, firstEl.id, new IdGen(() => 0.5)).doc;
    const rich: GameUIDoc = {
      ...doc,
      assets: [{ id: 'as_1', name: '按钮底图', kind: 'image', src: 'assets/btn.png' }],
      animations: [{ id: 'an_1', name: '呼吸', frames: ['btn_idle_1', 'btn_idle_2'], fps: 8, loop: true }],
    };
    const legacy = serialize(rich);
    expect(legacy).not.toContain('"model"'); // 旧格式缺省不写 model
    expect(legacy).toContain('"components"');
    expect(legacy).toContain('"animations"');
    expect(legacy).toContain('按钮底图');
    expect(serialize(deserialize(legacy))).toBe(legacy);

    // 显式写了 model:'elements' 的文档：归一化保留该字段，往返仍字节一致
    const withModel: GameUIDoc = {
      ...rich,
      pages: rich.pages.map((p) => (isElementNative(p) ? { ...p, model: 'elements' as const } : p)),
    };
    const bytes = serialize(withModel);
    expect(bytes).toContain('"model": "elements"');
    expect(serialize(deserialize(bytes))).toBe(bytes);
  });

  it('deserialize 容忍缺失 / null elements 的畸形页：归一化为空数组而非崩溃', () => {
    const missing = JSON.stringify({
      version: 1,
      name: 'Broken',
      pages: [{ id: 'p1', name: 'P', w: 100, h: 100, bg: '#000' }],
      assets: [],
    });
    expect(resolveElements(deserialize(missing).pages[0]!)).toEqual([]);

    const nulled = JSON.stringify({
      version: 1,
      name: 'Broken',
      pages: [{ id: 'p1', name: 'P', w: 100, h: 100, bg: '#000', elements: null }],
      assets: [],
    });
    expect(resolveElements(deserialize(nulled).pages[0]!)).toEqual([]);
  });

  it('deserialize 拒绝无效输入', () => {
    expect(() => deserialize('{"pages": []}')).toThrow();
    expect(() => deserialize('not json')).toThrow();
    expect(() => deserialize('{"version": 99, "pages": [{"id":"1","name":"p","w":10,"h":10,"bg":"#000","elements":[]}]}')).toThrow(
      /Unsupported doc version/,
    );
  });

  it('findPage 查找', () => {
    const doc = demo();
    expect(findPage(doc, doc.pages[1]!.id)?.name).toBe('Shop');
    expect(findPage(doc, 'missing')).toBeUndefined();
  });
});
