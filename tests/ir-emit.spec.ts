import { describe, it, expect } from 'vitest';
import type {
  AnimEvent,
  AssetRef,
  BBox,
  CancelWindow,
  CodeHint,
  CodegenResult,
  FsmState,
  FsmTransition,
  Hitbox,
  IrAction,
  IrDoc,
  IrLayer,
  KeyPose,
  Layout,
  Style,
  TargetStack,
  Typography,
} from '../src/ir/types';
import { emitCode, SUPPORTED_TARGETS } from '../src/ir/emit';
import { emitUnityAnimator, emitUnityUgui } from '../src/ir/emit-unity';
import { emitUnrealAnimbp, emitUnrealUmg, montageName } from '../src/ir/emit-unreal';

/* ────────────────────────── fixtures ────────────────────────── */

const DEFAULT_BBOX: BBox = [0.1, 0.1, 0.2, 0.1];

function makeTypography(over: Partial<Typography> = {}): Typography {
  return {
    fontFamily: null,
    fontSize: null,
    fontWeight: null,
    lineHeight: null,
    color: null,
    align: null,
    ...over,
  };
}

function makeStyle(over: Partial<Style> = {}): Style {
  return {
    fill: null,
    stroke: null,
    radius: null,
    shadow: null,
    opacity: null,
    typography: null,
    gradient: null,
    blendMode: null,
    ...over,
  };
}

function makeLayout(over: Partial<Layout> = {}): Layout {
  return {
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
    ...over,
  };
}

function makeAsset(over: Partial<AssetRef> = {}): AssetRef {
  return {
    exportFormat: null,
    scales: [1],
    transparent: true,
    pivot: null,
    nineSlice: null,
    atlasGroup: null,
    pixelAligned: false,
    ...over,
  };
}

function makeCodeHint(over: Partial<CodeHint> = {}): CodeHint {
  return {
    suggestedTag: null,
    suggestedComponent: null,
    className: null,
    role: null,
    eventHint: null,
    childrenLayoutHint: null,
    todo: [],
    ...over,
  };
}

function makeLayer(over: Partial<IrLayer> & { id: string }): IrLayer {
  return {
    id: over.id,
    parent_id: over.parent_id ?? null,
    asset_name: over.asset_name ?? `${over.id}_art`,
    name_en: over.name_en ?? over.id,
    name_cn: over.name_cn ?? null,
    type: over.type ?? 'image',
    role: over.role ?? 'unknown',
    bbox: over.bbox ?? DEFAULT_BBOX,
    z_index: over.z_index ?? 0,
    state: over.state ?? 'default',
    text: over.text ?? null,
    localization_key: over.localization_key ?? null,
    style: over.style ?? makeStyle(),
    layout: over.layout ?? makeLayout(),
    asset: over.asset ?? makeAsset(),
    code_hint: over.code_hint ?? makeCodeHint(),
    part_type: over.part_type ?? 'unknown',
    slot: over.slot ?? 'unknown',
    side: over.side ?? 'none',
    skeleton_hint: over.skeleton_hint ?? null,
    swap_slot: over.swap_slot ?? null,
    expression_slot: over.expression_slot ?? null,
    occlusion: over.occlusion ?? null,
    uncertain: over.uncertain ?? false,
    confidence: over.confidence ?? 0.9,
    notes: over.notes ?? null,
  };
}

type IrOverrides = Omit<Partial<IrDoc>, 'meta'> & { meta?: Partial<IrDoc['meta']> };

function makeIr(over: IrOverrides = {}): IrDoc {
  return {
    task_type: over.task_type ?? 'ui',
    meta: {
      source: 'main_menu',
      style: null,
      proportion: null,
      palette: ['#ffffff'],
      canvas: { w: 750, h: 1334 },
      facing: null,
      pose: null,
      engine_hint: {},
      ...(over.meta ?? {}),
    },
    layers: over.layers ?? [makeLayer({ id: 'root', type: 'page', role: 'root', bbox: [0, 0, 1, 1] })],
    actions: over.actions ?? [],
    warnings: over.warnings ?? [],
    errors: over.errors ?? [],
  };
}

function keyPose(index: number, time: number, poseName: string): KeyPose {
  return { index, time, pose_name: poseName, bone_rotations_hint: null, root_offset_hint: null, notes: null };
}

function animEvent(time: number, eventType: AnimEvent['eventType'], eventName: string): AnimEvent {
  return { time, eventType, eventName, payload: null };
}

