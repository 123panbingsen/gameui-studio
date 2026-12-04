import { describe, it, expect } from 'vitest';
import { validateIr } from '../src/ir/validate';
import type { ValidationIssue } from '../src/ir/validate';
import { IR_JSON_SCHEMA, LAYER_REQUIRED_FIELDS, TASK_TYPES } from '../src/ir/schema';
import type { IrDoc, IrLayer, IrMeta } from '../src/ir/types';

/** 合法 layer 的默认值：只有被测字段会被覆盖。 */
const DEFAULTS: IrLayer = {
  id: 'btn_ok',
  parent_id: 'root',
  asset_name: 'btn_ok',
  name_en: 'OK Button',
  name_cn: '确定按钮',
  type: 'button',
  role: 'button',
  bbox: [0.1, 0.1, 0.2, 0.1],
  z_index: 1,
  state: 'default',
  text: null,
  localization_key: null,
  style: {
    fill: '#22c55e',
    stroke: null,
    radius: 4,
    shadow: null,
    opacity: 1,
    typography: null,
    gradient: null,
    blendMode: null,
  },
  layout: {
    display: 'absolute',
    direction: null,
    gap: null,
    padding: null,
    margin: null,
    align: null,
    justify: null,
    constraints: null,
    anchor: null,
    responsiveHint: null,
  },
  asset: {
    exportFormat: 'PNG',
    scales: [1, 2],
    transparent: true,
    pivot: null,
    nineSlice: null,
    atlasGroup: null,
    pixelAligned: true,
  },
  code_hint: {
    suggestedTag: 'button',
    suggestedComponent: 'PrimaryButton',
    className: 'btn-ok',
    role: 'button',
    eventHint: null,
    childrenLayoutHint: null,
    todo: [],
  },
  part_type: 'unknown',
  slot: 'unknown',
  side: 'center',
  skeleton_hint: null,
  swap_slot: null,
  expression_slot: null,
  occlusion: null,
  uncertain: false,
  confidence: 0.9,
  notes: null,
  component_key: null,
  sliceable: true,
};

const META: IrMeta = {
  source: null,
  style: 'flat',
  proportion: null,
  palette: ['#22c55e', '#0f172a'],
  canvas: { w: 1920, h: 1080 },
  facing: null,
  pose: null,
  engine_hint: {},
};

const ROOT_LAYER: IrLayer = {
  ...DEFAULTS,
  id: 'root',
  parent_id: null,
  asset_name: 'root_page',
  name_en: 'Page Root',
  name_cn: null,
  type: 'page',
  role: 'root',
  bbox: [0, 0, 1, 1],
  z_index: 0,
  state: 'static',
  confidence: 0.99,
};

function makeLayer(over: Record<string, unknown> = {}): IrLayer {
  return { ...DEFAULTS, ...over } as unknown as IrLayer;
}

/** 只覆盖字段，保持类型可读。 */
function makeDoc(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    task_type: 'ui',
    meta: { ...META },
    layers: [ROOT_LAYER, makeLayer()],
    actions: [],
    warnings: [],
    errors: [],
    ...over,
  };
}

/** 浅拷贝后删掉一个字段。 */
function without(source: Record<string, unknown>, key: string): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...source };
  delete copy[key];
  return copy;
}

function codes(issues: ValidationIssue[]): string[] {
  return issues.map((issue) => issue.code);
}

