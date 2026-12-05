import { describe, it, expect } from 'vitest';
import { IdGen } from '../src/core/id';
import { createDemoDoc, createElement } from '../src/core/doc';
import type { Page } from '../src/core/types';
import { registerBuiltins, runExporter, getExporters } from '../src/exporters/index';
import { resolveElements } from '../src/core/scene-graph';

function firstPage(): Page {
  const doc = createDemoDoc(new IdGen(() => 0.42));
  return doc.pages[0]!;
}

describe('exporters', () => {
  registerBuiltins();

  it('注册全部 6 个导出器', () => {
    expect(getExporters().map((e) => e.id)).toEqual(['ugui', 'cocos', 'godot', 'web', 'flutter', 'swiftui']);
  });

  it('未知导出器抛错', () => {
    expect(() => runExporter('nope', firstPage())).toThrow(/Unknown exporter/);
  });

  it('uGUI：类名/CanvasScaler/中心锚点/TMP 文本', () => {
    const r = runExporter('ugui', firstPage());
    expect(r.language).toBe('csharp');
    expect(r.filename).toBe('VberExport_Start.cs');
    expect(r.code).toContain('CanvasScaler');
    expect(r.code).toContain('referenceResolution = new Vector2(750f, 1334f)');
    expect(r.code).toContain('TextMeshProUGUI');
    expect(r.code).toContain('anchoredPosition');
    expect(r.code).toContain('设计游戏');
    expect(r.code).toContain('new Color32(11, 15, 13, 255)'); // #0b0f0d 背景
  });

  it('Cocos：组件导入与 Node 构造', () => {
    const r = runExporter('cocos', firstPage());
    expect(r.filename).toBe('GameUIExportStart.ts');
    expect(r.code).toContain("from 'cc'");
    expect(r.code).toContain('@ccclass');
    expect(r.code).toContain('setContentSize(654, 56)');
    expect(r.code).toContain('ScrollView');
    expect(r.code).toContain("Label.HorizontalAlign.CENTER");
  });

  it('Godot：tscn 场景头与节点偏移', () => {
    const r = runExporter('godot', firstPage());
    expect(r.filename).toBe('GameUI_Start.tscn');
    expect(r.code).toContain('[gd_scene load_steps=1 format=3]');
    expect(r.code).toContain('type="ColorRect"');
    expect(r.code).toContain(`offset_right = 750.0`);
    expect(r.code).toContain('horizontal_alignment = 1');
    // 节点数：每个元素一个 node 段 + 根节点
    const nodeCount = (r.code.match(/\[node name=/g) || []).length;
    expect(nodeCount).toBe(resolveElements(firstPage()).length + 1);
  });

  it('Web：单文件 HTML 含内联样式', () => {
    const r = runExporter('web', firstPage());
    expect(r.language).toBe('html');
    expect(r.code).toContain('<!DOCTYPE html>');
    expect(r.code).toContain('width:750px');
    expect(r.code).toContain('border-radius:18px'); // 「开始游戏」按钮圆角
    expect(r.code).toContain('开始游戏');
    // HTML 转义：文本节点不产生裸 div 内容注入风险（原样含中文文本即可）
    expect(r.code).toContain('设计游戏');
  });

  it('Flutter：Stack/Positioned 布局', () => {
    const r = runExporter('flutter', firstPage());
    expect(r.filename).toBe('gameuiexportstart.dart');
    expect(r.code).toContain('Stack(');
    expect(r.code).toContain('Positioned(left: 48, top: 1180');
    expect(r.code).toContain('Color(0xff22c55e)');
  });

  it('SwiftUI：ZStack 与 #Preview', () => {
    const r = runExporter('swiftui', firstPage());
    expect(r.filename).toBe('GameUIExportStart.swift');
    expect(r.code).toContain('ZStack');
    expect(r.code).toContain('#Preview');
    expect(r.code).toContain('.cornerRadius(18)'); // 「开始游戏」按钮圆角
  });

  it('所有导出器对空页面也能生成合法输出', () => {
    const empty: Page = { id: 'p', name: 'Empty', w: 100, h: 100, bg: '#000', elements: [] };
    for (const ex of getExporters()) {
      const r = ex.run(empty);
      expect(r.code.length).toBeGreaterThan(10);
      expect(r.filename.length).toBeGreaterThan(3);
    }
  });
});

describe('资产闭环导出（ctx 资产引用 + 九宫格）', () => {
  registerBuiltins();

  const IMG = 'data:image/png;base64,iVBORw0KGgo=';
  function imagePage(): Page {
    const gen = new IdGen(() => 0.3);
    const img = (props: Record<string, unknown>, geom: { x: number; y: number; w: number; h: number }) =>
      createElement(gen, 'image', geom, { name: 'bg', src: IMG, fit: 'fill', ...props });
    return {
      id: 'p',
      name: 'Assets',
      w: 300,
      h: 200,
      bg: '#000',
      elements: [
        img({ nineSlice: { left: 12, top: 8, right: 12, bottom: 8 } }, { x: 0, y: 0, w: 200, h: 100 }),
        img({}, { x: 0, y: 120, w: 60, h: 60 }),
      ],
    };
  }

  const ctx: { assetPathOf: (el: { type: string; src?: string }) => string | null; scales: number[] } = {
    assetPathOf: (el) => (el.type === 'image' && el.src === IMG ? 'assets/bg.png' : null),
    scales: [1, 2, 3],
  };

  it('Web：相对路径 + srcset 多倍率；九宫格走 border-image', () => {
    const r = runExporter('web', imagePage(), ctx);
    expect(r.code).toContain('src="assets/bg.png"');
    expect(r.code).toContain('srcset="assets/bg@2x.png 2x, assets/bg@3x.png 3x"');
    expect(r.code).toContain('border-image-slice:8 12 8 12 fill');
    expect(r.code).toContain('border-width:8px 12px 8px 12px');
    expect(r.code).not.toContain(IMG); // ctx 下不再内联 data URL
  });

  it('Web：无 ctx 保持 data URL 内联（单文件可独立打开）', () => {
    const r = runExporter('web', imagePage());
    expect(r.code).toContain(`src="${IMG}"`);
  });

  it('uGUI：sprite 引用注释与 Sliced 九宫格', () => {
    const r = runExporter('ugui', imagePage(), ctx);
    expect(r.code).toContain('Image.Type.Sliced');
    expect(r.code).toContain('borders: L12 T8 R12 B8');
    expect(r.code).toContain('TODO: 装入 assets/bg.png');
  });

  it('Cocos：spriteFrame 装载提示与 SLICED', () => {
    const r = runExporter('cocos', imagePage(), ctx);
    expect(r.code).toContain("load 'bg/spriteFrame'");
    expect(r.code).toContain('Sprite.Type.SLICED');
  });

  it('Godot：ext_resource 声明 + texture 引用 + NinePatchRect 切边', () => {
    const r = runExporter('godot', imagePage(), ctx);
    expect(r.code).toContain('[gd_scene load_steps=2 format=3]');
    expect(r.code).toContain('[ext_resource type="Texture2D" path="res://assets/bg.png" id="1"]');
    expect(r.code).toContain('texture = ExtResource("1")');
    expect(r.code).toContain('type="NinePatchRect"');
    expect(r.code).toContain('patch_margin_left = 12');
    expect(r.code).toContain('patch_margin_bottom = 8');
  });

  it('Godot：无 ctx 时 load_steps=1 且无 ext_resource', () => {
    const r = runExporter('godot', imagePage());
    expect(r.code).toContain('[gd_scene load_steps=1 format=3]');
    expect(r.code).not.toContain('ext_resource');
  });

  it('Flutter：Image.asset + fit 映射 + centerSlice', () => {
    const r = runExporter('flutter', imagePage(), ctx);
    expect(r.code).toContain("Image.asset('assets/bg.png', fit: BoxFit.fill");
    expect(r.code).toContain('centerSlice: const Rect.fromLTWH(12, 8, 176, 84)');
    expect(r.code).toContain("Image.asset('assets/bg.png', fit: BoxFit.fill)"); // 第二张无九宫格
  });

  it('SwiftUI：Image(slug).resizable 与 capInsets', () => {
    const r = runExporter('swiftui', imagePage(), ctx);
    expect(r.code).toContain('Image("bg")');
    expect(r.code).toContain('.resizable(capInsets: EdgeInsets(top: 8, leading: 12, bottom: 8, trailing: 12))');
    expect(r.code).toContain('.resizable()');
  });
});
