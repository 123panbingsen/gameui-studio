/**
 * 锚点/约束系统测试
 * 1) geometry：anchoredBox / anchorExtents 全预设语义
 * 2) 导出器：有锚点输出锚定配置；无锚点输出保持旧行为
 */
import { describe, it, expect } from 'vitest';
import { anchoredBox, anchorExtents, PRESET_AXES } from '../src/core/geometry';
import type { Page, Element } from '../src/core/types';
import { registerBuiltins, runExporter } from '../src/exporters/index';
import { createElement } from '../src/core/doc';
import { IdGen } from '../src/core/id';

const DESIGN = { w: 750, h: 1334 };
const RUNTIME = { w: 1000, h: 1600 }; // 运行时更宽更高

function el(anchor?: Element['anchor']): Element {
  return {
    id: 'e1',
    type: 'rect',
    name: '锚点矩形',
    x: 50,
    y: 100,
    w: 200,
    h: 80,
    fill: '#123456',
    radius: 8,
    ...(anchor ? { anchor } : {}),
  } as Element;
}

describe('geometry: anchorExtents', () => {
  it('计算元素到四边的距离', () => {
    expect(anchorExtents(el(), DESIGN)).toEqual({ left: 50, top: 100, right: 500, bottom: 1154 });
  });
});

describe('geometry: anchoredBox', () => {
  it('无锚点 / top-left：原样返回', () => {
    const b = anchoredBox(el(), DESIGN, RUNTIME);
    expect(b).toEqual({ x: 50, y: 100, w: 200, h: 80 });
    const b2 = anchoredBox(el({ preset: 'top-left' }), DESIGN, RUNTIME);
    expect(b2).toEqual({ x: 50, y: 100, w: 200, h: 80 });
  });

  it('start 轴：保持起点偏移', () => {
    expect(anchoredBox(el({ preset: 'top-left' }), DESIGN, RUNTIME).x).toBe(50);
    const bottomLeft = anchoredBox(el({ preset: 'bottom-left' }), DESIGN, RUNTIME);
    expect(bottomLeft.x).toBe(50); // 左钉住
    expect(bottomLeft.y).toBe(RUNTIME.h - 1154 - 80); // 距底 1154
  });

  it('end 轴：保持终点偏移（贴边距离不变）', () => {
    const b = anchoredBox(el({ preset: 'bottom-right' }), DESIGN, RUNTIME);
    expect(b.x).toBe(RUNTIME.w - 500 - 200);
    expect(b.y).toBe(RUNTIME.h - 1154 - 80);
    expect(b.w).toBe(200);
    expect(b.h).toBe(80);
  });

  it('center 轴：保持中心偏移', () => {
    const b = anchoredBox(el({ preset: 'center' }), DESIGN, RUNTIME);
    const cx = 50 + 100 - 375; // -225
    const cy = 100 + 40 - 667; // -527
    expect(b.x).toBe(RUNTIME.w / 2 + cx - 100);
    expect(b.y).toBe(RUNTIME.h / 2 + cy - 40);
  });

  it('stretch 轴：按边距拉伸，缺省边距 = 设计稿四边距离', () => {
    const b = anchoredBox(el({ preset: 'stretch-all' }), DESIGN, RUNTIME);
    expect(b.x).toBe(50);
    expect(b.y).toBe(100);
    expect(b.w).toBe(RUNTIME.w - 50 - 500);
    expect(b.h).toBe(RUNTIME.h - 100 - 1154);
  });

  it('stretch 自定义边距', () => {
    const b = anchoredBox(
      el({ preset: 'stretch-all', margin: { left: 10, top: 20, right: 30, bottom: 40 } }),
      DESIGN,
      RUNTIME,
    );
    expect(b).toEqual({ x: 10, y: 20, w: RUNTIME.w - 40, h: RUNTIME.h - 60 });
  });

  it('单轴拉伸：另一轴保持原位', () => {
    const b = anchoredBox(el({ preset: 'stretch-top' }), DESIGN, RUNTIME);
    expect(b.x).toBe(50);
    expect(b.w).toBe(RUNTIME.w - 50 - 500);
    expect(b.y).toBe(100);
    expect(b.h).toBe(80);
  });

  it('设计稿尺寸 == 运行时尺寸：全部预设与原位置重合', () => {
    for (const preset of Object.keys(PRESET_AXES)) {
      const b = anchoredBox(el({ preset: preset as Element['anchor'] extends undefined ? never : keyof typeof PRESET_AXES }), DESIGN, DESIGN);
      // stretch 轴在等尺寸下重合；start/end/center 也重合
      expect(b.x, `preset=${preset} x`).toBe(50);
      expect(b.y, `preset=${preset} y`).toBe(100);
      expect(b.w, `preset=${preset} w`).toBe(200);
      expect(b.h, `preset=${preset} h`).toBe(80);
    }
  });
});

/* ── 导出器锚点输出 ── */

registerBuiltins();

function anchoredPage(): Page {
  const ids = new IdGen(() => 0.7);
  const a = createElement(ids, 'rect', { x: 50, y: 100, w: 200, h: 80 }, {
    name: '钉右下',
    anchor: { preset: 'bottom-right' },
  }) as Element;
  const b = createElement(ids, 'button', { x: 0, y: 0, w: 750, h: 120 }, {
    name: '顶栏',
    label: 'OK',
    anchor: { preset: 'stretch-top', margin: { left: 0, top: 0, right: 0, bottom: 1214 } },
  }) as Element;
  const c = createElement(ids, 'text', { x: 10, y: 10, w: 100, h: 30 }, { name: '自由文本', text: 'hi' }) as Element;
  return { id: 'p1', name: 'Anchored', w: 750, h: 1334, bg: '#000000', elements: [a, b, c] };
}

