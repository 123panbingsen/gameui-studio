/**
 * AI 生成素材弹窗 — OpenAI 兼容生图服务（用户自配 baseURL / apiKey / model）
 * 生成结果可直接入库（资源面板）或入库并落到画布。
 */
import type { EditorStore } from './store';
import { generateImages, loadAiConfig, saveAiConfig, clearAiConfig } from '../ai/index';
import type { AiConfig, GeneratedImage } from '../ai/index';
import { toast } from './dialogs';
import { t } from '../i18n/index';

const SIZE_PRESETS = ['1024x1024', '1024x1536', '1536x1024', '768x1344', '1344x768'];

export interface AiModalOptions {
  /** 预填提示词（与提示词工作台打通） */
  prompt?: string;
}

export function openAiImageModal(store: EditorStore, modalRoot: HTMLElement, opts: AiModalOptions = {}): void {
  modalRoot.innerHTML = '';
  modalRoot.classList.add('open');

  const cfg: AiConfig = loadAiConfig() ?? { baseURL: '', apiKey: '', model: '' };
  let results: GeneratedImage[] = [];
  let busy = false;

  const m = document.createElement('div');
  m.className = 'modal wide ai-gen-modal';
  m.innerHTML = `
    <div class="modal-head">
      <span>✦ ${t('ai.gen.title')}</span>
      <button class="mini" data-close aria-label="${t('common.close')}">✕</button>
    </div>
    <div class="modal-body ai-gen-body">
      <div class="ai-gen-left">
        <div class="group">${t('ai.gen.settings')}</div>
        <div class="row"><label>${t('ai.gen.baseURL')}</label><input type="text" data-cfg="baseURL" value="${escAttr(cfg.baseURL)}" placeholder="https://ark.cn-beijing.volces.com/api/v3"></div>
        <div class="row"><label>${t('ai.gen.apiKey')}</label><input type="password" data-cfg="apiKey" value="${escAttr(cfg.apiKey)}" placeholder="sk-…"></div>
        <div class="row"><label>${t('ai.gen.model')}</label><input type="text" data-cfg="model" value="${escAttr(cfg.model)}" placeholder="doubao-seedream-4-0 / gpt-image-1 …"></div>
        <div class="row ai-gen-cfg-actions">
          <button class="tb" data-save-cfg>${t('ai.gen.save')}</button>
          <button class="tb" data-clear-cfg>${t('ai.gen.clearCfg')}</button>
        </div>
        <div class="ai-gen-hint">${t('ai.gen.hint')}</div>

        <div class="group">${t('ai.gen.run')}</div>
        <div class="row ai-gen-prompt-row"><textarea data-prompt rows="4" placeholder="${t('ai.gen.promptPh')}">${escText(opts.prompt ?? '')}</textarea></div>
        <div class="row ai-gen-params">
          <label>${t('ai.gen.size')}</label>
          <select data-size>${SIZE_PRESETS.map((s) => `<option value="${s}" ${s === '1024x1024' ? 'selected' : ''}>${s}</option>`).join('')}</select>
          <label>${t('ai.gen.n')}</label>
          <select data-n>${[1, 2, 3, 4].map((n) => `<option value="${n}" ${n === 1 ? 'selected' : ''}>${n}</option>`).join('')}</select>
        </div>
        <div class="row"><button class="tb primary" data-run>${t('ai.gen.run')}</button></div>
      </div>
      <div class="ai-gen-right">
        <div class="group">${t('ai.gen.results')}</div>
        <div class="ai-gen-results" data-results><div class="empty">${t('ai.gen.empty')}</div></div>
      </div>
    </div>
    <div class="modal-foot">
      <button class="tb" data-all-assets>${t('ai.gen.allToAssets')}</button>
      <button class="tb" data-close>${t('common.close')}</button>
    </div>`;
  modalRoot.appendChild(m);

  const close = (): void => {
    modalRoot.classList.remove('open');
    modalRoot.innerHTML = '';
  };
  m.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));

  const readCfg = (): AiConfig => ({
    baseURL: (m.querySelector('[data-cfg="baseURL"]') as HTMLInputElement).value.trim(),
    apiKey: (m.querySelector('[data-cfg="apiKey"]') as HTMLInputElement).value.trim(),
    model: (m.querySelector('[data-cfg="model"]') as HTMLInputElement).value.trim(),
  });

  m.querySelector('[data-save-cfg]')?.addEventListener('click', () => {
    saveAiConfig(readCfg());
    toast(t('ai.gen.cfgSaved'));
  });
  m.querySelector('[data-clear-cfg]')?.addEventListener('click', () => {
    clearAiConfig();
    (m.querySelector('[data-cfg="baseURL"]') as HTMLInputElement).value = '';
    (m.querySelector('[data-cfg="apiKey"]') as HTMLInputElement).value = '';
    (m.querySelector('[data-cfg="model"]') as HTMLInputElement).value = '';
    toast(t('ai.gen.cfgCleared'));
  });

  const paintResults = (): void => {
    const grid = m.querySelector('[data-results]') as HTMLElement;
    grid.innerHTML = '';
    if (results.length === 0) {
      grid.innerHTML = `<div class="empty">${t('ai.gen.empty')}</div>`;
      return;
    }
    results.forEach((img, i) => {
      const card = document.createElement('div');
      card.className = 'ai-gen-card';
      const im = document.createElement('img');
      im.src = img.dataUrl;
      im.alt = img.name;
      card.appendChild(im);
      const acts = document.createElement('div');
      acts.className = 'ai-gen-card-acts';
      const b1 = document.createElement('button');
      b1.className = 'tb';
      b1.textContent = t('ai.gen.toAssets');
      b1.addEventListener('click', () => {
        store.addAssets([{ name: img.name, src: img.dataUrl }]);
        toast(`${t('ai.gen.toAssets')}：${img.name}`);
      });
      const b2 = document.createElement('button');
      b2.className = 'tb primary';
      b2.textContent = t('ai.gen.toCanvas');
      b2.addEventListener('click', () => {
        const created = store.addAssets([{ name: img.name, src: img.dataUrl }]);
        const p = store.page;
        const size = Math.min(360, Math.round(p.w * 0.6));
        created.forEach((a) => {
          store.addElement(
            'image',
            {
              x: Math.round((p.w - size) / 2) + i * 24,
              y: Math.round((p.h - size) / 2) + i * 24,
              w: size,
              h: size,
            },
            { name: a.name, src: a.src ?? '', fit: 'contain' },
          );
        });
        toast(`${t('ai.gen.toCanvas')}：${img.name}`);
      });
      acts.append(b1, b2);
      card.appendChild(acts);
      grid.appendChild(card);
    });
  };

  m.querySelector('[data-run]')?.addEventListener('click', async () => {
    if (busy) return;
    const c = readCfg();
    const promptEl = m.querySelector('[data-prompt]') as HTMLTextAreaElement;
    const prompt = promptEl.value.trim();
    if (!c.baseURL || !c.apiKey || !c.model) {
      toast(t('ai.gen.needCfg'));
      return;
    }
    if (!prompt) {
      toast(t('ai.gen.needPrompt'));
      return;
    }
    busy = true;
    const runBtn = m.querySelector('[data-run]') as HTMLButtonElement;
    runBtn.disabled = true;
    const n = Number((m.querySelector('[data-n]') as HTMLSelectElement).value) || 1;
    const size = (m.querySelector('[data-size]') as HTMLSelectElement).value;
    const grid = m.querySelector('[data-results]') as HTMLElement;
    grid.innerHTML = `<div class="empty">${t('ai.gen.running')}</div>`;
    try {
      results = await generateImages(c, { prompt, n, size });
      paintResults();
      toast(`${t('ai.gen.done')}：${results.length}`);
    } catch (err) {
      results = [];
      grid.innerHTML = `<div class="empty ai-gen-error">${escText(err instanceof Error ? err.message : String(err))}</div>`;
    } finally {
      busy = false;
      runBtn.disabled = false;
    }
  });

  m.querySelector('[data-all-assets]')?.addEventListener('click', () => {
    if (results.length === 0) return;
    store.addAssets(results.map((r) => ({ name: r.name, src: r.dataUrl })));
    toast(`${t('ai.gen.toAssets')} × ${results.length}`);
  });

  modalRoot.addEventListener('click', (e) => {
    if (e.target === modalRoot) close();
  }, { once: true });

  paintResults();
}

/* ── 工具 ── */
function escAttr(s: string): string {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
}

function escText(s: string): string {
  return String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c] as string);
}
