import { describe, it, expect } from 'vitest';
import type {
  ButtonElement,
  EllipseElement,
  Element,
  GameUIDoc,
  Page,
  RectElement,
  TextElement,
} from '../src/core/types';
import {
  canBack,
  createPreviewState,
  currentElements,
  goBack,
  handleClick,
  isVisible,
} from '../src/scene/runtime';
import { resolveStateStyle } from '../src/scene/states';

/* ── 测试工厂：最小可用的文档/页面/元素 ── */

function mkPage(id: string, elements: Element[]): Page {
  return { id, name: `页-${id}`, w: 750, h: 1334, bg: '#0b0f0d', elements };
}

function mkDoc(pages: Page[]): GameUIDoc {
  return { version: 1, name: 'scene-test', pages, assets: [] };
}

function mkButton(id: string, over: Partial<ButtonElement> = {}): ButtonElement {
  return {
    id,
    type: 'button',
    name: `按钮-${id}`,
    x: 0,
    y: 0,
    w: 120,
    h: 48,
    label: id,
    fill: '#22c55e',
    textColor: '#04140a',
    radius: 10,
    ...over,
  };
}

function mkRect(id: string, over: Partial<RectElement> = {}): RectElement {
  return {
    id,
    type: 'rect',
    name: `矩形-${id}`,
    x: 0,
    y: 0,
    w: 80,
    h: 60,
    fill: '#141a16',
    radius: 8,
    ...over,
  };
}

function mkEllipse(id: string, over: Partial<EllipseElement> = {}): EllipseElement {
  return { id, type: 'ellipse', name: `椭圆-${id}`, x: 0, y: 0, w: 40, h: 40, fill: '#22c55e', ...over };
}

function mkText(id: string, over: Partial<TextElement> = {}): TextElement {
  return {
    id,
    type: 'text',
    name: `文本-${id}`,
    x: 0,
    y: 0,
    w: 100,
    h: 30,
    text: id,
    fontSize: 16,
    color: '#e8ece8',
    ...over,
  };
}