describe('exporters: 锚点输出', () => {
  it('uGUI：anchorMin/anchorMax + offsetMin/offsetMax', () => {
    const r = runExporter('ugui', anchoredPage());
    // 钉右下：锚点 (1,0)，右偏移 500、底偏移 1154
    expect(r.code).toContain('anchorMin = new Vector2(1f, 0f)');
    expect(r.code).toContain('anchorMax = new Vector2(1f, 0f)');
    expect(r.code).toContain('offsetMax = new Vector2(-500f, 1234f)'); // x=-ext.right, y=ext.bottom+h
    // 顶部拉伸：水平 0..1，顶锚 y=1
    expect(r.code).toContain('anchorMin = new Vector2(0f, 1f)');
    expect(r.code).toContain('anchorMax = new Vector2(1f, 1f)');
    // 自由元素仍走 anchoredPosition
    expect(r.code).toContain('anchoredPosition');
  });

  it('Cocos：Widget 对齐配置', () => {
    const r = runExporter('cocos', anchoredPage());
    expect(r.code).toContain('addComponent(Widget)');
    expect(r.code).toContain('isAlignRight = true; wg0.right = 500');
    expect(r.code).toContain('isAlignBottom = true; wg0.bottom = 1154');
    expect(r.code).toContain('isAlignTop = true; wg1.top = 0');
    expect(r.code).toContain("import { _decorator, Component, Node, UITransform, Sprite, Label, Button, ScrollView, Layout, Color, Vec3, Widget } from 'cc'");
  });

  it('Godot：anchor_* + offset_*', () => {
    const r = runExporter('godot', anchoredPage());
    expect(r.code).toContain('anchor_left = 1.0');
    expect(r.code).toContain('anchor_right = 1.0');
    expect(r.code).toContain('anchor_top = 1.0');
    expect(r.code).toContain('anchor_bottom = 1.0');
    expect(r.code).toContain('offset_left = -700.0'); // -(500+200)
    expect(r.code).toContain('offset_right = -500.0');
    // 拉伸顶栏
    expect(r.code).toContain('anchor_right = 1.0');
    expect(r.code).toContain('offset_top = 0.0');
  });

  it('Web：按边/拉伸定位', () => {
    const r = runExporter('web', anchoredPage());
    expect(r.code).toContain('right:500px');
    expect(r.code).toContain('bottom:1154px');
    // 顶部拉伸栏：双边定位 + 固定高度，无固定宽度
    expect(r.code).toContain('position:absolute;left:0px;right:0px;top:0px;height:120px;');
    // 自由元素保持绝对定位
    expect(r.code).toContain('left:10px;top:10px;width:100px;height:30px');
  });

  it('Flutter：LayoutBuilder + 定位表达式', () => {
    const r = runExporter('flutter', anchoredPage());
    expect(r.code).toContain('LayoutBuilder');
    expect(r.code).toContain('right: 500');
    expect(r.code).toContain('bottom: 1154');
    expect(r.code).toContain('left: 0, right: 0');
  });

  it('SwiftUI：GeometryReader + geo 表达式', () => {
    const r = runExporter('swiftui', anchoredPage());
    expect(r.code).toContain('GeometryReader { geo in');
    // 钉右下：中心点按 geo 计算
    expect(r.code).toContain('geo.size.width - 500 - 100');
    expect(r.code).toContain('geo.size.height - 1154 - 40');
    // 顶部拉伸栏：宽度按 geo 拉伸，高度固定
    expect(r.code).toContain('.frame(width: geo.size.width - 0 - 0, height: 120)');
  });
});

describe('exporters: 无锚点输出不变', () => {
  const plain: Page = {
    id: 'p2',
    name: 'Plain',
    w: 750,
    h: 1334,
    bg: '#0d0f0e',
    elements: [
      {
        id: 'r1',
        type: 'rect',
        name: '自由矩形',
        x: 30,
        y: 40,
        w: 100,
        h: 50,
        fill: '#22c55e',
        radius: 4,
      },
    ],
  };

  it('uGUI 自由元素：anchoredPosition + sizeDelta', () => {
    const r = runExporter('ugui', plain);
    expect(r.code).toContain('anchoredPosition = new Vector2');
    expect(r.code).toContain('sizeDelta = new Vector2(100f, 50f)');
    expect(r.code).not.toContain('anchorMin =');
  });

  it('Cocos 自由元素：无 Widget', () => {
    const r = runExporter('cocos', plain);
    expect(r.code).not.toContain('addComponent(Widget)');
  });

  it('Godot 自由元素：纯 offset_*', () => {
    const r = runExporter('godot', plain);
    expect(r.code).toContain('offset_left = 30.0');
    expect(r.code).not.toContain('anchor_left =');
  });

  it('Web 自由元素：left/top 定位', () => {
    const r = runExporter('web', plain);
    expect(r.code).toContain('left:30px;top:40px;width:100px;height:50px');
  });

  it('Flutter 无锚点：不引入 LayoutBuilder', () => {
    const r = runExporter('flutter', plain);
    expect(r.code).not.toContain('LayoutBuilder');
    expect(r.code).toContain('Positioned(left: 30, top: 40, width: 100, height: 50,');
  });

  it('SwiftUI 无锚点：保持 ZStack 模板', () => {
    const r = runExporter('swiftui', plain);
    expect(r.code).not.toContain('GeometryReader');
    expect(r.code).toContain('.position(x: 80, y: 65)');
  });
});
