/**
 * 弹窗与提示 — 导出（预览+复制+下载）、toast、AI 面板逻辑
 */
import type { EditorStore } from './store';
import { getExporters, runExporter } from '../exporters/index';
import type { ExportContext } from '../exporters/base';
import { exportAssetFiles, buildAtlas, createBrowserAssetIO } from '../exporters/assets';
import { collectImageAssets, buildAssetManifest, assetFileName } from '../core/assets';
import { createZip, safeName } from '../core/zip';
import type { ExportResult } from '../exporters/base';
import { t } from '../i18n/index';

export function downloadBytes(filename: string, bytes: Uint8Array): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes as unknown as BlobPart], { type: 'application/zip' }));
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function download(filename: string, text: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }
}

export function openExportModal(store: EditorStore, modalRoot: HTMLElement): void {
  modalRoot.innerHTML = '';
  modalRoot.classList.add('open');

  const exporters = getExporters();
  let selected = exporters[0];
  let current: ExportResult | null = null;

  const m = document.createElement('div');
  m.className = 'modal wide';
  m.innerHTML = `
    <div class="modal-head">
      <span>${t('exp.title')}「${escapeHtml(store.page.name)}」 · ${t('exp.pick')}</span>
      <button class="mini" data-close aria-label="${t('common.close')}">✕</button>
    </div>
    <div class="modal-body exp-body">
      <div class="exp-list"></div>
      <div class="exp-side">
        <div class="exp-meta"></div>
        <pre class="exp-code"></pre>
      </div>
    </div>
    <div class="exp-opts">
      <label class="exp-opt"><input type="checkbox" data-opt-assets checked>${escapeHtml(t('exp.assets'))}</label>
      <label class="exp-opt"><input type="checkbox" data-opt-scales>${escapeHtml(t('exp.scales'))} @2x/@3x</label>
      <label class="exp-opt"><input type="checkbox" data-opt-atlas>${escapeHtml(t('exp.atlas'))}</label>
    </div>
    <div class="modal-foot">
      <button class="tb" data-zip>导出全部页面 (.zip)</button>
      <button class="tb" data-copy>${t('exp.copy')}</button>
      <button class="tb" data-close>${t('common.cancel')}</button>
      <button class="tb primary" data-run>${t('exp.run')}</button>
    </div>`;
  modalRoot.appendChild(m);

  const list = m.querySelector('.exp-list') as HTMLElement;
  const codeEl = m.querySelector('.exp-code') as HTMLElement;
  const metaEl = m.querySelector('.exp-meta') as HTMLElement;

  const paint = (): void => {
    if (!selected) return;
    current = runExporter(selected.id, store.page);
    codeEl.textContent = current.code;
    metaEl.innerHTML = `<span class="chip">${selected.name}</span><span class="chip">${current.language}</span><span class="chip">${current.filename}</span><span class="chip">${current.code.split('\n').length} 行</span>`;
  };

  for (const ex of exporters) {
    const row = document.createElement('button');
    row.className = 'ex-row' + (ex === selected ? ' on' : '');
    row.innerHTML = `<span class="ic">${ex.icon}</span><span><span class="nm">${ex.name}</span><span class="ds">${ex.description}</span></span>`;
    row.addEventListener('click', () => {
      selected = ex;
      list.querySelectorAll('.ex-row').forEach((r) => r.classList.remove('on'));
      row.classList.add('on');
      paint();
    });
    list.appendChild(row);
  }
  paint();

  const close = (): void => {
    modalRoot.classList.remove('open');
    modalRoot.innerHTML = '';
  };
  m.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
  m.querySelector('[data-copy]')?.addEventListener('click', async () => {
    if (!current) return;
    const ok = await copyText(current.code);
    toast(ok ? `已复制 ${current.filename}` : '复制失败：浏览器拒绝剪贴板权限');
  });
  m.querySelector('[data-zip]')?.addEventListener('click', async () => {
    if (!selected) return;
    const ex = selected;
    const optAssets = m.querySelector('[data-opt-assets]') as HTMLInputElement | null;
    const optScales = m.querySelector('[data-opt-scales]') as HTMLInputElement | null;
    const optAtlas = m.querySelector('[data-opt-atlas]') as HTMLInputElement | null;
    const includeAssets = Boolean(optAssets?.checked);
    const includeScaled = Boolean(optScales?.checked);
    const includeAtlas = Boolean(optAtlas?.checked);

    const files: Array<{ name: string; text?: string; data?: Uint8Array }> = [];

    // 资产闭环：切图（@1x 原始字节直通 + 可选 @2x/@3x）+ 可选图集 + 清单
    const entries = collectImageAssets(store.doc);
    const scales = includeScaled ? [1, 2, 3] : [1];
    let atlasRef: { png: string; json: string } | null = null;
    let assetFileCount = 0;
    if (includeAssets && entries.length > 0) {
      const io = createBrowserAssetIO();
      const assetFiles = await exportAssetFiles(entries, { scales }, io);
      for (const f of assetFiles) files.push({ name: f.path, data: f.bytes });
      assetFileCount = assetFiles.length;
      if (includeAtlas) {
        const atlas = await buildAtlas(entries, io);
        if (atlas) {
          files.push(...atlas.files);
          atlasRef = { png: atlas.pngPath, json: atlas.jsonPath };
        }
      }
      const manifest = buildAssetManifest(
        entries,
        (e) => assetFiles.filter((f) => f.slug === e.slug).map((f) => ({ scale: f.scale, path: f.path })),
        scales,
        atlasRef,
      );
      files.push({ name: 'assets-manifest.json', text: JSON.stringify(manifest, null, 2) });
    }

    // 导出上下文：src → 包内相对路径（元素引用与资产文件一一对应）
    const pathOfSrc = new Map<string, string>();
    for (const e of entries) {
      if (e.embeddable && e.mime) pathOfSrc.set(e.src, assetFileName(e.slug, 1, e.mime));
    }
    const ctx: ExportContext = {
      assetPathOf: (el) => (el.type === 'image' ? (pathOfSrc.get(el.src) ?? null) : null),
      scales,
    };

    for (const p of store.doc.pages) {
      const r = runExporter(ex.id, p, ctx);
      files.push({ name: `pages/${safeName(p.name)}/${safeName(r.filename)}`, text: r.code });
    }
    files.push({ name: 'gameui-doc.json', text: store.exportJSON() });
    files.push({
      name: 'README.txt',
      text: `GameUI Studio export
目标引擎: ${ex.name}
页面数: ${store.doc.pages.length}
导出目标: ${ex.id}
资产切图: ${includeAssets ? `${assetFileCount} 个文件（${entries.length} 张素材，${scales.map((s) => `@${s}x`).join(' ')}）` : '未包含'}
图集: ${atlasRef ? atlasRef.png : '未打包'}

每个页面一个文件，gameui-doc.json 为源文档，可再次导入编辑器。
${includeAssets ? '图片在 assets/，assets-manifest.json 记录切图倍率、九宫格切边与使用元素；代码中的资产路径与之对应。' : ''}
`,
    });
    downloadBytes(`gameui-${ex.id}-export.zip`, createZip(files));
    const assetNote = assetFileCount > 0 ? `，含 ${assetFileCount} 个资产文件` : '';
    toast(`已打包 ${files.length} 个文件 → gameui-${ex.id}-export.zip${assetNote}`);
    close();
  });

  m.querySelector('[data-run]')?.addEventListener('click', () => {
    if (!current || !selected) return;
    download(current.filename, current.code);
    toast(`已导出 ${selected.name} → ${current.filename}`);
    close();
  });

  modalRoot.addEventListener('click', (e) => {
    if (e.target === modalRoot) close();
  }, { once: true });
}

