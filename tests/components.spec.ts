import { describe, it, expect } from 'vitest';
import { IdGen } from '../src/core/id';
import { createDemoDoc, createElement, appendElement } from '../src/core/doc';
import {
  createComponentFrom,
  updateComponent,
  syncInstanceToComponent,
  detachInstance,
  resetInstanceOverrides,
  deleteComponent,
  createComponentInstance,
} from '../src/core/doc';
import { resolveElement, resolvePage, instancesOfComponent, instanceOverrides } from '../src/core/resolve';
import { serialize, deserialize } from '../src/core/doc';
import type { GameUIDoc, Element, ComponentDef } from '../src/core/types';

function build(): { doc: GameUIDoc; pageId: string; elId: string } {
  const g = new IdGen(() => 0.7);
  let doc = createDemoDoc(g);
  const pageId = doc.pages[0]!.id;
  const el = createElement(g, 'rect', { x: 100, y: 100, w: 200, h: 80 }, { name: '卡背', fill: '#123456', radius: 12 });
  doc = appendElement(doc, pageId, el);
  return { doc, pageId, elId: el.id };
}

describe('components', () => {
  it('createComponentFrom：原元素转为首个实例，模板持有样式', () => {
    const { doc, pageId, elId } = build();
    const { doc: next, componentId } = createComponentFrom(doc, pageId, elId, new IdGen(() => 0.1), '卡背组件');
    expect(componentId).toMatch(/^cp_/);
    expect(next.components).toHaveLength(1);
    const def = next.components![0]!;
    expect(def.name).toBe('卡背组件');
    expect(def.template.type).toBe('rect');
    expect((def.template as unknown as { fill: string }).fill).toBe('#123456');
    // 原元素成为实例：只留几何 + componentId
    const inst = next.pages[0]!.elements.find((e) => e.id === elId)!;
    expect(inst.componentId).toBe(componentId);
    expect(inst.x).toBe(100);
  });

  it('resolveElement：实例样式取模板，覆盖优先，几何恒本地', () => {
    const { doc, pageId, elId } = build();
    const { doc: next, componentId } = createComponentFrom(doc, pageId, elId, new IdGen(() => 0.1));
    const comps = next.components!;
    // 改模板 → 实例解析结果跟随
    const styled = updateComponent(next, componentId, {
      template: { ...comps[0]!.template, fill: '#ff0000' } as Element,
    });
    const inst = styled.pages[0]!.elements.find((e) => e.id === elId)!;
    const r = resolveElement(inst, styled.components);
    expect((r as unknown as { fill: string }).fill).toBe('#ff0000');
    expect(r.x).toBe(100); // 几何不变
    expect(r.id).toBe(elId); // id 恒实例
    // 实例覆盖覆盖模板
    const overridden = { ...inst, fill: '#00ff00' } as Element;
    const r2 = resolveElement(overridden, styled.components);
    expect((r2 as unknown as { fill: string }).fill).toBe('#00ff00');
  });

  it('resolvePage：无组件页返回原引用，零开销', () => {
    const { doc } = build();
    const page = doc.pages[0]!;
    expect(resolvePage(page, undefined)).toBe(page);
    expect(resolvePage(page, [])).toBe(page);
  });

  it('createComponentInstance：几何缺省取模板尺寸', () => {
    const { doc, pageId, elId } = build();
    const { doc: next, componentId } = createComponentFrom(doc, pageId, elId, new IdGen(() => 0.1));
    const inst = createComponentInstance(new IdGen(() => 0.3), next, componentId, { x: 50, y: 60 });
    expect(inst).not.toBeNull();
    expect(inst!.x).toBe(50);
    expect(inst!.y).toBe(60);
    expect(inst!.w).toBe(200);
    expect(inst!.h).toBe(80);
    expect(inst!.componentId).toBe(componentId);
  });

  it('syncInstanceToComponent：覆盖沉回模板，其余实例跟随', () => {
    const { doc, pageId, elId } = build();
    const g = new IdGen(() => 0.5);
    const { doc: d1, componentId } = createComponentFrom(doc, pageId, elId, g);
    // 再放一个实例
    const inst2 = createComponentInstance(g, d1, componentId, { x: 300, y: 100 })!;
    const d2 = appendElement(d1, pageId, { ...inst2, fill: '#abcdef' } as Element);
    // 主实例改样式后同步回模板
    const d3 = syncInstanceToComponent(
      { ...d2, pages: d2.pages.map((p) => (p.id === pageId ? { ...p, elements: p.elements.map((e) => (e.id === elId ? ({ ...e, fill: '#111222' } as Element) : e)) } : p)) } as GameUIDoc,
      pageId,
      elId,
    );
    const tpl = d3.components!.find((c) => c.id === componentId)!.template as unknown as { fill: string };
    expect(tpl.fill).toBe('#111222');
    // inst2 有自己的覆盖 #abcdef，不受模板更新影响
    const r = resolveElement(d3.pages[0]!.elements.find((e) => e.id === inst2.id)!, d3.components);
    expect((r as unknown as { fill: string }).fill).toBe('#abcdef');
  });

  it('resetInstanceOverrides：回到纯模板外观', () => {
    const { doc, pageId, elId } = build();
    const g = new IdGen(() => 0.9);
    const { doc: d1, componentId } = createComponentFrom(doc, pageId, elId, g);
    const d2 = updateComponent(d1, componentId, {
      template: { ...d1.components![0]!.template, fill: '#999999' } as Element,
    });
    // 主实例叠加覆盖
    const withOver = { ...d2, pages: d2.pages.map((p) => (p.id === pageId ? { ...p, elements: p.elements.map((e) => (e.id === elId ? ({ ...e, fill: '#000000', radius: 99 } as Element) : e)) } : p)) } as GameUIDoc;
    const reset = resetInstanceOverrides(withOver, pageId, elId);
    const inst = reset.pages[0]!.elements.find((e) => e.id === elId)!;
    const r = resolveElement(inst, reset.components);
    expect((r as unknown as { fill: string }).fill).toBe('#999999');
    expect((r as unknown as { radius: number }).radius).toBe(12);
    // 放置字段仍在
    expect(r.x).toBe(100);
    expect(instanceOverrides(inst, reset.components)).toEqual({});
  });

  it('detachInstance：物化保留当前解析样式', () => {
    const { doc, pageId, elId } = build();
    const { doc: d1 } = createComponentFrom(doc, pageId, elId, new IdGen(() => 0.2));
    const detached = detachInstance(d1, pageId, elId);
    const el = detached.pages[0]!.elements.find((e) => e.id === elId)!;
    expect(el.componentId).toBeUndefined();
    expect((el as unknown as { fill: string }).fill).toBe('#123456'); // 模板样式已物化
  });

  it('deleteComponent：全部实例物化后移除定义', () => {
    const { doc, pageId, elId } = build();
    const g = new IdGen(() => 0.6);
    const { doc: d1, componentId } = createComponentFrom(doc, pageId, elId, g);
    const inst2 = createComponentInstance(g, d1, componentId, { x: 300, y: 100 })!;
    const d2 = appendElement(d1, pageId, inst2);
    expect(instancesOfComponent(d2, componentId)).toHaveLength(2);
    const d3 = deleteComponent(d2, componentId);
    expect(d3.components ?? []).toHaveLength(0);
    const els = d3.pages[0]!.elements.filter((e) => [elId, inst2.id].includes(e.id));
    expect(els).toHaveLength(2);
    for (const e of els) {
      expect(e.componentId).toBeUndefined();
      expect((e as unknown as { fill: string }).fill).toBe('#123456');
    }
  });

  it('serialize/deserialize 携带 components 往返', () => {
    const { doc, pageId, elId } = build();
    const { doc: d1 } = createComponentFrom(doc, pageId, elId, new IdGen(() => 0.8), '往返组件');
    const back = deserialize(serialize(d1));
    expect(back.components).toHaveLength(1);
    expect(back.components![0]!.name).toBe('往返组件');
    expect(back.pages[0]!.elements.find((e) => e.id === elId)!.componentId).toBe(back.components![0]!.id);
  });

  it('旧文档（无 components 字段）反序列化兼容', () => {
    const { doc } = build();
    const legacy = serialize({ ...doc, components: undefined });
    const back = deserialize(legacy);
    expect(back.components ?? []).toHaveLength(0);
  });

  it('instanceOverrides 只报与模板的差异', () => {
    const { doc, pageId, elId } = build();
    const { doc: d1 } = createComponentFrom(doc, pageId, elId, new IdGen(() => 0.4));
    const inst = d1.pages[0]!.elements.find((e) => e.id === elId)!;
    expect(instanceOverrides(inst, d1.components)).toEqual({});
    const overridden = { ...inst, fill: '#ff00ff' } as Element;
    expect(instanceOverrides(overridden, d1.components)).toEqual({ fill: '#ff00ff' });
  });
});
