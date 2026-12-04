/**
 * 资产管线弹窗 — 画布 ⇄ IR ⇄ 目标栈代码
 * 让用户能在编辑器里直接走完「解析 → 校验 → 代码生成」，不必离开 UI。
 */
import type { EditorStore } from './store';
import { pageToIr } from '../ir/from-canvas';
import { irToPage } from '../ir/to-canvas';
import { validateIr } from '../ir/validate';
import { emitCode, SUPPORTED_TARGETS } from '../ir/emit';
import type { IrDoc, TargetStack } from '../ir/types';
import { toast, download, copyText } from './dialogs';
import { buildPromptParts } from './prompt-modal';

const TARGET_LABEL: Record<string, string> = {
  unity_ugui: 'Unity uGUI',
  unity_animator: 'Unity Animator',
  unreal_umg: 'Unreal UMG',
  unreal_animbp: 'Unreal AnimBP',
};

export function openIrModal(store: EditorStore, modalRoot: HTMLElement): void {
  modalRoot.innerHTML = '';
  modalRoot.classList.add('open');

  const ir = pageToIr(store.page, store.ids);
  const check = validateIr(ir);

  const m = document.createElement('div');
  m.className = 'modal wide';
  m.innerHTML = `
    <div class="modal-head">
      <span>资产管线 · 当前页 → IR → 代码</span>
      <button class="mini" data-close>✕</button>
    </div>
    <div class="modal-body ir-body">
      <div class="ir-left">
        <div class="ir-stat">
          <span class="chip">${ir.task_type}</span>
          <span class="chip">${ir.layers.length} 层</span>
          <span class="chip">${ir.actions.length} 动作</span>
          <span class="chip ${check.ok ? 'ok' : 'bad'}">${check.ok ? '校验通过' : `${check.issues.length} 个问题`}</span>
        </div>
        <div class="ir-issues"></div>
        <div class="ir-targets"></div>
      </div>
      <div class="ir-right">
        <pre class="ir-output"></pre>
      </div>
    </div>
    <div class="modal-foot">
      <button class="tb" data-copy-ir>复制 IR</button>
      <button class="tb" data-copy-prompt>复制代码生成提示词</button>
      <button class="tb" data-dl-ir>下载 IR JSON</button>
      <button class="tb" data-import-ir>把 IR 导回画布</button>
      <button class="tb" data-close>关闭</button>
    </div>`;
  modalRoot.appendChild(m);

  const issuesEl = m.querySelector('.ir-issues') as HTMLElement;
  const targetsEl = m.querySelector('.ir-targets') as HTMLElement;
  const outputEl = m.querySelector('.ir-output') as HTMLElement;

  if (check.issues.length === 0) {
    issuesEl.innerHTML = `<div class="ir-ok">无问题：字段完整、命名合规、坐标未越界、父子关系无环。</div>`;
  } else {
    issuesEl.innerHTML = check.issues
      .slice(0, 30)
      .map(
        (i) =>
          `<div class="ir-issue"><code>${i.code}</code><span class="p">${escapeHtml(i.path)}</span><span>${escapeHtml(i.message)}</span></div>`,
      )
      .join('');
  }

  outputEl.textContent = JSON.stringify(ir, null, 2);

  let currentTarget: TargetStack = SUPPORTED_TARGETS[0] ?? 'unity_ugui';

  const paintTarget = (t: TargetStack): void => {
    currentTarget = t;
    const r = emitCode(ir, t);
    const head = `// ${TARGET_LABEL[t] ?? t}\n// files=${r.files.length} assets=${r.assets.length} todos=${r.todos.length}\n\n`;
    const files = r.files.map((f) => `/* ===== ${f.path} ===== */\n${f.content}`).join('\n\n');
    const todos = r.todos.length
      ? `\n\n/* ===== TODOs (${r.todos.length}) ===== */\n` + r.todos.map((x) => `// ${x}`).join('\n')
      : '';
    outputEl.textContent = head + files + todos;
    targetsEl.querySelectorAll('.ir-target').forEach((b) => {
      b.classList.toggle('on', (b as HTMLElement).dataset['target'] === t);
    });
  };

  for (const t of SUPPORTED_TARGETS) {
    const b = document.createElement('button');
    b.className = 'ir-target';
    b.dataset['target'] = t;
    b.textContent = TARGET_LABEL[t] ?? t;
    b.addEventListener('click', () => paintTarget(t));
    targetsEl.appendChild(b);
  }
  const irBtn = document.createElement('button');
  irBtn.className = 'ir-target';
  irBtn.textContent = 'IR 原文';
  irBtn.addEventListener('click', () => {
    outputEl.textContent = JSON.stringify(ir, null, 2);
    targetsEl.querySelectorAll('.ir-target').forEach((b) => b.classList.remove('on'));
  });
  targetsEl.appendChild(irBtn);

  const close = (): void => {
    modalRoot.classList.remove('open');
    modalRoot.innerHTML = '';
  };
  m.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));

  m.querySelector('[data-copy-ir]')?.addEventListener('click', async () => {
    const ok = await copyText(outputEl.textContent ?? '');
    toast(ok ? '已复制到剪贴板' : '复制失败：浏览器拒绝剪贴板权限');
  });

  m.querySelector('[data-dl-ir]')?.addEventListener('click', () => {
    download(`ir-${store.page.name}.json`, JSON.stringify(ir, null, 2));
    toast('已下载 IR JSON');
  });

  m.querySelector('[data-copy-prompt]')?.addEventListener('click', async () => {
    // 把当前 IR 直接拼进代码生成阶段提示词：画布 → IR → 提示词，一步到位
    const parts = buildPromptParts(
      'codegen',
      { TARGET_STACK: currentTarget },
      JSON.stringify(ir, null, 2),
      currentTarget,
    );
    const text = [`# System`, parts.system, '', `# User`, parts.user].join('\n');
    const ok = await copyText(text);
    toast(
      ok
        ? `已复制 ${TARGET_LABEL[currentTarget] ?? currentTarget} 代码生成提示词`
        : '复制失败：浏览器拒绝剪贴板权限',
    );
  });

  m.querySelector('[data-import-ir]')?.addEventListener('click', () => {
    // 把当前 IR 反向灌回画布（等同重解析一次，用于验证往返一致性）
    const page = irToPage(ir, store.ids, store.page.name);
    store.replacePage(store.currentPageId, page);
    close();
    toast(`已用 IR 重建画布：${page.elements.length} 元素`);
  });

  // 默认展示第一个目标
  const first = SUPPORTED_TARGETS[0];
  if (first) paintTarget(first);
}

function escapeHtml(s: string): string {
  return s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string,
  );
}

/** 供外部复用：从 IR JSON 文本导入画布 */
export function importIrToCanvas(store: EditorStore, raw: string): boolean {
  try {
    const parsed: unknown = JSON.parse(raw);
    const check = validateIr(parsed);
    if (!check.ok) return false;
    const page = irToPage(parsed as IrDoc, store.ids, store.page.name);
    store.replacePage(store.currentPageId, page);
    return true;
  } catch {
    return false;
  }
}