export function toast(msg: string): void {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  root.appendChild(el);
  setTimeout(() => el.remove(), 2600);
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
}

/* ── AI 主题引擎 ── */
export interface Theme {
  name: string;
  bg: string;
  bar: string;
  card: string;
  text: string;
  sub: string;
  accent: string;
  onAccent: string;
}

const THEMES: Record<string, Theme> = {
  dark: { name: '暗夜', bg: '#0d0f0e', bar: '#101412', card: '#1a201b', text: '#e8ece8', sub: '#9aa69b', accent: '#22c55e', onAccent: '#04140a' },
  ocean: { name: '深海', bg: '#0a1220', bar: '#0e1a2c', card: '#12233b', text: '#e6edf7', sub: '#8ba3c0', accent: '#38bdf8', onAccent: '#06121f' },
  fire: { name: '烈焰', bg: '#160a0a', bar: '#1f1010', card: '#241414', text: '#f7e6e6', sub: '#c08a8a', accent: '#ef4444', onAccent: '#1a0505' },
  candy: { name: '糖果', bg: '#fdeef2', bar: '#ffd9e5', card: '#fff5f8', text: '#3b2430', sub: '#8a5f70', accent: '#f472b6', onAccent: '#ffffff' },
  forest: { name: '森语', bg: '#0c120c', bar: '#101a10', card: '#152416', text: '#e4efe4', sub: '#8fac90', accent: '#84cc16', onAccent: '#0a1405' },
  gold: { name: '鎏金', bg: '#141008', bar: '#1c1710', card: '#221c12', text: '#f2ead6', sub: '#bda977', accent: '#facc15', onAccent: '#191203' },
};

