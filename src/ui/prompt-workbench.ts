import type { TargetStack } from '../ir/types';
import globalPromptMd from '../../docs/prompts/00-global.md?raw';
import generatePromptMd from '../../docs/prompts/01-generate.md?raw';
import parsePromptMd from '../../docs/prompts/02-parse.md?raw';
import codegenPromptMd from '../../docs/prompts/03-codegen.md?raw';
import unityPromptMd from '../../docs/prompts/03-codegen-unity.md?raw';
import unrealPromptMd from '../../docs/prompts/03-codegen-unreal.md?raw';

export type PromptStageId = 'generate' | 'parse' | 'codegen';

export interface PromptStage {
  id: PromptStageId;
  title: string;
  description: string;
  sourcePath: string;
  source: string;
}

export interface PromptVariable {
  key: string;
  label: string;
  placeholder: string;
  required: boolean;
  options?: Array<{ value: string; label: string }>;
}

export interface PromptBundle {
  globalPrefix: string;
  stages: Record<PromptStageId, PromptStage>;
  enginePrompts: Partial<Record<TargetStack, string>>;
  userTemplate: string;
}

export function extractFirstBlock(markdown: string): string {
  return firstFencedBlock(markdown);
}

function fencedSection(markdown: string, heading: string): string {
  const normalized = markdown.replace(/\r/g, '');
  const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`^##\\s+${escaped}[^\\n]*\\n([\\s\\S]*?)(?=^##\\s+|\\s*$)`, 'm');
  const match = normalized.match(re);
  if (!match) return '';
  const block = match[1]?.match(/```(?:text|prompt)?\s*\n([\s\S]*?)```/i);
  return block?.[1]?.trim() ?? '';
}

function firstFencedBlock(markdown: string): string {
  const match = markdown.replace(/\r/g, '').match(/```(?:text|prompt)?\s*\n([\s\S]*?)```/i);
  return match?.[1]?.trim() ?? '';
}

function extractGenerateSections(markdown: string): Record<string, string> {
  // PROMPT_BUNDLE already stores the unwrapped first fence; accept raw Markdown too.
  const text = markdown.includes('```') ? firstFencedBlock(markdown) : markdown;
  const headings = ['【UI模式补充】', '【角色模式补充】', '【动作模式补充】', '【输出】'];
  const positions = headings.map((heading) => ({ heading, index: text.indexOf(heading) }));
  const result: Record<string, string> = {};
  const first = positions.find((x) => x.index >= 0)?.index ?? -1;
  result['common'] = first >= 0 ? text.slice(0, first).trim() : text.trim();
  for (let i = 0; i < positions.length; i++) {
    const current = positions[i];
    if (!current || current.index < 0) continue;
    const next = positions.slice(i + 1).find((x) => x.index >= 0);
    result[current.heading] = text
      .slice(current.index + current.heading.length, next?.index ?? text.length)
      .trim();
  }
  return result;
}

export function generatePromptForMode(markdown: string, mode: string): string {
  const sections = extractGenerateSections(markdown);
  const modeSection =
    mode === 'character_sheet'
      ? sections['【角色模式补充】']
      : mode === 'action_keyposes'
        ? sections['【动作模式补充】']
        : sections['【UI模式补充】'];
  return [sections['common'], modeSection, sections['【输出】']]
    .filter(Boolean)
    .join(String.fromCharCode(10, 10));
}

export function promptVariablesForMode(stage: PromptStageId, mode: string): PromptVariable[] {
  if (stage !== 'generate') return PROMPT_VARIABLES[stage];
  const common = ['GEN_MODE', 'ART_STYLE', 'CHARACTER_BRIEF', 'COLOR_PALETTE', 'CANVAS_RATIO', 'RESOLUTION'];
  const specific =
    mode === 'character_sheet'
      ? ['PROPORTION']
      : mode === 'action_keyposes'
        ? ['ACTION_NAME', 'ACTION_TYPE', 'TIMING', 'LOOP', 'ROOT_MOTION', 'KEY_POSE_COUNT', 'CHARACTER_REF']
        : ['UI_TYPE'];
  const allow = new Set([...common, ...specific]);
  return PROMPT_VARIABLES.generate.filter((v) => allow.has(v.key));
}