describe('validateIr', () => {
  it('全合法 IR 通过', () => {
    const doc: IrDoc = {
      task_type: 'ui',
      meta: META,
      layers: [ROOT_LAYER, makeLayer()],
      actions: [],
      warnings: [],
      errors: [],
    };

    const result = validateIr(doc);

    expect(result.issues).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it('E_NOT_OBJECT：根节点不是对象', () => {
    for (const bad of [null, undefined, 42, 'ir', [], true]) {
      const result = validateIr(bad);

      expect(result.ok).toBe(false);
      expect(codes(result.issues)).toContain('E_NOT_OBJECT');
    }
  });

  it('E_NOT_OBJECT：layer 不是对象', () => {
    const result = validateIr(makeDoc({ layers: [ROOT_LAYER, 'layer'] }));

    expect(result.ok).toBe(false);
    expect(result.issues[0]?.path).toBe('$.layers[1]');
    expect(codes(result.issues)).toContain('E_NOT_OBJECT');
  });

  it('E_TASK_TYPE：task_type 不在枚举内', () => {
    const result = validateIr(makeDoc({ task_type: 'animation' }));

    expect(result.ok).toBe(false);
    expect(codes(result.issues)).toContain('E_TASK_TYPE');
    expect(result.issues[0]?.path).toBe('$.task_type');
  });

  it('E_MISSING_FIELD：layer 缺必填字段', () => {
    const layer = without({ ...DEFAULTS }, 'notes');
    const result = validateIr(makeDoc({ layers: [ROOT_LAYER, layer] }));

    expect(result.ok).toBe(false);
    expect(codes(result.issues)).toContain('E_MISSING_FIELD');
    expect(result.issues[0]?.path).toBe('$.layers[1].notes');
  });

  it('E_MISSING_FIELD：LAYER_REQUIRED_FIELDS 覆盖 IrLayer 全部字段', () => {
    expect(LAYER_REQUIRED_FIELDS).toHaveLength(28);
    expect([...LAYER_REQUIRED_FIELDS].sort()).toEqual(Object.keys(DEFAULTS).sort());

    const result = validateIr(makeDoc({ layers: [ROOT_LAYER, {}] }));
    const missing = result.issues.filter((issue) => issue.code === 'E_MISSING_FIELD');

    expect(missing).toHaveLength(LAYER_REQUIRED_FIELDS.length);
    for (const field of LAYER_REQUIRED_FIELDS) {
      expect(missing.some((issue) => issue.path === `$.layers[1].${field}`)).toBe(true);
    }
  });

  it('E_NAME_FORMAT：asset_name 不符合 snake_case', () => {
    for (const bad of ['BadName', 'btn-ok', 'btn__ok', '1btn', '']) {
      const result = validateIr(makeDoc({ layers: [ROOT_LAYER, makeLayer({ asset_name: bad })] }));

      expect(codes(result.issues)).toContain('E_NAME_FORMAT');
      expect(result.issues[0]?.path).toBe('$.layers[1].asset_name');
    }
    expect(
      codes(validateIr(makeDoc({ layers: [ROOT_LAYER, makeLayer({ asset_name: 7 })] })).issues),
    ).toContain('E_NAME_FORMAT');
  });

  it('E_DUPLICATE_ID：layer id 重复', () => {
    const result = validateIr(
      makeDoc({
        layers: [ROOT_LAYER, makeLayer({ id: 'dup' }), makeLayer({ id: 'dup' })],
      }),
    );

    expect(result.ok).toBe(false);
    expect(codes(result.issues)).toContain('E_DUPLICATE_ID');
    expect(result.issues[0]?.path).toBe('$.layers[2].id');
  });

  it('E_PARENT_MISSING：parent_id 指向不存在的层', () => {
    const result = validateIr(makeDoc({ layers: [ROOT_LAYER, makeLayer({ parent_id: 'ghost' })] }));

    expect(result.ok).toBe(false);
    expect(codes(result.issues)).toContain('E_PARENT_MISSING');
    expect(result.issues.some((issue) => issue.message.includes('ghost'))).toBe(true);
  });

  it('E_PARENT_SELF：parent_id 指向自身', () => {
    const selfy = makeLayer({ id: 'selfy', asset_name: 'selfy', parent_id: 'selfy' });
    const result = validateIr(makeDoc({ layers: [ROOT_LAYER, selfy] }));

    expect(codes(result.issues)).toContain('E_PARENT_SELF');
    expect(result.issues.find((issue) => issue.code === 'E_PARENT_SELF')?.path).toBe(
      '$.layers[1].parent_id',
    );
  });

  it('E_ROOT_BAD：root 的 parent_id / bbox / z_index 违反约定', () => {
    const cases: Array<Record<string, unknown>> = [
      { ...ROOT_LAYER, parent_id: 'btn_ok' },
      { ...ROOT_LAYER, bbox: [0, 0, 0.5, 1] },
      { ...ROOT_LAYER, z_index: 3 },
    ];

    for (const root of cases) {
      const result = validateIr(makeDoc({ layers: [root, makeLayer()] }));

      expect(codes(result.issues)).toContain('E_ROOT_BAD');
    }
  });

  it('E_BBOX_RANGE：形状或分量越界', () => {
    const bads: unknown[] = [
      [0.1, 0.1, 0.2],
      [0.1, 0.1, 0.2, 'x'],
      [-0.1, 0.1, 0.2, 0.1],
      [0.1, 0.1, 0, 0.2],
      [0.1, 0.1, 1.2, 0.2],
    ];

    for (const bbox of bads) {
      const result = validateIr(makeDoc({ layers: [ROOT_LAYER, makeLayer({ bbox })] }));

      expect(codes(result.issues)).toContain('E_BBOX_RANGE');
    }
  });

  it('E_BBOX_OVERFLOW：x+w 或 y+h 超出 1（容差 1e-4）', () => {
    const horizontal = validateIr(
      makeDoc({ layers: [ROOT_LAYER, makeLayer({ bbox: [0.6, 0.1, 0.5, 0.2] })] }),
    );
    expect(codes(horizontal.issues)).toContain('E_BBOX_OVERFLOW');

    const vertical = validateIr(
      makeDoc({ layers: [ROOT_LAYER, makeLayer({ bbox: [0.1, 0.7, 0.2, 0.4] })] }),
    );
    expect(codes(vertical.issues)).toContain('E_BBOX_OVERFLOW');

    for (const bbox of [
      [0.5, 0.5, 0.5, 0.5],
      [0.5, 0.5, 0.50005, 0.50005],
    ]) {
      const result = validateIr(makeDoc({ layers: [ROOT_LAYER, makeLayer({ bbox })] }));
      expect(codes(result.issues)).not.toContain('E_BBOX_OVERFLOW');
    }
  });

  it('E_Z_INDEX：z_index 不是整数', () => {
    for (const zIndex of [1.5, '2', Number.NaN]) {
      const result = validateIr(makeDoc({ layers: [ROOT_LAYER, makeLayer({ z_index: zIndex })] }));

      expect(codes(result.issues)).toContain('E_Z_INDEX');
    }
  });

  it('E_ENUM：type / role / part_type / slot / side / state 越界', () => {
    const cases: Array<[string, unknown]> = [
      ['type', 'spaceship'],
      ['role', 'boss'],
      ['part_type', 'wing_x'],
      ['slot', 'hat'],
      ['side', 'top'],
      ['state', 'blinking'],
    ];

    for (const [key, value] of cases) {
      const result = validateIr(makeDoc({ layers: [ROOT_LAYER, makeLayer({ [key]: value })] }));
      const issue = result.issues.find((entry) => entry.code === 'E_ENUM');

      expect(issue).toBeDefined();
      expect(issue?.path).toBe(`$.layers[1].${key}`);
    }
  });

  it('E_NINESLICE：left+right 或 top+bottom 超过 bbox 比例', () => {
    const horizontal = makeLayer({
      asset: { ...DEFAULTS.asset, nineSlice: { left: 0.6, top: 0, right: 0.5, bottom: 0 } },
    });
    expect(
      codes(validateIr(makeDoc({ layers: [ROOT_LAYER, horizontal] })).issues),
    ).toContain('E_NINESLICE');

    const vertical = makeLayer({
      asset: { ...DEFAULTS.asset, nineSlice: { left: 0, top: 0.8, right: 0, bottom: 0.2 } },
    });
    expect(codes(validateIr(makeDoc({ layers: [ROOT_LAYER, vertical] })).issues)).toContain(
      'E_NINESLICE',
    );

    const malformed = makeLayer({ asset: { ...DEFAULTS.asset, nineSlice: 'nine' } });
    expect(codes(validateIr(makeDoc({ layers: [ROOT_LAYER, malformed] })).issues)).toContain(
      'E_NINESLICE',
    );
  });

  it('E_PIVOT：pivot 长度或分量非法', () => {
    for (const pivot of [[0.5], [1.2, 0.5], ['a', 0.5]]) {
      const layer = makeLayer({ asset: { ...DEFAULTS.asset, pivot } });
      const result = validateIr(makeDoc({ layers: [ROOT_LAYER, layer] }));

      expect(codes(result.issues)).toContain('E_PIVOT');
    }
  });

  it('E_CONFIDENCE：confidence 不是 0-1 数字', () => {
    for (const confidence of [1.2, -0.1, Number.NaN, '0.5']) {
      const result = validateIr(makeDoc({ layers: [ROOT_LAYER, makeLayer({ confidence })] }));

      expect(codes(result.issues)).toContain('E_CONFIDENCE');
    }
  });

  it('E_UNCERTAIN_CONFIDENCE：uncertain 为 true 但 confidence >= 0.5', () => {
    const bad = validateIr(
      makeDoc({ layers: [ROOT_LAYER, makeLayer({ uncertain: true, confidence: 0.5 })] }),
    );
    expect(codes(bad.issues)).toContain('E_UNCERTAIN_CONFIDENCE');

    const stillBad = validateIr(
      makeDoc({ layers: [ROOT_LAYER, makeLayer({ uncertain: true, confidence: 0.8 })] }),
    );
    expect(codes(stillBad.issues)).toContain('E_UNCERTAIN_CONFIDENCE');

    const good = validateIr(
      makeDoc({ layers: [ROOT_LAYER, makeLayer({ uncertain: true, confidence: 0.3 })] }),
    );
    expect(codes(good.issues)).not.toContain('E_UNCERTAIN_CONFIDENCE');
    expect(good.ok).toBe(true);
  });

  it('E_CYCLE：parent 链成环', () => {
    const a = makeLayer({ id: 'a', asset_name: 'a', parent_id: 'c' });
    const b = makeLayer({ id: 'b', asset_name: 'b', parent_id: 'a' });
    const c = makeLayer({ id: 'c', asset_name: 'c', parent_id: 'b' });

    const result = validateIr(makeDoc({ layers: [a, b, c] }));

    expect(result.ok).toBe(false);
    expect(codes(result.issues)).toContain('E_CYCLE');
    expect(codes(result.issues)).not.toContain('E_PARENT_MISSING');
  });

  it('全部规则跑完再返回，不首错即停', () => {
    const broken = makeLayer({
      asset_name: 'Bad Name',
      type: 'spaceship',
      z_index: 2.5,
      confidence: 3,
    });
    const result = validateIr(makeDoc({ task_type: 'game', layers: [ROOT_LAYER, broken] }));

    expect(result.ok).toBe(false);
    expect(new Set(codes(result.issues))).toEqual(
      new Set(['E_TASK_TYPE', 'E_NAME_FORMAT', 'E_ENUM', 'E_Z_INDEX', 'E_CONFIDENCE']),
    );
  });

  it('ok 与 issues 一致，且输入不被修改', () => {
    const doc = makeDoc({ layers: [ROOT_LAYER, makeLayer({ z_index: 1.5 })] });
    const snapshot = structuredClone(doc);

    const result = validateIr(doc);

    expect(result.ok).toBe(result.issues.length === 0);
    expect(result.ok).toBe(false);
    expect(doc).toEqual(snapshot);
  });
});

describe('IR_JSON_SCHEMA', () => {
  it('task_type 枚举与 doc 级必填保持一致', () => {
    expect(IR_JSON_SCHEMA.properties.task_type.enum).toEqual([...TASK_TYPES]);
    expect(IR_JSON_SCHEMA.required).toEqual([
      'task_type',
      'meta',
      'layers',
      'actions',
      'warnings',
      'errors',
    ]);
  });

  it('layers / actions 是数组，layer required 复用 LAYER_REQUIRED_FIELDS', () => {
    expect(IR_JSON_SCHEMA.properties.layers.type).toBe('array');
    expect(IR_JSON_SCHEMA.properties.layers.items.required).toEqual(LAYER_REQUIRED_FIELDS);
    expect(IR_JSON_SCHEMA.properties.actions.type).toBe('array');
  });

  it('bbox / z_index / asset_name / confidence 结构正确', () => {
    const layerProps = IR_JSON_SCHEMA.properties.layers.items.properties;

    expect(layerProps.bbox.type).toBe('array');
    expect(layerProps.bbox.minItems).toBe(4);
    expect(layerProps.bbox.maxItems).toBe(4);
    expect(layerProps.z_index.type).toBe('integer');
    expect(layerProps.asset_name.pattern).toBe('^[a-z][a-z0-9]*(_[a-z0-9]+)*$');
    expect(layerProps.confidence.minimum).toBe(0);
    expect(layerProps.confidence.maximum).toBe(1);
  });
});
