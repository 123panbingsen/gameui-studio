import {
  PROMPT_BUNDLE,
  generatePromptForMode,
  promptVariablesForMode,
  missingPromptVariables,
  renderPromptTemplate,
} from './prompt-workbench';
import type { PromptStageId } from './prompt-workbench';
import type { TargetStack } from '../ir/types';
import { copyText, toast } from './dialogs';

export interface PromptParts {
  system: string;
  user: string;
  missing: string[];
}

/** 纯构建器：system/user 分离，生成生图阶段不强行套 JSON 约束。 */
export function buildPromptParts(
  stage: PromptStageId,
  values: Record<string, string>,
  irText = '',
  target: TargetStack = 'unity_ugui',
): PromptParts {
  const missing = missingPromptVariables(stage, values);
  if (stage === 'generate') {
    const source = generatePromptForMode(
      PROMPT_BUNDLE.stages.generate.source,
      values['GEN_MODE'] || 'game_ui',
    );
    return { system: '', user: renderPromptTemplate(source, values), missing };
  }
  if (stage === 'parse') {
    const system = [PROMPT_BUNDLE.globalPrefix, PROMPT_BUNDLE.stages.parse.source]
      .filter(Boolean)
      .join('\n\n');
    const taskType = values['TASK_TYPE'] || 'ui';
    const description = values['INPUT_DESCRIPTION'] || '[请描述输入图片/角色图/关键姿势图]';
    const extra = values['EXTRA_REQUIREMENTS'] || '无';
    const user = [
      `task_type=${taskType}`,
      `输入说明：${description}`,
      `额外要求：${extra}`,
      '请按 System 规则输出统一 IR JSON，只输出 JSON。',
    ].join('\n');
    return { system, user, missing };
  }

  const effectiveTarget = (values['TARGET_STACK'] as TargetStack | undefined) ?? target;
  const engineText = PROMPT_BUNDLE.enginePrompts[effectiveTarget] ?? '';
  const system = [PROMPT_BUNDLE.globalPrefix, PROMPT_BUNDLE.stages.codegen.source, engineText]
    .filter(Boolean)
    .join('\n\n');
  const selectedIds = (values['SELECTED_IDS'] || '').trim();
  const selectedLine = selectedIds
    ? `selected_ids=[${selectedIds
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean)
        .map((x) => JSON.stringify(x))
        .join(', ')}]`
    : 'selected_ids=[] (生成全部 IR 节点)';
  const user = [
    `target_stack=${target}`,
    selectedLine,
    `用户要求=${values['USER_REQUIREMENTS'] || '无'}`,
    'IR JSON：',
    irText || '[请粘贴通过 validateIr() 的 IR JSON]',
  ].join('\n');
  return { system, user, missing };
}

export interface PromptWorkbenchOptions {
  /** 当前画布 IR JSON，用作 codegen 默认输入 */
  getIrJson?: () => string;
  /** 生图阶段直连 AI 生成弹窗：携带拼装好的 Image Prompt */
  onSendToGenerate?: (prompt: string) => void;
}

