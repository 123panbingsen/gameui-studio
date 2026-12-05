/**
 * 画布 ↔ IR 双向适配测试
 * 固定 IdGen 种子（() => 0.5）保证每次运行结果一致。
 */
import { describe, it, expect } from 'vitest';
import { IdGen } from '../src/core/id';
import { createDemoDoc, createElement } from '../src/core/doc';
import type { Element, ElementType, Page } from '../src/core/types';
import type { IrDoc, IrLayer, TaskType, UiType } from '../src/ir/types';
import { NAME_RE, ROOT_ID } from '../src/ir/types';
import {
  defaultAssetRef,
  defaultCodeHint,
  defaultLayout,
  defaultStyle,
  pageToIr,
  slugifyAssetName,
} from '../src/ir/from-canvas';
import { DEFAULT_CANVAS_H, DEFAULT_CANVAS_W, irToPage } from '../src/ir/to-canvas';
import { validateIr } from '../src/ir/validate';
import { resolveElements } from '../src/core/scene-graph';

interface Geom {
  x: number;
  y: number;
  w: number;
  h: number;
}

const makeGen = (): IdGen => new IdGen(() => 0.5);

function makePage(gen: IdGen, elements: Element[], w = 750, h = 1334): Page {
  return { id: gen.next('pg'), name: 'TestPage', w, h, bg: '#0b0f0d', elements };
}

function el(gen: IdGen, type: ElementType, geom: Geom, over: Record<string, unknown> = {}): Element {
  return createElement(gen, type, geom, over);
}

/** IrLayer 全字段构造器 */
function irLayer(patch: Partial<IrLayer> = {}): IrLayer {
  const base: IrLayer = {
    id: 'layer_1',
    parent_id: ROOT_ID,
    asset_name: 'layer_1',
    name_en: 'layer_1',
    name_cn: null,
    type: 'container',
    role: 'unknown',
    bbox: [0, 0, 0.5, 0.5],
    z_index: 1,
    state: 'static',
    text: null,
    localization_key: null,
    style: defaultStyle(),
    layout: defaultLayout(),
    asset: defaultAssetRef(),
    code_hint: defaultCodeHint(),
    part_type: 'unknown',
    slot: 'unknown',
    side: 'none',
    skeleton_hint: null,
    swap_slot: null,
    expression_slot: null,
    occlusion: null,
    uncertain: false,
    confidence: 0,
    notes: null,
  };
  return { ...base, ...patch };
}

interface DocOpts {
  w?: number;
  h?: number;
  task?: TaskType;
  canvas?: { w: number; h: number } | null;
}

function irDoc(layers: IrLayer[], opts: DocOpts = {}): IrDoc {
  return {
    task_type: opts.task ?? 'ui',
    meta: {
      source: null,
      style: null,
      proportion: null,
      palette: [],
      canvas: opts.canvas === undefined ? { w: opts.w ?? 750, h: opts.h ?? 1334 } : opts.canvas,
      facing: null,
      pose: null,
      engine_hint: {},
    },
    layers,
    actions: [],
    warnings: [],
    errors: [],
  };
}