describe('scene/runtime — 预览状态机', () => {
  it('createPreviewState：默认第一页；指定 startPageId；无效回落第一页', () => {
    const d = mkDoc([mkPage('p1', []), mkPage('p2', [])]);
    expect(createPreviewState(d)).toEqual({ pageId: 'p1', history: [], visibility: {} });
    expect(createPreviewState(d, 'p2').pageId).toBe('p2');
    expect(createPreviewState(d, 'px').pageId).toBe('p1');
  });

  it('currentElements：返回当前页元素', () => {
    const r = mkRect('r1');
    const b = mkButton('b1');
    const d = mkDoc([mkPage('p1', [r]), mkPage('p2', [b])]);
    expect(currentElements(createPreviewState(d), d)).toEqual([r]);
    expect(currentElements(createPreviewState(d, 'p2'), d)).toEqual([b]);
  });

  it('isVisible：覆盖表优先，缺省回落 visible !== false', () => {
    const vis = mkRect('a');
    const hid = mkRect('b', { visible: false });
    const d = mkDoc([mkPage('p1', [vis, hid])]);
    const s = createPreviewState(d);
    expect(isVisible(s, vis)).toBe(true);
    expect(isVisible(s, hid)).toBe(false);
    expect(isVisible({ ...s, visibility: { b: true } }, hid)).toBe(true);
  });

  it('点击无交互元素 / 不存在元素 / 空 click 数组 → 返回原引用', () => {
    const r = mkRect('r1');
    const b1 = mkButton('b1'); // 无 interactions
    const b2 = mkButton('b2', { interactions: { click: [] } });
    const d = mkDoc([mkPage('p1', [r, b1, b2])]);
    const s = createPreviewState(d);
    expect(handleClick(s, d, 'r1')).toBe(s);
    expect(handleClick(s, d, 'b1')).toBe(s);
    expect(handleClick(s, d, 'b2')).toBe(s);
    expect(handleClick(s, d, 'nope')).toBe(s);
  });

  it('navigate 正常跳转：切页、history 入栈、覆盖表重置，原 state 不变', () => {
    const b = mkButton('b1', { interactions: { click: [{ kind: 'navigate', pageId: 'p2' }] } });
    const d = mkDoc([mkPage('p1', [b]), mkPage('p2', [])]);
    const s0 = { ...createPreviewState(d), visibility: { x: true } };
    const s1 = handleClick(s0, d, 'b1');
    expect(s1.pageId).toBe('p2');
    expect(s1.history).toEqual(['p1']);
    expect(s1.visibility).toEqual({});
    // 原 state 引用未被修改
    expect(s0.pageId).toBe('p1');
    expect(s0.history).toEqual([]);
    expect(s0.visibility).toEqual({ x: true });
  });

  it('navigate 目标页不存在 → 忽略动作，返回原引用', () => {
    const b = mkButton('b1', { interactions: { click: [{ kind: 'navigate', pageId: 'px' }] } });
    const d = mkDoc([mkPage('p1', [b]), mkPage('p2', [])]);
    const s = createPreviewState(d);
    expect(handleClick(s, d, 'b1')).toBe(s);
  });

  it('show / hide / toggle 写入覆盖表', () => {
    const hidden = mkRect('h1', { visible: false });
    const normal = mkRect('n1');
    const show = mkButton('b1', { interactions: { click: [{ kind: 'show', targetId: 'h1' }] } });
    const hide = mkButton('b2', { interactions: { click: [{ kind: 'hide', targetId: 'n1' }] } });
    const tog = mkButton('b3', { interactions: { click: [{ kind: 'toggle', targetId: 'n1' }] } });
    const d = mkDoc([mkPage('p1', [hidden, normal, show, hide, tog])]);
    let s = createPreviewState(d);
    expect(isVisible(s, hidden)).toBe(false);
    s = handleClick(s, d, 'b1'); // show h1
    expect(isVisible(s, hidden)).toBe(true);
    expect(s.visibility).toEqual({ h1: true });
    s = handleClick(s, d, 'b2'); // hide n1
    expect(isVisible(s, normal)).toBe(false);
    expect(s.visibility).toEqual({ h1: true, n1: false });
    s = handleClick(s, d, 'b3'); // toggle n1 → true
    expect(isVisible(s, normal)).toBe(true);
    expect(s.visibility).toEqual({ h1: true, n1: true });
  });

  it('toggle 对基础隐藏且无覆盖记录的元素 → 显示', () => {
    const hidden = mkRect('h1', { visible: false });
    const tog = mkButton('b1', { interactions: { click: [{ kind: 'toggle', targetId: 'h1' }] } });
    const d = mkDoc([mkPage('p1', [hidden, tog])]);
    const s = handleClick(createPreviewState(d), d, 'b1');
    expect(isVisible(s, hidden)).toBe(true);
    expect(s.visibility).toEqual({ h1: true });
  });

  it('show/hide/toggle 目标不在当前页（在别的页 / 不存在）→ 忽略，返回原引用', () => {
    const other = mkRect('t9'); // 在 p2 上
    const b = mkButton('b1', {
      interactions: {
        click: [
          { kind: 'hide', targetId: 't9' },
          { kind: 'show', targetId: 'nope' },
          { kind: 'toggle', targetId: 'nope2' },
        ],
      },
    });
    const d = mkDoc([mkPage('p1', [b]), mkPage('p2', [other])]);
    const s = createPreviewState(d);
    expect(handleClick(s, d, 'b1')).toBe(s);
  });

  it('多动作顺序执行：navigate 后 toggle 以新当前页为准', () => {
    const u = mkRect('u1'); // 在 p2 上
    const b = mkButton('b1', {
      interactions: {
        click: [
          { kind: 'navigate', pageId: 'p2' },
          { kind: 'toggle', targetId: 'u1' },
        ],
      },
    });
    const d = mkDoc([mkPage('p1', [b]), mkPage('p2', [u])]);
    const s = handleClick(createPreviewState(d), d, 'b1');
    expect(s.pageId).toBe('p2');
    expect(s.history).toEqual(['p1']);
    expect(s.visibility).toEqual({ u1: false });
  });

  it('连续跳转 + goBack 回退链；空栈返回原引用', () => {
    const b1 = mkButton('b1', { interactions: { click: [{ kind: 'navigate', pageId: 'p2' }] } });
    const b2 = mkButton('b2', { interactions: { click: [{ kind: 'navigate', pageId: 'p3' }] } });
    const b3 = mkButton('b3', { interactions: { click: [{ kind: 'navigate', pageId: 'p1' }] } });
    const d = mkDoc([mkPage('p1', [b1]), mkPage('p2', [b2]), mkPage('p3', [b3])]);
    let s = createPreviewState(d);
    s = handleClick(s, d, 'b1');
    expect(s.pageId).toBe('p2');
    s = handleClick(s, d, 'b2');
    expect(s.pageId).toBe('p3');
    expect(s.history).toEqual(['p1', 'p2']);
    expect(canBack(s)).toBe(true);
    s = goBack(s);
    expect(s.pageId).toBe('p2');
    expect(s.history).toEqual(['p1']);
    s = goBack(s);
    expect(s.pageId).toBe('p1');
    expect(s.history).toEqual([]);
    expect(canBack(s)).toBe(false);
    expect(goBack(s)).toBe(s);
  });

  it('visibility 随 navigate 与 goBack 清空重置', () => {
    const t = mkRect('t1');
    const b = mkButton('b1', {
      interactions: {
        click: [
          { kind: 'hide', targetId: 't1' },
          { kind: 'navigate', pageId: 'p2' },
        ],
      },
    });
    const d = mkDoc([mkPage('p1', [t, b]), mkPage('p2', [])]);
    const s1 = handleClick(createPreviewState(d), d, 'b1');
    expect(s1.pageId).toBe('p2');
    expect(s1.visibility).toEqual({}); // navigate 重置了 hide 写入的覆盖
    const s2 = goBack(s1);
    expect(s2.pageId).toBe('p1');
    expect(s2.visibility).toEqual({}); // goBack 同样清空
  });

  it('disabled 按钮点击无效 → 返回原引用', () => {
    const b = mkButton('b1', {
      disabled: true,
      interactions: { click: [{ kind: 'navigate', pageId: 'p2' }] },
    });
    const d = mkDoc([mkPage('p1', [b]), mkPage('p2', [])]);
    const s = createPreviewState(d);
    expect(handleClick(s, d, 'b1')).toBe(s);
  });
});