function makeHitbox(timeStart: number, timeEnd: number): Hitbox {
  return { timeStart, timeEnd, shape: 'box', bbox: [0.2, 0.2, 0.3, 0.4], damageType: 'physical', notes: null };
}

function makeCancelWindow(): CancelWindow {
  return { start: 0.4, end: 0.6, cancelTo: ['dodge', 'block'] };
}

function fsm(from: FsmState, to: FsmState, condition: string, priority = 0): FsmTransition {
  return { fromState: from, toState: to, condition, priority };
}

function makeAction(over: Partial<IrAction> = {}): IrAction {
  return {
    action_id: over.action_id ?? 'attack_light',
    action_name: over.action_name ?? '轻攻击',
    action_type: over.action_type ?? 'attack_light',
    loop: over.loop ?? false,
    duration: over.duration ?? 0.8,
    fps: over.fps ?? 30,
    root_motion: over.root_motion ?? false,
    key_poses: over.key_poses ?? [],
    bones: over.bones ?? [],
    events: over.events ?? [],
    hitboxes: over.hitboxes ?? [],
    cancel_window: over.cancel_window ?? null,
    state_machine: over.state_machine ?? [],
    engine_hint: over.engine_hint ?? {},
    uncertain: over.uncertain ?? false,
    confidence: over.confidence ?? 0.9,
    notes: over.notes ?? null,
  };
}

function fullAction(): IrAction {
  return makeAction({
    key_poses: [keyPose(0, 0, 'windup'), keyPose(1, 0.2, 'strike')],
    events: [animEvent(0.3, 'hit_frame', 'hit')],
    hitboxes: [makeHitbox(0.2, 0.35)],
    cancel_window: makeCancelWindow(),
    state_machine: [fsm('idle', 'attack', 'attack_light', 0)],
  });
}

/** root + panel + title + start_btn（按钮含文字，无 localization_key） */
function uiDoc(): IrDoc {
  return makeIr({
    layers: [
      makeLayer({ id: 'root', type: 'page', role: 'root', bbox: [0, 0, 1, 1], z_index: 0 }),
      makeLayer({ id: 'panel', parent_id: 'root', type: 'group', role: 'content', bbox: [0.1, 0.1, 0.8, 0.5], z_index: 0 }),
      makeLayer({
        id: 'title',
        parent_id: 'panel',
        type: 'text',
        role: 'text',
        bbox: [0.2, 0.15, 0.6, 0.08],
        z_index: 1,
        text: '欢迎',
        localization_key: 'ui_main_title',
        style: makeStyle({ typography: makeTypography({ fontSize: 32, color: '#ffffff', align: 'center' }) }),
      }),
      makeLayer({
        id: 'start_btn',
        parent_id: 'panel',
        type: 'button',
        role: 'button',
        bbox: [0.3, 0.4, 0.4, 0.1],
        z_index: 2,
        text: '开始',
        style: makeStyle({ fill: '#22c55e', radius: 8 }),
      }),
    ],
  });
}

function firstFile(result: CodegenResult): string {
  return result.files[0]?.content ?? '';
}

function allContent(result: CodegenResult): string {
  return result.files.map((file) => file.content).join('\n');
}

/* ────────────────────────── tests ────────────────────────── */