export function openPromptWorkbench(modalRoot: HTMLElement, options: PromptWorkbenchOptions = {}): void {
  let stage: PromptStageId = 'generate';
  let target: TargetStack = 'unity_ugui';
  let previewTab: 'system' | 'user' = 'user';
  const values: Record<string, string> = { GEN_MODE: 'game_ui', TASK_TYPE: 'ui', TARGET_STACK: 'unity_ugui' };
  let irText = options.getIrJson?.() ?? '';
  values['TARGET_STACK'] = 'unity_ugui';
  let attachedImage = '';

  modalRoot.innerHTML = '';
  modalRoot.classList.add('open');
  const modal = document.createElement('div');
  modal.className = 'modal prompt-modal';
  modal.innerHTML = `
    <div class="modal-head">
      <div class="pw-heading"><span>提示词工作台</span><span class="pw-subtitle">三阶段独立构建 · System / User 分离</span></div>
      <button class="mini" data-close aria-label="关闭">✕</button>
    </div>
    <div class="pw-stagebar" role="tablist"></div>
    <div class="pw-content">
      <aside class="pw-inputs">
        <div class="pw-input-head"><span class="pw-section-title">输入参数</span><button class="tb small" data-fill-demo>填入示例</button></div>
        <div class="pw-fields"></div>
        <div class="pw-attachment" hidden>
          <label class="pw-file-label">附加参考图文件名（不会上传）<input type="file" accept="image/*" data-image hidden></label>
          <span data-image-name>未选择</span>
        </div>
        <div class="pw-ir-input" hidden>
          <label class="pw-field-label" for="pw-ir">IR JSON</label>
          <textarea id="pw-ir" spellcheck="false" placeholder="粘贴校验通过的 IR JSON…"></textarea>
        </div>
      </aside>
      <section class="pw-preview">
        <div class="pw-preview-head">
          <div class="pw-tabs" role="tablist">
            <button class="pw-tab" data-tab="system">System</button>
            <button class="pw-tab active" data-tab="user">User / Image Prompt</button>
          </div>
          <button class="tb small" data-copy>复制当前页</button>
        </div>
        <div class="pw-stage-note"></div>
        <pre class="pw-output" tabindex="0"></pre>
        <div class="pw-footer"><span data-missing></span><span>严格分离，不会把 System 与 User 混在一起</span></div>
      </section>
    </div>
    <div class="modal-foot">
      <button class="tb" data-copy-system>复制 System</button>
      <button class="tb" data-copy-user>复制 User Prompt</button>
      <button class="tb" data-download>下载 .txt</button>
      <button class="tb primary" data-send-gen hidden>发送到 AI 生图 →</button>
      <button class="tb" data-close>关闭</button>
    </div>`;
  modalRoot.appendChild(modal);

  const stagebar = modal.querySelector('.pw-stagebar') as HTMLElement;
  const fieldsEl = modal.querySelector('.pw-fields') as HTMLElement;
  const systemTab = modal.querySelector('[data-tab="system"]') as HTMLButtonElement;
  const userTab = modal.querySelector('[data-tab="user"]') as HTMLButtonElement;
  const output = modal.querySelector('.pw-output') as HTMLElement;
  const note = modal.querySelector('.pw-stage-note') as HTMLElement;
  const missingEl = modal.querySelector('[data-missing]') as HTMLElement;
  const imageWrap = modal.querySelector('.pw-attachment') as HTMLElement;
  const imageInput = modal.querySelector('[data-image]') as HTMLInputElement;
  const imageName = modal.querySelector('[data-image-name]') as HTMLElement;
  const irWrap = modal.querySelector('.pw-ir-input') as HTMLElement;
  const irInput = modal.querySelector('#pw-ir') as HTMLTextAreaElement;
  irInput.value = irText;

  const stages: PromptStageId[] = ['generate', 'parse', 'codegen'];
  const renderTabs = (): void => {
    stagebar.innerHTML = '';
    for (const id of stages) {
      const b = document.createElement('button');
      b.className = 'pw-stage' + (id === stage ? ' active' : '');
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(id === stage));
      b.textContent = PROMPT_BUNDLE.stages[id].title;
      b.addEventListener('click', () => {
        stage = id;
        renderTabs();
        renderFields();
        renderPreview();
      });
      stagebar.appendChild(b);
    }
  };

  const renderFields = (): void => {
    fieldsEl.innerHTML = '';
    const mode = values['GEN_MODE'] || 'game_ui';
    const defs = promptVariablesForMode(stage, mode);
    for (const def of defs) {
      const wrap = document.createElement('div');
      wrap.className = 'pw-field';
      const label = document.createElement('label');
      label.className = 'pw-field-label';
      label.textContent = def.label + (def.required ? ' *' : '');
      label.htmlFor = `pw-${def.key}`;
      let input: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
      if (def.options) {
        const select = document.createElement('select');
        for (const item of def.options) {
          const option = document.createElement('option');
          option.value = item.value;
          option.textContent = item.label;
          select.appendChild(option);
        }
        input = select;
      } else if (
        def.key === 'EXTRA_REQUIREMENTS' ||
        def.key === 'USER_REQUIREMENTS' ||
        def.key === 'INPUT_DESCRIPTION'
      ) {
        input = document.createElement('textarea');
      } else {
        input = document.createElement('input');
        input.type = 'text';
      }
      input.id = `pw-${def.key}`;
      if (input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement)
        input.placeholder = def.placeholder;
      input.value = values[def.key] ?? def.options?.[0]?.value ?? '';
      values[def.key] = input.value;
      input.addEventListener('input', () => {
        values[def.key] = input.value;
        if (def.key === 'GEN_MODE') renderFields();
        renderPreview();
      });
      input.addEventListener('change', () => {
        values[def.key] = input.value;
        if (def.key === 'GEN_MODE') renderFields();
        renderPreview();
      });
      wrap.append(label, input);
      fieldsEl.appendChild(wrap);
    }
    imageWrap.hidden = stage !== 'parse';
    irWrap.hidden = stage !== 'codegen';
    fieldsEl.hidden = stage === 'codegen';
    if (stage === 'codegen') {
      fieldsEl.hidden = false;
      const hint = document.createElement('div');
      hint.className = 'pw-help';
      hint.textContent = '代码生成只读取 IR 与选区；不读取原图。';
      fieldsEl.appendChild(hint);
      if (!irInput.value && options.getIrJson) irInput.value = options.getIrJson();
      irText = irInput.value;
    }
  };

  const renderPreview = (): void => {
    target = (values['TARGET_STACK'] as TargetStack | undefined) ?? 'unity_ugui';
    irText = irInput.value;
    const parts = buildPromptParts(stage, values, irText, target);
    if (!parts.system && previewTab === 'system') previewTab = 'user';
    const activeText = previewTab === 'system' ? parts.system : parts.user;
    output.textContent = activeText;
    systemTab.textContent = `System${parts.system ? '' : '（生图阶段不适用）'}`;
    userTab.textContent = stage === 'generate' ? 'Image Prompt' : 'User Prompt';
    systemTab.disabled = !parts.system;
    systemTab.classList.toggle('active', previewTab === 'system');
    userTab.classList.toggle('active', previewTab === 'user');
    note.textContent = PROMPT_BUNDLE.stages[stage].description;
    missingEl.textContent = parts.missing.length ? `必填未填：${parts.missing.join('、')}` : '必填项已齐';
    missingEl.classList.toggle('has-missing', parts.missing.length > 0);
    sendGenBtn.hidden = stage !== 'generate' || !options.onSendToGenerate;
  };

  const sendGenBtn = modal.querySelector('[data-send-gen]') as HTMLButtonElement;
  sendGenBtn.addEventListener('click', () => {
    const parts = buildPromptParts(stage, values, irInput.value, target);
    if (stage !== 'generate' || !parts.user.trim()) return;
    options.onSendToGenerate?.(parts.user);
  });

  renderTabs();
  renderFields();
  renderPreview();

  systemTab.addEventListener('click', () => {
    previewTab = 'system';
    renderPreview();
  });
  userTab.addEventListener('click', () => {
    previewTab = 'user';
    renderPreview();
  });
  irInput.addEventListener('input', renderPreview);
  imageInput.addEventListener('change', () => {
    attachedImage = imageInput.files?.[0]?.name ?? '';
    imageName.textContent = attachedImage || '未选择';
    if (attachedImage)
      values['INPUT_DESCRIPTION'] =
        `${values['INPUT_DESCRIPTION'] || '解析输入图片'}\n[附加图片：${attachedImage}]`;
    renderPreview();
  });
  modal.querySelector('[data-fill-demo]')?.addEventListener('click', () => {
    const defaults: Record<PromptStageId, Record<string, string>> = {
      generate: {
        GEN_MODE: 'game_ui',
        ART_STYLE: 'stylized dark fantasy mobile game',
        CHARACTER_BRIEF: '游戏主界面，包含状态栏、英雄卡片、三项功能入口和开始按钮',
        COLOR_PALETTE: 'forest green, charcoal, soft mint',
        CANVAS_RATIO: '9:16',
        RESOLUTION: '1024x1792',
        UI_TYPE: 'main menu',
        PROPORTION: '5-head stylized',
        ACTION_NAME: 'idle',
        ACTION_TYPE: 'idle',
        TIMING: 'calm',
        LOOP: 'loop',
        ROOT_MOTION: 'in_place',
        KEY_POSE_COUNT: '5',
        CHARACTER_REF: '保持角色外观一致',
      },
      parse: {
        TASK_TYPE: 'ui',
        INPUT_DESCRIPTION:
          '移动端游戏主界面，竖屏，包含顶部状态栏、标题、主视觉卡片、三张功能卡和底部主按钮。',
        EXTRA_REQUIREMENTS: '所有可点击控件单独成层；文本独立为 text 层。',
      },
      codegen: {
        TARGET_STACK: target,
        SELECTED_IDS: '',
        USER_REQUIREMENTS: '输出清晰可维护的工程代码；所有缺失资源引用用 TODO 标注。',
      },
    };
    Object.assign(values, defaults[stage]);
    if (stage === 'codegen' && !irInput.value) irInput.value = options.getIrJson?.() ?? '';
    renderFields();
    renderPreview();
  });

  modal.querySelector('[data-copy]')?.addEventListener('click', async () => {
    const ok = await copyText(output.textContent ?? '');
    toast(ok ? '已复制当前 Prompt' : '复制失败：浏览器拒绝剪贴板权限');
  });
  modal.querySelector('[data-copy-system]')?.addEventListener('click', async () => {
    const parts = buildPromptParts(stage, values, irInput.value, target);
    if (!parts.system) return toast('生图阶段没有 System Prompt，请复制 Image Prompt');
    const ok = await copyText(parts.system);
    toast(ok ? 'System Prompt 已复制' : '复制失败');
  });
  modal.querySelector('[data-copy-user]')?.addEventListener('click', async () => {
    const parts = buildPromptParts(stage, values, irInput.value, target);
    const ok = await copyText(parts.user);
    toast(ok ? `${stage === 'generate' ? 'Image' : 'User'} Prompt 已复制` : '复制失败');
  });
  modal.querySelector('[data-download]')?.addEventListener('click', () => {
    const parts = buildPromptParts(stage, values, irInput.value, target);
    const text =
      stage === 'generate'
        ? `# IMAGE PROMPT\n\n${parts.user}\n`
        : `# SYSTEM PROMPT\n\n${parts.system}\n\n# USER PROMPT\n\n${parts.user}\n`;
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `gameui-${stage}-prompt.txt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });

  const close = (): void => {
    modalRoot.classList.remove('open');
    modalRoot.innerHTML = '';
  };
  modal.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
}