describe('from-canvas', () => {
  it('bbox 由像素按页面尺寸归一化，保留 4 位小数', () => {
    const gen = makeGen();
    const page = makePage(gen, [el(gen, 'rect', { x: 375, y: 667, w: 100, h: 100 }, { name: 'center box' })]);
    const ir = pageToIr(page, gen);
    const layer = ir.layers[1]!;
    expect(layer.bbox[0]).toBeCloseTo(0.5, 6);
    expect(layer.bbox[1]).toBeCloseTo(0.5, 6);
    expect(layer.bbox[2]).toBeCloseTo(0.1333, 6);
    expect(layer.bbox[3]).toBeCloseTo(0.075, 6);
  });

  it('越界坐标被 clamp，尺寸按剩余空间封顶', () => {
    const gen = makeGen();
    const page = makePage(gen, [el(gen, 'rect', { x: -50, y: 1200, w: 2000, h: 400 })]);
    const layer = pageToIr(page, gen).layers[1]!;
    expect(layer.bbox[0]).toBe(0);
    expect(layer.bbox[2]).toBe(1);
    expect(layer.bbox[1]).toBeCloseTo(0.8996, 6);
    // h 被 y 之后的剩余空间封顶，保证 y + h ≤ 1
    expect(layer.bbox[3]).toBeCloseTo(0.1004, 6);
    expect(layer.bbox[1] + layer.bbox[3]).toBeLessThanOrEqual(1 + 1e-4);
    expect(layer.bbox[0] + layer.bbox[2]).toBeLessThanOrEqual(1 + 1e-4);
    for (const value of layer.bbox) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
  });

  it('零尺寸元素仍然得到大于 0 的 bbox', () => {
    const gen = makeGen();
    const page = makePage(gen, [el(gen, 'rect', { x: 750, y: 1334, w: 0, h: 0 }, { name: 'dot' })]);
    const layer = pageToIr(page, gen).layers[1]!;
    expect(layer.bbox[0]).toBeCloseTo(0.9999, 6);
    expect(layer.bbox[2]).toBeGreaterThan(0);
    expect(layer.bbox[3]).toBeGreaterThan(0);
  });

  it('asset_name 对中文/空白/大写/数字开头都能产出合法值', () => {
    expect(slugifyAssetName('Main Title')).toBe('main_title');
    expect(slugifyAssetName('1_up_panel')).toBe('el_1_up_panel');
    expect(slugifyAssetName('___abc___def___')).toBe('abc_def');
    expect(slugifyAssetName('背景')).toBe('unknown');
    expect(slugifyAssetName('')).toBe('unknown');
    expect(slugifyAssetName('   ')).toBe('unknown');
    for (const raw of ['Main Title', '1_up_panel', '背景', '玩家血条 HP', 'HP__Bar', '9', '']) {
      expect(NAME_RE.test(slugifyAssetName(raw))).toBe(true);
    }
  });

  it('layer.asset_name 与页面元素一致地走同一套清洗', () => {
    const gen = makeGen();
    const page = makePage(gen, [
      el(gen, 'rect', { x: 0, y: 0, w: 10, h: 10 }, { name: 'Start Button' }),
      el(gen, 'text', { x: 0, y: 0, w: 10, h: 10 }, { name: '标题' }),
    ]);
    const ir = pageToIr(page, gen);
    expect(ir.layers[1]!.asset_name).toBe('start_button');
    // 中文名无法 slug 化 → 退化为「类型+序号」的可读名，而不是 unknown
    const fallback = ir.layers[2]!.asset_name;
    expect(fallback).not.toBe('unknown');
    expect(fallback.startsWith('text_')).toBe(true);
  });

  it('root 层存在、结构固定且 bbox=[0,0,1,1]', () => {
    const gen = makeGen();
    const root = pageToIr(makePage(gen, []), gen).layers[0]!;
    expect(root.id).toBe(ROOT_ID);
    expect(root.parent_id).toBeNull();
    expect(root.bbox).toEqual([0, 0, 1, 1]);
    expect(root.z_index).toBe(0);
    expect(root.type).toBe('page');
    expect(root.role).toBe('root');
    // 画布根不是角色骨骼：character_root 不适用 → group
    expect(root.part_type).toBe('group');
    expect(root.uncertain).toBe(false);
  });

  it('所有 layer 字段齐全，没有 undefined', () => {
    const gen = makeGen();
    const page = makePage(gen, [
      el(gen, 'rect', { x: 1, y: 2, w: 3, h: 4 }, { name: 'A' }),
      el(gen, 'text', { x: 5, y: 6, w: 7, h: 8 }, { name: 'B', text: 'B' }),
      el(gen, 'button', { x: 9, y: 10, w: 11, h: 12 }, { name: 'C', label: 'C' }),
    ]);
    const ir = pageToIr(page, gen);
    const required: ReadonlyArray<keyof IrLayer> = [
      'id', 'parent_id', 'asset_name', 'name_en', 'name_cn', 'type', 'role', 'bbox',
      'z_index', 'state', 'text', 'localization_key', 'style', 'layout', 'asset',
      'code_hint', 'part_type', 'slot', 'side', 'skeleton_hint', 'swap_slot',
      'expression_slot', 'occlusion', 'uncertain', 'confidence', 'notes',
    ];
    for (const layer of ir.layers) {
      for (const key of required) {
        expect(Object.prototype.hasOwnProperty.call(layer, key), `缺少字段 ${String(key)}`).toBe(true);
        expect(layer[key], `字段 ${String(key)} 为 undefined`).not.toBeUndefined();
      }
      for (const key of Object.keys(layer)) {
        expect(layer[key as keyof IrLayer], `字段 ${key} 为 undefined`).not.toBeUndefined();
      }
      for (const value of Object.values(layer.style)) expect(value).not.toBeUndefined();
      for (const value of Object.values(layer.layout)) expect(value).not.toBeUndefined();
      for (const value of Object.values(layer.asset)) expect(value).not.toBeUndefined();
      for (const value of Object.values(layer.code_hint)) expect(value).not.toBeUndefined();
    }
  });

  it('ElementType 按表映射到 IR type 与 role', () => {
    const gen = makeGen();
    const cases: ReadonlyArray<[ElementType, UiType, string]> = [
      ['rect', 'container', 'unknown'],
      ['ellipse', 'decoration', 'unknown'],
      ['text', 'text', 'text'],
      ['image', 'image', 'unknown'],
      ['button', 'button', 'button'],
      ['list', 'list', 'unknown'],
      ['hotspot', 'container', 'unknown'],
    ];
    const page = makePage(
      gen,
      cases.map(([type], i) => el(gen, type, { x: i, y: 0, w: 10, h: 10 }, { name: `e${i}` })),
    );
    const ir = pageToIr(page, gen);
    cases.forEach(([, irType, role], i) => {
      expect(ir.layers[i + 1]!.type).toBe(irType);
      expect(ir.layers[i + 1]!.role).toBe(role);
      expect(ir.layers[i + 1]!.state).toBe('static');
    });
  });

  it('text 内容落到 layer.text，z_index 递增且 parent 均为 root', () => {
    const gen = makeGen();
    const page = makePage(gen, [
      el(gen, 'text', { x: 0, y: 0, w: 100, h: 20 }, { name: 'title', text: '开始游戏' }),
      el(gen, 'rect', { x: 0, y: 30, w: 100, h: 20 }, { name: 'panel' }),
    ]);
    const ir = pageToIr(page, gen);
    expect(ir.layers[1]!.text).toBe('开始游戏');
    expect(ir.layers[2]!.text).toBeNull();
    expect(ir.layers[1]!.z_index).toBe(1);
    expect(ir.layers[2]!.z_index).toBe(2);
    expect(ir.layers[1]!.parent_id).toBe(ROOT_ID);
    expect(ir.layers[2]!.parent_id).toBe(ROOT_ID);
  });

  it('fill / radius / opacity / typography 从元素提取进 style', () => {
    const gen = makeGen();
    const page = makePage(gen, [
      el(gen, 'rect', { x: 0, y: 0, w: 100, h: 40 }, { name: 'card', fill: '#141a16', radius: 12, opacity: 0.5 }),
      el(gen, 'text', { x: 0, y: 0, w: 60, h: 20 }, { name: 'label', text: 'hi', fontSize: 18, color: '#eef4f0', bold: true }),
    ]);
    const ir = pageToIr(page, gen);
    expect(ir.layers[1]!.style.fill).toBe('#141a16');
    expect(ir.layers[1]!.style.radius).toBe(12);
    expect(ir.layers[1]!.style.opacity).toBe(0.5);
    expect(ir.layers[2]!.style.fill).toBeNull();
    expect(ir.layers[2]!.style.typography?.fontSize).toBe(18);
    expect(ir.layers[2]!.style.typography?.fontWeight).toBe(700);
    expect(ir.layers[2]!.style.typography?.color).toBe('#eef4f0');
  });

  it('文档级字段固定：task_type=ui、canvas 随页面、集合为空', () => {
    const gen = makeGen();
    const ir = pageToIr(makePage(gen, [], 750, 1334), gen);
    expect(ir.task_type).toBe('ui');
    expect(ir.meta.canvas).toEqual({ w: 750, h: 1334 });
    expect(ir.meta.palette).toEqual([]);
    expect(ir.meta.engine_hint).toEqual({});
    expect(ir.actions).toEqual([]);
    expect(ir.warnings).toEqual([]);
    expect(ir.errors).toEqual([]);
  });

  it('相同种子两次转换结果一致', () => {
    const build = (): string => {
      const gen = makeGen();
      const page = makePage(gen, [
        el(gen, 'rect', { x: 12, y: 34, w: 56, h: 78 }, { name: 'A' }),
        el(gen, 'button', { x: 1, y: 2, w: 3, h: 4 }, { name: 'B' }),
      ]);
      return JSON.stringify(pageToIr(page, gen));
    };
    expect(build()).toBe(build());
  });

  it('输出能通过 IR 结构自检', () => {
    const gen = makeGen();
    const page = makePage(gen, [
      el(gen, 'rect', { x: -50, y: 1200, w: 2000, h: 400 }, { name: 'overflow' }),
      el(gen, 'rect', { x: 750, y: 1334, w: 0, h: 0 }, { name: 'zero' }),
      el(gen, 'ellipse', { x: 10, y: 20, w: 30, h: 40 }, { name: 'Oval 01' }),
      el(gen, 'text', { x: 40, y: 60, w: 200, h: 24 }, { name: '标题', text: '开始' }),
      el(gen, 'button', { x: 40, y: 100, w: 200, h: 60 }, { name: 'Play', label: '开始游戏' }),
      el(gen, 'hotspot', { x: 40, y: 200, w: 200, h: 60 }, { name: '热区' }),
    ]);
    const result = validateIr(pageToIr(page, gen));
    expect(result.issues).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it('空页面输出同样通过 IR 结构自检', () => {
    const gen = makeGen();
    const result = validateIr(pageToIr(makePage(gen, []), gen));
    expect(result.ok).toBe(true);
    expect(result.issues).toEqual([]);
  });

  it('demo 文档每一页都能转换并通过自检、且往返元素数一致', () => {
    const doc = createDemoDoc(makeGen());
    const gen = makeGen();
    expect(doc.pages.length).toBeGreaterThan(0);
    for (const page of doc.pages) {
      const ir = pageToIr(page, gen);
      expect(validateIr(ir).issues).toEqual([]);
      expect(irToPage(ir, gen).elements).toHaveLength(resolveElements(page).length);
    }
  });
});

describe('to-canvas', () => {
  it('bbox 反归一化回像素', () => {
    const page = irToPage(irDoc([irLayer({ bbox: [0.5, 0.5, 0.1333, 0.075] })]), makeGen());
    const element = page.elements[0]!;
    expect(element.x).toBe(375);
    expect(element.y).toBe(667);
    expect(element.w).toBe(100);
    expect(element.h).toBe(100);
  });

  it('反归一化结果四舍五入到整像素', () => {
    const page = irToPage(irDoc([irLayer({ bbox: [0.3333, 0.1234, 0.1111, 0.0777] })]), makeGen());
    const element = page.elements[0]!;
    expect(Number.isInteger(element.x)).toBe(true);
    expect(element.x).toBe(250);
    expect(element.y).toBe(165);
    expect(element.w).toBe(83);
    expect(element.h).toBe(104);
  });

  it('IR type 反向映射，未知类型回退 rect', () => {
    const cases: ReadonlyArray<[UiType, ElementType]> = [
      ['text', 'text'],
      ['image', 'image'],
      ['button', 'button'],
      ['list', 'list'],
      ['container', 'rect'],
      ['divider', 'rect'],
      ['background', 'rect'],
      ['badge', 'rect'],
      ['label', 'rect'],
      ['tag', 'rect'],
      ['decoration', 'ellipse'],
      ['animation_frame', 'ellipse'],
      ['progress_bar', 'rect'],
      ['bar', 'rect'],
      ['slider', 'rect'],
      ['unknown', 'rect'],
    ];
    const layers = cases.map(([type], i) => irLayer({ id: `l${i}`, type }));
    const page = irToPage(irDoc(layers), makeGen());
    expect(page.elements).toHaveLength(cases.length);
    cases.forEach(([, elementType], i) => {
      expect(page.elements[i]!.type).toBe(elementType);
    });
  });

  it('text 层保留文本，名称优先 name_cn，缺失回落 name_en', () => {
    const page = irToPage(
      irDoc([
        irLayer({ id: 'l1', type: 'text', name_cn: '标题文案', name_en: 'title', text: '开始游戏' }),
        irLayer({ id: 'l2', type: 'text', name_cn: null, name_en: 'subtitle', text: '副标题' }),
      ]),
      makeGen(),
    );
    const first = page.elements[0]!;
    const second = page.elements[1]!;
    expect(first.name).toBe('标题文案');
    expect(second.name).toBe('subtitle');
    if (first.type !== 'text' || second.type !== 'text') throw new Error('应为 text 元素');
    expect(first.text).toBe('开始游戏');
    expect(second.text).toBe('副标题');
  });

  it('空 layers 也返回合法 Page', () => {
    const page = irToPage(irDoc([irLayer({ id: ROOT_ID, parent_id: null, type: 'page' })]), makeGen(), 'Empty');
    expect(page.id).toMatch(/^pg_/);
    expect(page.name).toBe('Empty');
    expect(page.elements).toEqual([]);
    expect(page.w).toBe(DEFAULT_CANVAS_W);
    expect(page.h).toBe(DEFAULT_CANVAS_H);
    expect(page.bg.length).toBeGreaterThan(0);
  });

  it('root 层不生成元素', () => {
    const page = irToPage(
      irDoc([irLayer({ id: ROOT_ID, parent_id: null, type: 'page', bbox: [0, 0, 1, 1] }), irLayer({ id: 'l1' })]),
      makeGen(),
    );
    expect(page.elements).toHaveLength(1);
    expect(page.elements[0]!.type).not.toBe('page' as ElementType);
  });

  it('使用 meta.canvas 作为画布尺寸', () => {
    const page = irToPage(irDoc([irLayer({ bbox: [0.5, 0.25, 0.5, 0.5] })], { canvas: { w: 1080, h: 1920 } }), makeGen());
    expect(page.w).toBe(1080);
    expect(page.h).toBe(1920);
    const element = page.elements[0]!;
    expect(element.x).toBe(540);
    expect(element.y).toBe(480);
    expect(element.w).toBe(540);
    expect(element.h).toBe(960);
  });

  it('task_type 非 ui 时照常转换不抛错', () => {
    const layers = [
      irLayer({ id: 'l1', type: 'group', name_en: 'character_root', bbox: [0, 0, 1, 1] }),
      irLayer({ id: 'l2', type: 'decoration', name_en: 'head', bbox: [0.3, 0.05, 0.4, 0.2] }),
    ];
    const page = irToPage(irDoc(layers, { task: 'character' }), makeGen());
    expect(page.elements).toHaveLength(2);
    expect(page.elements[1]!.type).toBe('ellipse');
    expect(page.elements[1]!.name).toBe('head');
  });

  it('button 的 label 取展示名，fill / radius / opacity 透传', () => {
    const page = irToPage(
      irDoc([
        irLayer({
          id: 'l1',
          type: 'button',
          name_en: 'play_btn',
          style: { ...defaultStyle(), fill: '#22c55e', radius: 18, opacity: 0.8 },
        }),
      ]),
      makeGen(),
    );
    const element = page.elements[0]!;
    expect(element.type).toBe('button');
    expect(element.name).toBe('play_btn');
    if (element.type !== 'button') throw new Error('应为 button 元素');
    expect(element.label).toBe('play_btn');
    expect(element.fill).toBe('#22c55e');
    expect(element.radius).toBe(18);
    expect(element.opacity).toBe(0.8);
  });

  it('画布 → IR → 画布 往返保持元素数量与几何', () => {
    const gen = makeGen();
    const source = makePage(gen, [
      el(gen, 'rect', { x: 48, y: 150, w: 654, h: 56 }, { name: 'panel' }),
      el(gen, 'text', { x: 375, y: 667, w: 100, h: 100 }, { name: 'title', text: '标题' }),
      el(gen, 'button', { x: 48, y: 1180, w: 654, h: 76 }, { name: 'play', label: '开始' }),
    ]);
    const page = irToPage(pageToIr(source, gen), gen, 'Roundtrip');
    const sourceEls = resolveElements(source);
    expect(page.elements).toHaveLength(sourceEls.length);
    page.elements.forEach((element, i) => {
      const origin = sourceEls[i]!;
      expect(Math.abs(element.x - origin.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(element.y - origin.y)).toBeLessThanOrEqual(1);
      expect(Math.abs(element.w - origin.w)).toBeLessThanOrEqual(1);
      expect(Math.abs(element.h - origin.h)).toBeLessThanOrEqual(1);
    });
    expect(page.elements[1]!.type).toBe('text');
    expect(page.elements[1]!.name).toBe('title');
    const text = page.elements[1]!;
    if (text.type === 'text') expect(text.text).toBe('标题');
  });
});

describe('资产闭环：nineSlice 的 IR 映射', () => {
  const IMG = 'data:image/png;base64,iVBORw0KGgo=';

  it('图片元素九宫格 px → 归一化 four decimals，exportFormat/scales 落值', () => {
    const gen = makeGen();
    const page = makePage(gen, [
      el(gen, 'image', { x: 0, y: 0, w: 200, h: 100 }, {
        name: 'bg', src: IMG, fit: 'fill',
        nineSlice: { left: 20, top: 10, right: 30, bottom: 25 },
      }),
    ]);
    const ir = pageToIr(page, gen);
    const layer = ir.layers[1]!;
    expect(layer.asset.nineSlice).toEqual({ left: 0.1, top: 0.1, right: 0.15, bottom: 0.25 });
    expect(layer.asset.exportFormat).toBe('PNG');
    expect(layer.asset.scales).toEqual([1]);
    // 校验器不报 nineSlice 问题
    const issues = validateIr(ir).issues.filter((i) => i.path.includes('nineSlice'));
    expect(issues).toHaveLength(0);
  });

  it('切边和超过元素尺寸（left+right ≥ w）时不映射，保持 null', () => {
    const gen = makeGen();
    const page = makePage(gen, [
      el(gen, 'image', { x: 0, y: 0, w: 40, h: 40 }, {
        name: 'bad', src: IMG,
        nineSlice: { left: 30, top: 5, right: 30, bottom: 5 },
      }),
    ]);
    const ir = pageToIr(page, gen);
    expect(ir.layers[1]!.asset.nineSlice).toBeNull();
  });

  it('无 src 的图片元素与非图片元素不产出 asset 字段', () => {
    const gen = makeGen();
    const page = makePage(gen, [
      el(gen, 'image', { x: 0, y: 0, w: 10, h: 10 }, { name: 'empty', src: '' }),
      el(gen, 'rect', { x: 0, y: 0, w: 10, h: 10 }, { name: 'r', fill: '#111', radius: 0 }),
    ]);
    const ir = pageToIr(page, gen);
    expect(ir.layers[1]!.asset.nineSlice).toBeNull();
    expect(ir.layers[1]!.asset.exportFormat).toBeNull();
    expect(ir.layers[2]!.asset.exportFormat).toBeNull();
  });

  it('IR → 画布：nineSlice 归一化乘回像素并圆整', () => {
    const gen = makeGen();
    const layer = irLayer({
      type: 'image',
      asset_name: 'bg',
      name_en: 'bg',
      name_cn: '背景',
      bbox: [0.1, 0.1, 0.4, 0.2], // 750x1334 → x=75,y=133,w=300,h=267
      asset: {
        ...defaultAssetRef(),
        exportFormat: 'PNG',
        scales: [1],
        nineSlice: { left: 0.1, top: 0.2, right: 0.1, bottom: 0.2 },
      },
    });
    const ir: IrDoc = {
      task_type: 'ui',
      meta: { source: 'x', style: null, proportion: null, palette: [], canvas: { w: 750, h: 1334 }, facing: null, pose: null, engine_hint: {} },
      layers: [irLayer({ id: ROOT_ID, asset_name: 'root', type: 'page', bbox: [0, 0, 1, 1], z_index: 0 }), layer],
      actions: [],
      warnings: [],
      errors: [],
    };
    const page = irToPage(ir, gen, 'Nine');
    const image = page.elements[0]!;
    if (image.type !== 'image') throw new Error('应为 image 元素');
    // 300x267：left=0.1*300=30, top=0.2*267≈53.4→53, right=30, bottom≈53
    expect(image.nineSlice).toEqual({ left: 30, top: 53, right: 30, bottom: 53 });
  });

  it('画布 → IR → 画布：九宫格往返误差 ≤ 1px', () => {
    const gen = makeGen();
    const source = makePage(gen, [
      el(gen, 'image', { x: 0, y: 0, w: 200, h: 100 }, {
        name: 'bg', src: IMG, fit: 'fill',
        nineSlice: { left: 20, top: 10, right: 30, bottom: 25 },
      }),
    ]);
    const back = irToPage(pageToIr(source, gen), gen, 'Back');
    const image = back.elements[0]!;
    if (image.type !== 'image') throw new Error('应为 image 元素');
    expect(image.nineSlice).toBeTruthy();
    const ns = image.nineSlice!;
    expect(Math.abs(ns.left - 20)).toBeLessThanOrEqual(1);
    expect(Math.abs(ns.top - 10)).toBeLessThanOrEqual(1);
    expect(Math.abs(ns.right - 30)).toBeLessThanOrEqual(1);
    expect(Math.abs(ns.bottom - 25)).toBeLessThanOrEqual(1);
  });
});