function stripMarkdown(markdown: string): string {
  return markdown
    .replace(/^#.*$/gm, '')
    .replace(/^\\s*>.*$/gm, '')
    .replace(/```[\\s\\S]*?```/g, '')
    .trim();
}

function parseGlobal(markdown: string): string {
  return firstFencedBlock(markdown);
}

function extractEnginePrompt(markdown: string): string {
  // These docs place the target-specific rule block under a section heading;
  // the first fenced block is not necessarily the target-specific one.
  const match = markdown.match(
    /^##\s+你把这段替换进 System[^\n]*\n[\s\S]*?^```(?:text|prompt)?\s*\n([\s\S]*?)^```/m,
  );
  if (match?.[1]) return match[1].trim();
  // Fallback for documents that directly contain a single engine-mapping block.
  return firstFencedBlock(markdown);
}

export const PROMPT_BUNDLE: PromptBundle = (() => {
  const globalMd = globalPromptMd;
  const generateMd = generatePromptMd;
  const parseMd = parsePromptMd;
  const codegenMd = codegenPromptMd;

  return {
    globalPrefix: parseGlobal(globalMd),
    stages: {
      generate: {
        id: 'generate',
        title: '阶段 1 · 生图',
        description: '生成可切分、可绑定、可代码化的素材图。生图模型只出图，不输出 JSON。',
        sourcePath: 'docs/prompts/01-generate.md',
        source: firstFencedBlock(generateMd),
      },
      parse: {
        id: 'parse',
        title: '阶段 2 · 解析 IR',
        description: 'UI / 角色 / 动作共用统一 IR 信封。输入资产，由多模态模型输出严格 JSON。',
        sourcePath: 'docs/prompts/02-parse.md',
        source: fencedSection(parseMd, 'System') || stripMarkdown(parseMd),
      },
      codegen: {
        id: 'codegen',
        title: '阶段 3 · 代码生成',
        description: '只读 IR 与用户选区，不读原图；缺字段写 TODO，不臆造数值。',
        sourcePath: 'docs/prompts/03-codegen.md',
        source: fencedSection(codegenMd, 'System') || stripMarkdown(codegenMd),
      },
    },
    enginePrompts: {
      unity_ugui: extractEnginePrompt(unityPromptMd),
      unity_animator: extractEnginePrompt(unityPromptMd),
      unreal_umg: extractEnginePrompt(unrealPromptMd),
      unreal_animbp: extractEnginePrompt(unrealPromptMd),
    },
    userTemplate: fencedSection(parseMd, 'User 调用模板'),
  };
})();

export const ENGINE_OPTIONS: Array<{ value: TargetStack; label: string }> = [
  { value: 'unity_ugui', label: 'Unity UGUI' },
  { value: 'unity_animator', label: 'Unity Animator' },
  { value: 'unreal_umg', label: 'Unreal UMG' },
  { value: 'unreal_animbp', label: 'Unreal AnimBP' },
];

export const PROMPT_VARIABLES: Record<PromptStageId, PromptVariable[]> = {
  generate: [
    {
      key: 'GEN_MODE',
      label: '生成模式',
      placeholder: '',
      required: true,
      options: [
        { value: 'game_ui', label: '游戏 UI' },
        { value: 'character_sheet', label: '角色部件图' },
        { value: 'action_keyposes', label: '动作关键姿势' },
      ],
    },
    {
      key: 'ART_STYLE',
      label: '美术风格',
      placeholder: '例如：stylized fantasy mobile game',
      required: true,
    },
    {
      key: 'CHARACTER_BRIEF',
      label: '角色 / 内容设定',
      placeholder: '描述角色、主题或素材内容',
      required: false,
    },
    { key: 'COLOR_PALETTE', label: '配色', placeholder: '例如：forest green, warm gold', required: false },
    { key: 'CANVAS_RATIO', label: '画布比例', placeholder: '例如：9:16', required: true },
    { key: 'RESOLUTION', label: '分辨率', placeholder: '例如：1024x1792', required: true },
    { key: 'UI_TYPE', label: 'UI 类型', placeholder: 'HUD / popup / inventory / shop', required: false },
    { key: 'PROPORTION', label: '角色比例', placeholder: '例如：5-head chibi', required: false },
    { key: 'ACTION_NAME', label: '动作名', placeholder: '例如：heavy slash', required: false },
    { key: 'ACTION_TYPE', label: '动作类型', placeholder: 'idle / walk / attack_heavy', required: false },
    { key: 'TIMING', label: '动作节奏', placeholder: '例如：windup 0.2s, hit 0.1s', required: false },
    {
      key: 'LOOP',
      label: '循环',
      placeholder: 'loop / once',
      required: false,
      options: [
        { value: 'loop', label: '循环' },
        { value: 'once', label: '单次' },
      ],
    },
    {
      key: 'ROOT_MOTION',
      label: '根运动',
      placeholder: 'in_place / root_motion',
      required: false,
      options: [
        { value: 'in_place', label: '原地' },
        { value: 'root_motion', label: '根运动' },
      ],
    },
    { key: 'KEY_POSE_COUNT', label: '关键姿势数', placeholder: '例如：5', required: false },
    { key: 'CHARACTER_REF', label: '角色参考', placeholder: '保持与参考角色一致的外观', required: false },
  ],
  parse: [
    {
      key: 'TASK_TYPE',
      label: '任务类型',
      placeholder: '',
      required: true,
      options: [
        { value: 'ui', label: '游戏 UI' },
        { value: 'character', label: '角色部件' },
        { value: 'action', label: '动作姿势' },
      ],
    },
    {
      key: 'INPUT_DESCRIPTION',
      label: '输入说明',
      placeholder: '描述输入图、角色设定或关键姿势',
      required: true,
    },
    {
      key: 'EXTRA_REQUIREMENTS',
      label: '额外要求',
      placeholder: '例如：移动端 HUD；角色需换装；动作需连招窗口',
      required: false,
    },
  ],
  codegen: [
    { key: 'TARGET_STACK', label: '目标技术栈', placeholder: '', required: true, options: ENGINE_OPTIONS },
    {
      key: 'SELECTED_IDS',
      label: '选中 layer IDs',
      placeholder: '逗号分隔；留空表示生成全部',
      required: false,
    },
    {
      key: 'USER_REQUIREMENTS',
      label: '生成要求',
      placeholder: '例如：输出可直接编译的 C#，资源路径使用占位符',
      required: false,
    },
  ],
};

export const STAGE_SYSTEM_TEXT: Record<PromptStageId, string> = {
  generate:
    '你是游戏资产生图提示词组装器。根据用户变量，输出一段可直接提交给生图模型的提示词。生图模型只出图、不输出 JSON。保留可切分、边界清晰、部件分离等约束。',
  parse:
    '你是游戏开发工作台资产解析引擎。根据 task_type 解析输入，输出统一 IR JSON。只输出严格 JSON，不得输出解释。像素 mask 由外部分割模型完成。',
  codegen:
    '你是游戏资产代码生成器。只使用 IR 中存在的节点、动作和字段；不臆造；缺失字段生成 TODO。按 selected_ids 做子树过滤。只输出严格 JSON：{"files":[{"path":"","content":""}],"assets":[],"components":[],"todos":[]}。',
};

export function renderPromptTemplate(source: string, values: Record<string, string>): string {
  return source.replace(/\{\{([A-Z][A-Z0-9_]*)\}\}/g, (_all, key: string) => values[key] ?? `{{${key}}}`);
}

export function missingPromptVariables(stage: PromptStageId, values: Record<string, string>): string[] {
  return PROMPT_VARIABLES[stage].filter((v) => v.required && !(values[v.key] ?? '').trim()).map((v) => v.key);
}
