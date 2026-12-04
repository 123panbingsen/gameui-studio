import { describe, it, expect } from 'vitest';
import { buildPromptParts } from '../src/ui/prompt-modal';
import {
  PROMPT_BUNDLE,
  PROMPT_VARIABLES,
  renderPromptTemplate,
  missingPromptVariables,
} from '../src/ui/prompt-workbench';

describe('prompt workbench', () => {
  it('三阶段各自分离，不把阶段混在一起', () => {
    const gen = buildPromptParts('generate', { GEN_MODE: 'game_ui', ART_STYLE: 'flat' });
    expect(gen.system).toBe('');
    expect(gen.user).toContain('game_ui');
    expect(gen.user).toContain('正视图');
    expect(gen.user).not.toContain('task_type=');

    const parse = buildPromptParts('parse', { TASK_TYPE: 'ui', INPUT_DESCRIPTION: 'HUD screen' });
    expect(parse.system).toContain('资产解析引擎');
    expect(parse.user).toContain('task_type=ui');
    expect(parse.user).toContain('HUD screen');
    expect(parse.user).not.toContain('Unity UGUI');

    const codegen = buildPromptParts('codegen', { TARGET_STACK: 'unity_ugui' }, '{"layers":[]}');
    expect(codegen.system).toContain('资产代码生成器');
    expect(codegen.system).toContain('RectTransform');
    expect(codegen.user).toContain('target_stack=unity_ugui');
    expect(codegen.user).toContain('{"layers":[]}');
  });

  it('解析阶段总是包含全局 JSON 约束与 parse system', () => {
    const p = buildPromptParts('parse', { TASK_TYPE: 'character', INPUT_DESCRIPTION: 'A-pose hero' });
    expect(p.system).toContain('只输出严格合法JSON对象');
    expect(p.system).toContain('task_type');
    expect(p.user).toContain('A-pose hero');
  });

  it('代码阶段根据 target_stack 切换引擎字段映射', () => {
    const unity = buildPromptParts('codegen', { TARGET_STACK: 'unity_ugui' }, '{}');
    const unreal = buildPromptParts('codegen', { TARGET_STACK: 'unreal_umg' }, '{}');
    expect(unity.system).toContain('RectTransform');
    expect(unity.system).toContain('TextMeshProUGUI');
    expect(unity.system).not.toContain('UMG 字段映射');
    expect(unreal.system).toContain('CanvasPanelSlot');
    expect(unreal.system).toContain('AnimNotify');
  });

  it('生图阶段不强制 JSON system 约束', () => {
    const p = buildPromptParts('generate', { GEN_MODE: 'character_sheet' });
    expect(p.system).toBe('');
    expect(p.user).not.toContain('只输出严格合法JSON对象');
    expect(p.user).toContain('角色设定');
    expect(p.user).not.toContain('血条拆底槽');
    expect(p.user).not.toContain('按关键姿势');
  });

  it('三种生图模式只带各自专属约束，模板无未替换变量', () => {
    const ui = buildPromptParts('generate', {
      GEN_MODE: 'game_ui',
      ART_STYLE: 'flat',
      COLOR_PALETTE: 'green',
      CANVAS_RATIO: '9:16',
      RESOLUTION: '1024x1792',
      UI_TYPE: 'HUD',
      CHARACTER_BRIEF: 'health bar',
    });
    expect(ui.user).toContain('血条拆底槽');
    expect(ui.user).not.toContain('四肢不交叉');
    expect(ui.user).not.toContain('关键姿势从左到右');
    const character = buildPromptParts('generate', {
      GEN_MODE: 'character_sheet',
      ART_STYLE: 'anime',
      COLOR_PALETTE: 'blue',
      CANVAS_RATIO: '1:1',
      RESOLUTION: '1024x1024',
      CHARACTER_BRIEF: 'hero',
      PROPORTION: '5-head',
    });
    expect(character.user).toContain('四肢不交叉');
    expect(character.user).not.toContain('血条拆底槽');
    expect(character.user).not.toContain('关键姿势从左到右');
    const action = buildPromptParts('generate', {
      GEN_MODE: 'action_keyposes',
      ART_STYLE: 'anime',
      COLOR_PALETTE: 'blue',
      CANVAS_RATIO: '3:1',
      RESOLUTION: '1536x512',
      CHARACTER_BRIEF: 'hero',
      ACTION_NAME: 'slash',
      ACTION_TYPE: 'attack_light',
      TIMING: 'fast',
      LOOP: 'once',
      ROOT_MOTION: 'in_place',
      KEY_POSE_COUNT: '5',
      CHARACTER_REF: 'same hero',
    });
    expect(action.user).toContain('关键姿势从左到右等距排列');
    expect(action.user).not.toContain('血条拆底槽');
    expect(action.user).not.toContain('四肢不交叉');
    for (const p of [ui, character, action]) expect(p.user).not.toMatch(/\\{\\{[A-Z_]+\\}\\}/);
  });

  it('模板替换变量；未知变量保留可见占位符', () => {
    expect(renderPromptTemplate('mode={{GEN_MODE}} style={{ART_STYLE}}', { GEN_MODE: 'game_ui' })).toBe(
      'mode=game_ui style={{ART_STYLE}}',
    );
  });

  it('必填变量提示准确', () => {
    const missing = missingPromptVariables('generate', { GEN_MODE: 'game_ui' });
    expect(missing).toContain('ART_STYLE');
    expect(missing).toContain('CANVAS_RATIO');
    expect(missing).toContain('RESOLUTION');
    expect(missing).not.toContain('CHARACTER_BRIEF');
  });

  it('bundle 三阶段 source 都从 docs 提示词读入且非空', () => {
    expect(PROMPT_BUNDLE.globalPrefix.length).toBeGreaterThan(80);
    expect(PROMPT_BUNDLE.stages.generate.source).toContain('{{GEN_MODE}}');
    expect(PROMPT_BUNDLE.stages.parse.source).toContain('统一IR JSON');
    expect(PROMPT_BUNDLE.stages.codegen.source).toContain('selected_ids');
    expect(PROMPT_VARIABLES.generate.length).toBeGreaterThan(5);
    expect(PROMPT_VARIABLES.parse.length).toBe(3);
  });

  it('codegen 缺省 IR 显示明确占位提示', () => {
    const p = buildPromptParts('codegen', { TARGET_STACK: 'unity_ugui' });
    expect(p.user).toContain('[请粘贴通过 validateIr() 的 IR JSON]');
  });
});