export function pickTheme(q: string): Theme {
  const s = q.toLowerCase();
  if (/(海|水|蓝|冰|雪|cool|blue|ocean)/.test(s)) return THEMES['ocean'] as Theme;
  if (/(火|红|战|热血|fire|red)/.test(s)) return THEMES['fire'] as Theme;
  if (/(粉|甜|萌|可爱|candy|pink)/.test(s)) return THEMES['candy'] as Theme;
  if (/(森|绿|自然|forest|green)/.test(s)) return THEMES['forest'] as Theme;
  if (/(金|黄|皇|土豪|gold)/.test(s)) return THEMES['gold'] as Theme;
  return THEMES['dark'] as Theme;
}

export function aiGenerateLayout(store: EditorStore, q: string): void {
  const theme = pickTheme(q);
  const p = store.page;
  const mk = store.ids;
  const els: unknown[] = [
    { id: mk.next('el'), type: 'rect', name: '状态栏', x: 0, y: 0, w: p.w, h: 90, fill: theme.bar, radius: 0 },
    { id: mk.next('el'), type: 'text', name: '标题', x: 40, y: 26, w: p.w - 80, h: 46, text: q.slice(0, 18), fontSize: 30, bold: true, color: theme.text },
  ];
  for (let i = 0; i < 3; i++) {
    const y = 140 + i * 250;
    els.push(
      { id: mk.next('el'), type: 'rect', name: `卡片${i + 1}`, x: 30, y, w: p.w - 60, h: 220, fill: theme.card, radius: 16 },
      { id: mk.next('el'), type: 'text', name: `卡片标题${i + 1}`, x: 60, y: y + 24, w: 300, h: 36, text: `${q.slice(0, 8)} 模块 ${i + 1}`, fontSize: 20, bold: true, color: theme.text },
      { id: mk.next('el'), type: 'text', name: `卡片描述${i + 1}`, x: 60, y: y + 64, w: p.w - 120, h: 60, text: '由 AI 助手根据描述自动生成的布局模块，可在画布继续编辑。', fontSize: 15, color: theme.sub },
    );
  }
  els.push({ id: mk.next('el'), type: 'button', name: '主按钮', x: p.w / 2 - 200, y: p.h - 180, w: 400, h: 90, label: '进 入', fill: theme.accent, textColor: theme.onAccent, radius: 14, fontSize: 24 });

  store.doc = {
    ...store.doc,
    pages: store.doc.pages.map((pg) => (pg.id === p.id ? { ...pg, bg: theme.bg, elements: els as never } : pg)),
  };
  store.selectMany([]);
  store.commit();
}

export function aiReskin(store: EditorStore, q: string): void {
  const theme = pickTheme(q);
  const p = store.page;
  const els = p.elements.map((el) => {
    if (el.locked) return el;
    switch (el.type) {
      case 'rect':
        return { ...el, fill: el.w === p.w && el.h === p.h ? theme.bg : theme.card };
      case 'list':
        return { ...el, fill: theme.card };
      case 'button':
        return { ...el, fill: theme.accent, textColor: theme.onAccent };
      case 'text':
        return { ...el, color: el.fontSize >= 20 ? theme.text : theme.sub };
      default:
        return el;
    }
  });
  store.doc = {
    ...store.doc,
    pages: store.doc.pages.map((pg) => (pg.id === p.id ? { ...pg, bg: theme.bg, elements: els } : pg)),
  };
  store.commit();
}

export function aiOptimize(store: EditorStore): void {
  const p = store.page;
  const M = 30;
  const grid = 8;
  const els = p.elements.map((el) => {
    if (el.locked) return el;
    const x = Math.max(M, Math.round((el.x - M) / grid) * grid + M);
    const w = Math.min(p.w - M - x, Math.round(el.w / grid) * grid);
    return {
      ...el,
      x,
      w: Math.max(40, w),
      y: Math.max(90, Math.round(el.y / grid) * grid),
      h: Math.max(24, Math.round(el.h / grid) * grid),
    };
  });
  store.doc = {
    ...store.doc,
    pages: store.doc.pages.map((pg) => (pg.id === p.id ? { ...pg, elements: els } : pg)),
  };
  store.commit();
}