describe('ir emit — 目标矩阵', () => {
  it('SUPPORTED_TARGETS 只包含已实现的四个目标', () => {
    expect(SUPPORTED_TARGETS).toEqual(['unity_ugui', 'unity_animator', 'unreal_umg', 'unreal_animbp']);
    expect(SUPPORTED_TARGETS).not.toContain('web_react');
    expect(SUPPORTED_TARGETS).not.toContain('spine');
  });

  it('emitCode 按 target 分派，与直调生成器结果一致', () => {
    const doc = uiDoc();
    expect(emitCode(doc, 'unity_ugui', ['panel'])).toEqual(emitUnityUgui(doc, ['panel']));
    expect(emitCode(doc, 'unreal_umg', ['panel'])).toEqual(emitUnrealUmg(doc, ['panel']));
  });

  it('unity_ugui 生成单个 .cs 文件并包含 Canvas/RectTransform/TMP/Button', () => {
    const result = emitUnityUgui(uiDoc());
    expect(result.files).toHaveLength(1);
    expect(result.files[0]?.path).toBe('GameUIMainMenu.cs');
    expect(result.files[0]?.path.endsWith('.cs')).toBe(true);

    const code = firstFile(result);
    expect(code).toContain('CanvasScaler');
    expect(code).toContain('RectTransform');
    expect(code).toContain('TMPro.TextMeshProUGUI');
    expect(code).toContain('AddComponent<Button>()');
    expect(code).toContain('sizeDelta');
    expect(code).toContain('private void Build_start_btn(Transform parent)');
    expect(result.todos.length).toBeGreaterThan(0);
  });

  it('unity_ugui 的 localization_key 有值时输出 L10n.Get(key)', () => {
    const code = firstFile(emitUnityUgui(uiDoc()));
    expect(code).toContain('L10n.Get("ui_main_title")');
    expect(code).toContain('localization_key=ui_main_title');
  });

  it('unity_ugui 缺 localization_key 时推 TODO 而不是编造 key', () => {
    const doc = makeIr({
      layers: [
        makeLayer({ id: 'root', type: 'page', role: 'root', bbox: [0, 0, 1, 1] }),
        makeLayer({
          id: 'hint',
          parent_id: 'root',
          type: 'text',
          role: 'text',
          text: '点我开始',
          style: makeStyle({ typography: makeTypography({ fontSize: 20, color: '#ffffff' }) }),
        }),
      ],
    });
    const result = emitUnityUgui(doc);
    const code = firstFile(result);
    expect(code).toContain('"点我开始"');
    expect(code).toContain('/* TODO: localization_key */');
    expect(result.todos.some((todo) => todo.includes('localization_key') && todo.includes('hint'))).toBe(true);
  });

  it('unreal_umg 生成 .h，包含 UUserWidget / CanvasPanelSlot / FromStringKey', () => {
    const result = emitUnrealUmg(uiDoc());
    expect(result.files).toHaveLength(1);
    expect(result.files[0]?.path).toBe('GameUIMainMenu.h');
    expect(result.files[0]?.path.endsWith('.h')).toBe(true);

    const code = firstFile(result);
    expect(code).toContain('class UGameUIMainMenu : public UUserWidget');
    expect(code).toContain('UCanvasPanelSlot*');
    expect(code).toContain('SetAnchors(FAnchors(');
    expect(code).toContain('SetOffsets(FMargin(');
    expect(code).toContain('FText::FromStringKey(TEXT("ui_main_title"))');
    expect(code).toContain('CreateWidget<UUserWidget>');
    expect(code).toContain('Cast<UGameUIMainMenu>');
  });

  it('unity_animator 每个 action 一个 clip .cs + 状态机 .cs', () => {
    const doc = makeIr({ task_type: 'action', actions: [fullAction()] });
    const result = emitUnityAnimator(doc);

    expect(result.files.length).toBeGreaterThanOrEqual(2);
    expect(result.files.every((file) => file.path.endsWith('.cs'))).toBe(true);
    expect(result.files.some((file) => file.path.endsWith('Clip_attack_light.cs'))).toBe(true);

    const content = allContent(result);
    expect(content).toContain('windup');
    expect(content).toContain('strike');
    expect(content).toContain('new AnimationEvent');
    expect(content).toContain('hit_frame');
    expect(content).toContain('HitboxDef');
    expect(content).toContain('cancel_window');
    expect(content).toContain('AddTransition');
    expect(content).toContain('AnimatorConditionMode');
  });

  it('unreal_animbp 生成 .h，包含 UAnimNotify 骨架、pose 与状态说明', () => {
    const doc = makeIr({ task_type: 'action', actions: [fullAction()] });
    const result = emitUnrealAnimbp(doc);

    expect(result.files.length).toBeGreaterThanOrEqual(2);
    expect(result.files.every((file) => file.path.endsWith('.h'))).toBe(true);

    const content = allContent(result);
    expect(content).toContain('public UAnimNotify');
    expect(content).toContain('UGameUIMainMenuHitFrameNotify');
    expect(content).toContain('windup');
    expect(content).toContain('hit_frame');
    expect(content).toContain('EGameUIMainMenuAnimState');
    expect(content).toContain('condition="attack_light"');
  });

  it('montageName 生成 ASCII 资源名', () => {
    expect(montageName(makeAction({ action_id: 'attack_heavy' }))).toBe('AM_AttackHeavy');
  });

  it('动画 target 在 actions 为空时仍输出可读骨架', () => {    const empty = makeIr({ task_type: 'action' });
    const unity = emitUnityAnimator(empty);
    const unreal = emitUnrealAnimbp(empty);
    expect(unity.files.length).toBeGreaterThan(0);
    expect(unreal.files.length).toBeGreaterThan(0);
    expect(unity.todos.some((todo) => todo.includes('ir.actions'))).toBe(true);
    expect(unity.files[0]?.path.endsWith('.cs')).toBe(true);
    expect(unreal.files[0]?.path.endsWith('.h')).toBe(true);
  });
});