describe('scene/states — 状态样式解析', () => {
  it('normal：各类型元素读取自身外观（跨类型安全）', () => {
    const r = mkRect('r1', { opacity: 0.8 });
    expect(resolveStateStyle(r, 'normal')).toEqual({ fill: '#141a16', radius: 8, opacity: 0.8 });
    const e = mkEllipse('e1');
    expect(resolveStateStyle(e, 'normal')).toEqual({ fill: '#22c55e' }); // 椭圆无 radius
    const t = mkText('t1', { opacity: 0.5 });
    expect(resolveStateStyle(t, 'normal')).toEqual({ opacity: 0.5 }); // 文本无 fill/radius/textColor
    const b = mkButton('b1');
    expect(resolveStateStyle(b, 'normal')).toEqual({ fill: '#22c55e', textColor: '#04140a', radius: 10 });
  });

  it('无 states 的元素任何状态请求均回落 normal 值', () => {
    const r = mkRect('r1');
    expect(resolveStateStyle(r, 'hover')).toEqual({ fill: '#141a16', radius: 8 });
    expect(resolveStateStyle(r, 'pressed')).toEqual({ fill: '#141a16', radius: 8 });
    expect(resolveStateStyle(r, 'disabled')).toEqual({ fill: '#141a16', radius: 8 });
  });

  it('hover 部分覆盖：fill 覆盖，textColor/radius 回落 normal', () => {
    const b = mkButton('b1', { states: { hover: { fill: '#ffffff' } } });
    expect(resolveStateStyle(b, 'hover')).toEqual({ fill: '#ffffff', textColor: '#04140a', radius: 10 });
  });

  it('pressed 部分覆盖：radius/opacity 覆盖，fill/textColor 回落', () => {
    const b = mkButton('b1', { states: { pressed: { radius: 2, opacity: 0.6 } } });
    expect(resolveStateStyle(b, 'pressed')).toEqual({
      fill: '#22c55e',
      textColor: '#04140a',
      radius: 2,
      opacity: 0.6,
    });
  });

  it('disabled 解析：覆盖 fill，其余回落 normal', () => {
    const b = mkButton('b1', { states: { disabled: { fill: '#555555' } } });
    expect(resolveStateStyle(b, 'disabled')).toEqual({ fill: '#555555', textColor: '#04140a', radius: 10 });
  });

  it('button disabled：任何请求强制按 disabled 外观解析', () => {
    const b = mkButton('b1', {
      disabled: true,
      states: { hover: { fill: '#ffffff' }, disabled: { opacity: 0.4 } },
    });
    const expected = { fill: '#22c55e', textColor: '#04140a', radius: 10, opacity: 0.4 };
    expect(resolveStateStyle(b, 'hover')).toEqual(expected); // hover 覆盖被无视
    expect(resolveStateStyle(b, 'normal')).toEqual(expected);
    expect(resolveStateStyle(b, 'pressed')).toEqual(expected);
  });

  it('disabled 按钮无 states.disabled 时回落 normal 值', () => {
    const b = mkButton('b1', { disabled: true });
    expect(resolveStateStyle(b, 'hover')).toEqual({ fill: '#22c55e', textColor: '#04140a', radius: 10 });
    expect(resolveStateStyle(b, 'disabled')).toEqual({ fill: '#22c55e', textColor: '#04140a', radius: 10 });
  });
});