describe('ir emit — 选区过滤', () => {
  function siblingDoc(): IrDoc {
    return makeIr({
      layers: [
        makeLayer({ id: 'root', type: 'page', role: 'root', bbox: [0, 0, 1, 1] }),
        makeLayer({ id: 'a', parent_id: 'root', type: 'image', bbox: [0.1, 0.1, 0.3, 0.1], style: makeStyle({ fill: '#ffffff' }) }),
        makeLayer({ id: 'b', parent_id: 'root', type: 'image', bbox: [0.5, 0.1, 0.3, 0.1], style: makeStyle({ fill: '#000000' }) }),
      ],
    });
  }

  it('选中 a 时只生成 a，未选中的兄弟 b 记入 todos', () => {
    const result = emitUnityUgui(siblingDoc(), ['a']);
    const code = firstFile(result);
    expect(code).toContain('private void Build_a(');
    expect(code).not.toContain('private void Build_b(');
    expect(result.todos.some((todo) => todo.includes('省略') && todo.includes('b'))).toBe(true);
  });

  it('选区过滤对 unreal_umg 语义一致', () => {
    const result = emitUnrealUmg(siblingDoc(), ['a']);
    const code = firstFile(result);
    expect(code).toContain('TEXT("a")');
    expect(code).not.toContain('TEXT("b")');
    expect(result.todos.some((todo) => todo.includes('省略') && todo.includes('b'))).toBe(true);
  });

  it('选中父节点时子树一起生成', () => {
    const result = emitUnityUgui(uiDoc(), ['panel']);
    const code = firstFile(result);
    expect(code).toContain('private void Build_panel(');
    expect(code).toContain('private void Build_title(');
    expect(code).toContain('private void Build_start_btn(');
    expect(code).not.toContain('private void Build_root(');
  });

  it('选区跨父级时用 root 作为容器并推 todo', () => {
    const doc = makeIr({
      layers: [
        makeLayer({ id: 'root', type: 'page', role: 'root', bbox: [0, 0, 1, 1] }),
        makeLayer({ id: 'p1', parent_id: 'root', type: 'group', bbox: [0.1, 0.1, 0.4, 0.3] }),
        makeLayer({ id: 'p2', parent_id: 'root', type: 'group', bbox: [0.5, 0.1, 0.4, 0.3] }),
        makeLayer({ id: 'a1', parent_id: 'p1', type: 'image', style: makeStyle({ fill: '#ffffff' }) }),
        makeLayer({ id: 'b1', parent_id: 'p2', type: 'image', style: makeStyle({ fill: '#ffffff' }) }),
      ],
    });
    const result = emitUnityUgui(doc, ['a1', 'b1']);
    const code = firstFile(result);
    expect(code).toContain('private void Build_a1(');
    expect(code).toContain('private void Build_b1(');
    expect(result.todos.some((todo) => todo.includes('跨多个父级'))).toBe(true);
  });

  it('selectedIds 为空数组时生成全量图层', () => {
    const result = emitUnityUgui(siblingDoc(), []);
    const code = firstFile(result);
    expect(code).toContain('private void Build_a(');
    expect(code).toContain('private void Build_b(');
  });

  it('按 z_index 升序生成兄弟节点', () => {
    const doc = makeIr({
      layers: [
        makeLayer({ id: 'root', type: 'page', role: 'root', bbox: [0, 0, 1, 1] }),
        makeLayer({ id: 'top', parent_id: 'root', z_index: 5, style: makeStyle({ fill: '#ff0000' }) }),
        makeLayer({ id: 'bottom', parent_id: 'root', z_index: 0, style: makeStyle({ fill: '#00ff00' }) }),
      ],
    });
    const code = firstFile(emitUnityUgui(doc));
    const bottomAt = code.indexOf('private void Build_bottom(');
    const topAt = code.indexOf('private void Build_top(');
    expect(bottomAt).toBeGreaterThan(0);
    expect(topAt).toBeGreaterThan(bottomAt);
  });
});

describe('ir emit — 不臆造缺失字段', () => {
  it('style.fill / style.radius 为 null 时输出占位符并推 TODO', () => {
    const doc = makeIr({
      layers: [
        makeLayer({ id: 'root', type: 'page', role: 'root', bbox: [0, 0, 1, 1] }),
        makeLayer({ id: 'banner', parent_id: 'root', type: 'image', bbox: [0.2, 0.2, 0.6, 0.2] }),
      ],
    });
    const result = emitUnityUgui(doc);
    const code = firstFile(result);

    expect(code).toContain('/* TODO: style.fill 缺失 */');
    expect(code).toContain('Color.magenta');
    expect(code).toContain('TODO: style.radius');
    expect(result.todos.some((todo) => todo.includes('TODO: banner_art 的 style.fill 缺失'))).toBe(true);
    expect(result.todos.some((todo) => todo.includes('TODO: banner_art 的 style.radius 缺失'))).toBe(true);
    // 不得编造颜色：没有 fill 时不应出现任何 Color32 赋值
    expect(code).not.toMatch(/banner[\s\S]{0,400}Color32\(/);
  });

  it('缺失 bbox 不生成坐标数值', () => {
    const doc = makeIr({
      layers: [
        makeLayer({ id: 'root', type: 'page', role: 'root', bbox: [0, 0, 1, 1] }),
        makeLayer({ id: 'broken', parent_id: 'root', bbox: [Number.NaN, 0, 1, 1], style: makeStyle({ fill: '#123456' }) }),
      ],
    });
    const result = emitUnityUgui(doc);
    expect(firstFile(result)).toContain('/* TODO: bbox 缺失或非法');
    expect(result.todos.some((todo) => todo.includes('bbox'))).toBe(true);
  });

  it('asset.nineSlice 存在时输出 Sliced 与九宫格 todo', () => {
    const doc = makeIr({
      layers: [
        makeLayer({ id: 'root', type: 'page', role: 'root', bbox: [0, 0, 1, 1] }),
        makeLayer({
          id: 'panel_bg',
          parent_id: 'root',
          type: 'image',
          style: makeStyle({ fill: '#334455', radius: 12 }),
          asset: makeAsset({ nineSlice: { left: 8, top: 8, right: 8, bottom: 8 } }),
        }),
      ],
    });
    const result = emitUnityUgui(doc);
    const code = firstFile(result);
    expect(code).toContain('Image.Type.Sliced');
    expect(code).toContain('asset.nineSlice');
    expect(result.todos.some((todo) => todo.includes('nineSlice'))).toBe(true);
  });

  it('meta.canvas 缺失时回退 750x1334 并推 todo', () => {
    const doc = makeIr({ meta: { canvas: null } });
    const result = emitUnityUgui(doc);
    expect(firstFile(result)).toContain('750.0f, 1334.0f');
    expect(result.todos.some((todo) => todo.includes('meta.canvas'))).toBe(true);
  });
});

describe('ir emit — 边界与骨架', () => {
  it('不支持的目标返回 todos 且 files 为空（不抛错）', () => {
    const doc = uiDoc();
    for (const target of ['web_react', 'spine'] as TargetStack[]) {
      const result = emitCode(doc, target);
      expect(result.files).toEqual([]);
      expect(result.assets).toEqual([]);
      expect(result.components).toEqual([]);
      expect(result.todos).toHaveLength(1);
      expect(result.todos[0]).toContain('尚未实现');
    }
  });

  it('空 IR（只有 root）在四个目标下都不崩且输出骨架', () => {
    const empty = makeIr();
    const targets: TargetStack[] = ['unity_ugui', 'unity_animator', 'unreal_umg', 'unreal_animbp'];
    for (const target of targets) {
      const result = emitCode(empty, target);
      expect(result.files.length).toBeGreaterThan(0);
      const expectedExt = target.startsWith('unity') ? '.cs' : '.h';
      expect(result.files.every((file) => file.path.endsWith(expectedExt))).toBe(true);
      expect(allContent(result).length).toBeGreaterThan(0);
    }
  });

  it('代码标识符保持 ASCII，中文只出现在注释里', () => {
    const result = emitUnityUgui(uiDoc());
    const code = firstFile(result);
    const codeLines = code
      .split('\n')
      .filter((line) => !line.includes('//') && !line.includes('/*') && !line.includes('*'));
    expect(codeLines.some((line) => /[\u4e00-\u9fa5]/.test(line))).toBe(false);
  });
});
