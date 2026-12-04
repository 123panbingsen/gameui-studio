/**
 * GameUI Studio — 应用入口
 * core(纯模型) ← render(渲染/交互) ← ui(面板/store) ← main(接线)
 */
import './style.css';
import { EditorStore } from './ui/store';
import { CanvasRenderer } from './render/renderer';
import { bindCanvas } from './ui/events';
import {
  renderPagesPanel,
  renderLayersPanel,
  renderPropsPanel,
  renderAssetsPanel,
  renderComponentsPanel,
  importImageFiles,
  insertAsset,
} from './ui/panels';
import {
  openExportModal,
  toast,
  aiGenerateLayout,
  aiReskin,
  aiOptimize,
  pickTheme,
  download,
  copyText,
} from './ui/dialogs';
import { startInlineEdit } from './ui/inline-edit';
import { openIrModal, importIrToCanvas } from './ui/ir-modal';
import { openPromptWorkbench } from './ui/prompt-modal';
import { openPreview } from './ui/preview';
import { openAiImageModal } from './ui/ai-modal';
import { pageToIr } from './ir/from-canvas';
import { registerBuiltins } from './exporters/index';
import { MCP_TOOLS, MCP_RECIPES, MCP_PROTOCOL_VERSION, markConfigured } from './mcp/bridge';
import type { McpUiState } from './mcp/bridge';
import type { AlignMode, ZAction } from './core/arrange';
import type { Element as DocElement } from './core/types';
import { initLang, applyI18n, setLang, getLang, onLangChange, t } from './i18n/index';
import { initTheme, setTheme, getTheme, cycleTheme, themeList, onThemeChange } from './ui/theme';

registerBuiltins();
initLang();
initTheme();

const $ = <T extends HTMLElement = HTMLElement>(sel: string): T => document.querySelector(sel) as T;

const canvas = $<HTMLCanvasElement>('#editor-canvas');
const store = new EditorStore();
const renderer = new CanvasRenderer(canvas);
store.attachRenderer(renderer);

/** 调试/自动化句柄（e2e 与浏览器控制台用） */
declare global {
  interface Window {
    __gameui?: { store: EditorStore; renderer: CanvasRenderer };
  }
}
window.__gameui = { store, renderer };

/* ── 面板订阅 ── */
const pagesList = $('#pages-list');
const layersList = $('#layers-list');
const propsBody = $('#props-body');
const propsChip = $('#prop-type');
const assetsGrid = $('#assets-grid');
const componentsList = $('#components-list');
const undoBtn = $<HTMLButtonElement>('#btn-undo');
const redoBtn = $<HTMLButtonElement>('#btn-redo');

store.subscribe(() => {
  renderPagesPanel(store, pagesList);
  renderLayersPanel(store, layersList);
  renderPropsPanel(store, propsBody, propsChip);
  renderAssetsPanel(store, assetsGrid);
  renderComponentsPanel(store, componentsList);
  undoBtn.disabled = !store.canUndo;
  redoBtn.disabled = !store.canRedo;
  $('#page-name-badge').textContent =
    `${store.page.name} · ${store.page.w}×${store.page.h} · ${store.page.elements.length} 图层`;
  $('#zoom-label').textContent = Math.round(store.viewport.zoom * 100) + '%';
});
onLangChange(() => store.notify());

/* ── 视图缩放 ── */
$('#btn-zoom-in').addEventListener('click', () => store.setZoom(store.viewport.zoom * 1.15));
$('#btn-zoom-out').addEventListener('click', () => store.setZoom(store.viewport.zoom * 0.87));
$('#btn-zoom-fit').addEventListener('click', () => store.fitZoom(canvas.clientWidth, canvas.clientHeight));
$('#zoom-label').addEventListener('click', () => store.setZoom(1));

/* ── 撤销/重做 ── */
undoBtn.addEventListener('click', () => {
  if (store.undo()) toast(t('act.undo'));
});
redoBtn.addEventListener('click', () => {
  if (store.redo()) toast(t('act.redo'));
});

/* ── 页面 / 资源 ── */
$('#btn-add-page').addEventListener('click', () => store.addPage());

const assetInput = $<HTMLInputElement>('#asset-file');

/**
 * 统一导入：图片进资源面板并落到画布，JSON 导入文档。
 * 资源面板 ＋ 与顶栏「导入」共用这一个入口。
 */
async function handleImport(files: readonly File[], placeOnCanvas: boolean): Promise<void> {
  if (files.length === 0) return;

  const images = files.filter((f) => f.type.startsWith('image/'));
  const jsons = files.filter((f) => f.type === 'application/json' || f.name.toLowerCase().endsWith('.json'));

  if (images.length === 0 && jsons.length === 0) {
    toast('未识别到图片或 JSON 文件');
    return;
  }

  if (jsons.length > 0) {
    const f = jsons[0] as File;
    const text = await f.text();
    toast(store.importJSON(text) ? `文档已导入：${f.name}` : '导入失败：JSON 格式无效');
    return;
  }

  const n = await importImageFiles(store, images);
  if (n > 0) {
    const { importedAssets } = store.lastImport ?? { importedAssets: [] };
    if (placeOnCanvas) {
      // 直接放到画布中心附近，级联排布避免完全重叠
      const p = store.page;
      importedAssets.forEach((a, i) => {
        const size = Math.min(360, Math.round(p.w * 0.6));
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
    }
    toast(`已导入 ${n} 个图片${placeOnCanvas ? '并放到画布' : '到资源面板'}`);
  }
}

/* 资源面板 ＋：只进资源库 */
$('#btn-asset-add').addEventListener('click', () => {
  assetInput.dataset['mode'] = 'assets';
  assetInput.click();
});

/* 顶栏「导入」：图片既入资源库也落到画布，JSON 导入文档 */
const btnImport = $('#btn-import');
btnImport.addEventListener('click', () => {
  assetInput.dataset['mode'] = 'canvas';
  assetInput.click();
});

assetInput.addEventListener('change', async () => {
  const mode = assetInput.dataset['mode'] === 'assets' ? 'assets' : 'canvas';
  // 必须在清空 input 之前把 FileList 拷成数组，否则 Files 会随 value 重置而失效
  const files = [...(assetInput.files ?? [])];
  assetInput.value = '';
  await handleImport(files, mode === 'canvas');
});

/* 从系统拖入图片文件 → 直接落到画布该位置 */
canvas.addEventListener('dragover', (e) => {
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
});

canvas.addEventListener('drop', async (e) => {
  e.preventDefault();
  const dt = e.dataTransfer;
  if (!dt) return;

  // 1) 外部文件（图片）
  const dropped = [...(dt.files ?? [])].filter((f) => f.type.startsWith('image/'));
  if (dropped.length > 0) {
    const p = CanvasRenderer.toPage(e.clientX, e.clientY, canvas, store.viewport);
    const n = await importImageFiles(store, dropped);
    if (n > 0) {
      const { importedAssets } = store.lastImport ?? { importedAssets: [] };
      importedAssets.forEach((a) => {
        store.addElement(
          'image',
          { x: Math.round(p.x), y: Math.round(p.y), w: 240, h: 240 },
          { name: a.name, src: a.src ?? '', fit: 'contain' },
        );
      });
      toast(`已导入 ${n} 个图片并放到画布`);
    }
    return;
  }

  // 2) 内部资源卡片拖入
  const id = dt.getData('application/x-gameui-asset') || dt.getData('text/plain');
  const asset = store.doc.assets.find((a) => a.id === id);
  if (asset) insertAsset(store, asset);
});

/* ── 排列工具栏 ── */
document.querySelectorAll<HTMLElement>('[data-align]').forEach((b) => {
  b.addEventListener('click', () => store.align(b.dataset['align'] as AlignMode));
});
document.querySelectorAll<HTMLElement>('[data-dist]').forEach((b) => {
  b.addEventListener('click', () => {
    if (store.selectedIds.length < 3) {
      toast('分布需要至少 3 个元素');
      return;
    }
    store.distribute(b.dataset['dist'] as 'x' | 'y');
  });
});
document.querySelectorAll<HTMLElement>('[data-z]').forEach((b) => {
  b.addEventListener('click', () => store.zorder(b.dataset['z'] as ZAction));
});

/* ── 工具选择 ── */
document.querySelectorAll<HTMLButtonElement>('.tool').forEach((b) => {
  b.addEventListener('click', () => {
    store.tool = b.dataset['tool'] as never;
    document.querySelectorAll('.tool').forEach((x) => x.classList.toggle('active', x === b));
    store.notify();
  });
});
store.subscribe(() => {
  document.querySelectorAll<HTMLElement>('.tool').forEach((b) => {
    b.classList.toggle('active', b.dataset['tool'] === store.tool);
  });
});

/* ── 导入 / 保存 / 导出 / 预览 ── */
$('#btn-export').addEventListener('click', () => openExportModal(store, $('#modal-root')));
$('#btn-save-json').addEventListener('click', () => {
  download('gameui-doc.json', store.exportJSON());
  toast('已保存 gameui-doc.json');
});
$('#btn-preview').addEventListener('click', () => openPreview(store));
$('#btn-ai-gen').addEventListener('click', () => openAiImageModal(store, $('#modal-root')));

const importInput = document.createElement('input');
importInput.type = 'file';
importInput.accept = '.json,application/json';
importInput.addEventListener('change', () => {
  const f = importInput.files?.[0];
  if (!f) return;
  const rd = new FileReader();
  rd.onload = () => toast(store.importJSON(String(rd.result)) ? '文档已导入' : '导入失败：无效 JSON');
  rd.readAsText(f);
  importInput.value = '';
});
$('#btn-import').addEventListener('click', () => importInput.click());

/* ── 主题切换 ── */
const themeBtn = $('#btn-theme');
let themePop: HTMLElement | null = null;

function closeThemePop(): void {
  themePop?.remove();
  themePop = null;
  themeBtn.setAttribute('aria-expanded', 'false');
}

function openThemePop(): void {
  if (themePop) {
    closeThemePop();
    return;
  }
  const pop = document.createElement('div');
  pop.className = 'theme-pop';
  pop.setAttribute('role', 'menu');
  const title = document.createElement('div');
  title.className = 'tp-title';
  title.textContent = t('theme.title');
  pop.appendChild(title);

  for (const th of themeList()) {
    const item = document.createElement('button');
    item.className = 'theme-item' + (th.id === getTheme() ? ' on' : '');
    item.setAttribute('role', 'menuitemradio');
    item.setAttribute('aria-checked', String(th.id === getTheme()));
    const dots = document.createElement('span');
    dots.className = 'theme-dots';
    for (const c of th.swatch) {
      const dot = document.createElement('i');
      dot.style.background = c;
      dots.appendChild(dot);
    }
    const label = document.createElement('span');
    label.textContent = t(th.labelKey);
    item.append(dots, label);
    if (th.id === getTheme()) {
      const tick = document.createElement('span');
      tick.className = 'tick';
      tick.textContent = '✓';
      item.appendChild(tick);
    }
    item.addEventListener('click', () => {
      setTheme(th.id);
      toast(`${t(th.labelKey)}`);
      closeThemePop();
    });
    pop.appendChild(item);
  }

  const rect = themeBtn.getBoundingClientRect();
  pop.style.top = `${rect.bottom + 6}px`;
  pop.style.left = `${Math.max(8, Math.min(rect.left - 120, window.innerWidth - 210))}px`;
  document.body.appendChild(pop);
  themePop = pop;
  themeBtn.setAttribute('aria-expanded', 'true');
}

themeBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  openThemePop();
});
document.addEventListener('click', (e) => {
  if (themePop && !themePop.contains(e.target as Node) && e.target !== themeBtn) closeThemePop();
});
window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 't') {
    e.preventDefault();
    setTheme(cycleTheme());
  }
});
onThemeChange(() => {
  // 画布上的选中框/参考线颜色跟随主题
  store.requestRender();
  if (themePop) {
    closeThemePop();
    openThemePop();
  }
});

/* ── 语言切换 ── */
const langBtn = $('#btn-lang');
function syncLangBtn(): void {
  langBtn.textContent = getLang() === 'zh' ? '中' : 'EN';
  document.documentElement.lang = getLang() === 'zh' ? 'zh-CN' : 'en';
}
langBtn.addEventListener('click', () => {
  setLang(getLang() === 'zh' ? 'en' : 'zh');
  syncLangBtn();
});

/* ── 菜单 ── */
type MenuItem = [string, () => void];
function currentPageIrJson(): string {
  return JSON.stringify(pageToIr(store.page, store.ids), null, 2);
}
const MENUS: Record<string, () => MenuItem[]> = {
  file: () => [
    ['保存 JSON (Ctrl+S)', () => $('#btn-save-json').click()],
    ['导入图片 / JSON', () => $('#btn-import').click()],
    ['导出引擎代码… (Ctrl+E)', () => $('#btn-export').click()],
    ['资产管线：IR / 代码生成…', () => openIrModal(store, $('#modal-root'))],
    ['资产管线：从 IR 导入到画布', pickIrFile],
    [
      '清空本地缓存',
      () => {
        store.clearAutosave();
        toast('已清空自动保存缓存');
      },
    ],
  ],
  edit: () => [
    ['撤销 (Ctrl+Z)', () => undoBtn.click()],
    ['重做 (Ctrl+Shift+Z)', () => redoBtn.click()],
    ['复制 (Ctrl+C)', () => store.copy()],
    ['剪切 (Ctrl+X)', () => store.cut()],
    ['粘贴 (Ctrl+V)', () => store.paste()],
    ['全选 (Ctrl+A)', () => store.selectAll()],
    ['复制副本 (Ctrl+D)', () => store.duplicateSelected()],
    ['删除 (Del)', () => store.deleteSelected()],
  ],
  insert: () => [
    ['矩形', () => quickInsert('rect')],
    ['椭圆', () => quickInsert('ellipse')],
    ['文本', () => quickInsert('text')],
    ['按钮', () => quickInsert('button')],
    ['列表', () => quickInsert('list')],
    ['热区', () => quickInsert('hotspot')],
  ],
  view: () => [
    ['适应窗口 (Ctrl+0)', () => $('#btn-zoom-fit').click()],
    ['实际大小 (Ctrl+1)', () => store.setZoom(1)],
    [`网格：${store.showGrid ? '开' : '关'} (Ctrl+')`, () => store.toggleFlag('showGrid')],
    [`轮廓：${store.showOutlines ? '开' : '关'}`, () => store.toggleFlag('showOutlines')],
    [`标尺：${store.showRulers ? '开' : '关'}`, () => store.toggleFlag('showRulers')],
  ],
  ai: () => [
    ['AI 生成素材（生图）…', () => openAiImageModal(store, $('#modal-root'))],
    ['三阶段提示词工作台…', () => openPromptWorkbench($('#modal-root'), {
      getIrJson: currentPageIrJson,
      onSendToGenerate: (prompt) => openAiImageModal(store, $('#modal-root'), { prompt }),
    })],
    ['打开 AI 助手', () => toggleAI(true)],
    ['换肤：深海', () => aiReskin(store, '深海')],
    ['换肤：烈焰', () => aiReskin(store, '烈焰')],
    ['优化布局', () => aiOptimize(store)],
  ],
  help: () => [
    ['快捷键一览', showShortcuts],
    ['关于 GameUI Studio 0.2.0', () => toast('GameUI Studio 0.2.0 — MIT · 本地运行 · 无后端')],
  ],
};

/** 选一个 IR JSON 文件灌回画布 */
function pickIrFile(): void {
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = '.json,application/json';
  inp.onchange = () => {
    const f = inp.files?.[0];
    if (!f) return;
    const rd = new FileReader();
    rd.onload = () => {
      toast(importIrToCanvas(store, String(rd.result)) ? 'IR 已导入画布' : 'IR 导入失败：结构或校验不通过');
    };
    rd.readAsText(f);
  };
  inp.click();
}

function quickInsert(type: string): void {
  const p = store.page;
  const dims: Record<string, [number, number]> = {
    rect: [200, 120],
    ellipse: [160, 160],
    text: [260, 50],
    button: [240, 80],
    list: [300, 400],
    image: [200, 200],
    hotspot: [140, 140],
  };
  const [w, h] = dims[type] ?? [160, 120];
  store.addElement(type as never, { x: Math.round(p.w / 2 - w / 2), y: Math.round(p.h / 2 - h / 2), w, h });
}

function showShortcuts(): void {
  const rows: Array<[string, string]> = [
    ['V / H / R / O / T', '选择 / 抓手 / 矩形 / 椭圆 / 文本'],
    ['空格 + 拖拽', '临时平移画布'],
    ['滚轮 / Ctrl+滚轮', '缩放（指针锚定）'],
    ['Shift + 点击', '多选追加'],
    ['拖空白处', '框选'],
    ['方向键 / Shift+方向键', '微调 1px / 10px'],
    ['Ctrl+C / X / V / A / D', '复制 / 剪切 / 粘贴 / 全选 / 副本'],
    ['Ctrl+] / Ctrl+[', '上移 / 下移一层（+Shift 置顶/置底）'],
    ['Ctrl+Z / Ctrl+Shift+Z', '撤销 / 重做'],
    ['Ctrl+0 / Ctrl+1', '适应窗口 / 100%'],
    ['Ctrl+E', '导出引擎代码'],
    ['双击文本', '行内编辑'],
    ['Del', '删除选中'],
  ];
  openModal(
    `快捷键`,
    rows.map(([k, v]) => `<div class="row kv"><code>${k}</code><span>${v}</span></div>`).join(''),
  );
}

function openModal(title: string, bodyHtml: string): void {
  const root = $('#modal-root');
  root.innerHTML = '';
  root.classList.add('open');
  const m = document.createElement('div');
  m.className = 'modal';
  m.innerHTML = `<div class="modal-head"><span>${title}</span><button class="mini" data-close>✕</button></div><div class="modal-body">${bodyHtml}</div>`;
  root.appendChild(m);
  const close = (): void => {
    root.classList.remove('open');
    root.innerHTML = '';
  };
  m.querySelector('[data-close]')?.addEventListener('click', close);
  root.addEventListener('click', (e) => {
    if (e.target === root) close();
  });
}

let openMenu: string | null = null;
function closeMenus(): void {
  document.querySelectorAll('.menu').forEach((x) => x.classList.remove('open'));
  document.querySelectorAll('.dropdown').forEach((d) => d.remove());
  openMenu = null;
}
document.querySelectorAll<HTMLElement>('.menu').forEach((btn) => {
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const key = btn.dataset['menu'] ?? '';
    if (openMenu === key) {
      closeMenus();
      return;
    }
    closeMenus();
    openMenu = key;
    btn.classList.add('open');
    const dd = document.createElement('div');
    dd.className = 'dropdown';
    dd.style.left = `${btn.getBoundingClientRect().left}px`;
    for (const [label, fn] of MENUS[key]?.() ?? []) {
      const it = document.createElement('button');
      it.textContent = label;
      it.addEventListener('click', (ev) => {
        ev.stopPropagation();
        closeMenus();
        fn();
      });
      dd.appendChild(it);
    }
    document.body.appendChild(dd);
  });
});
document.addEventListener('click', closeMenus);

window.addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (mod && k === 'e') {
    e.preventDefault();
    openExportModal(store, $('#modal-root'));
  }
  if (mod && k === 's') {
    e.preventDefault();
    $('#btn-save-json').click();
  }
  if (mod && k === '`') {
    e.preventDefault();
    store.toggleFlag('showGrid');
  }
});

/* ── AI 面板 ── */
function toggleAI(open?: boolean): void {
  $('#ai-panel').classList.toggle('open', open ?? !$('#ai-panel').classList.contains('open'));
}
$('#btn-ai').addEventListener('click', () => toggleAI(true));
$('#btn-ai-close').addEventListener('click', () => toggleAI(false));

let aiMode: 'generate' | 'reskin' | 'optimize' = 'generate';
document.querySelectorAll<HTMLButtonElement>('.mode').forEach((b) => {
  b.addEventListener('click', () => {
    aiMode = b.dataset['mode'] as never;
    document.querySelectorAll('.mode').forEach((x) => x.classList.toggle('active', x === b));
  });
});

function aiMsg(text: string, who: 'user' | 'bot'): void {
  const c = $('#ai-chat');
  const d = document.createElement('div');
  d.className = `msg ${who}`;
  d.textContent = text;
  c.appendChild(d);
  c.scrollTop = c.scrollHeight;
}

function runAI(q: string): void {
  aiMsg(q, 'user');
  setTimeout(() => {
    if (aiMode === 'generate') {
      aiGenerateLayout(store, q);
      aiMsg(`已生成「${q.slice(0, 18)}」：状态栏 + 3 卡片 + 主按钮，配色 ${pickTheme(q).name}。`, 'bot');
    } else if (aiMode === 'reskin') {
      aiReskin(store, q);
      aiMsg(`换肤完成 → ${pickTheme(q).name}，布局与文本保持不变。`, 'bot');
    } else {
      aiOptimize(store);
      aiMsg('布局优化完成：8px 网格对齐、30px 页边距。', 'bot');
    }
  }, 260);
}

$('#btn-ai-send').addEventListener('click', () => {
  const inp = $<HTMLInputElement>('#ai-input');
  const q = inp.value.trim();
  if (!q) return;
  inp.value = '';
  runAI(q);
});
$('#ai-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('#btn-ai-send').click();
});

/* ── MCP 面板（真实 CLI 接入指引） ── */
let mcpUi: McpUiState = { configuredClients: [] };
const MCP_DOC_PATH = 'dist-node/gameui-mcp.mjs';

function toggleMcp(open?: boolean): void {
  $('#mcp-panel').classList.toggle('open', open ?? !$('#mcp-panel').classList.contains('open'));
}
$('#btn-mcp').addEventListener('click', () => toggleMcp(true));
$('#btn-mcp-close').addEventListener('click', () => toggleMcp(false));

const mcpClientsEl = $('#mcp-clients');

function renderMcp(): void {
  $('#mcp-status-text').textContent =
    `stdio MCP server · ${MCP_TOOLS.length}${t('mcp.tools')} · v${MCP_PROTOCOL_VERSION}`;
  mcpClientsEl.innerHTML = '';
  for (const recipe of MCP_RECIPES) {
    const done = mcpUi.configuredClients.includes(recipe.id);
    const card = document.createElement('div');
    card.className = 'mcp-client' + (done ? ' on' : '');
    const name = document.createElement('span');
    name.className = 'mc-name';
    name.textContent = recipe.name;
    const cmd = document.createElement('pre');
    cmd.className = 'mc-cmd';
    cmd.textContent = recipe.build(MCP_DOC_PATH);
    const note = document.createElement('div');
    note.className = 'mc-addr';
    note.textContent = recipe.note;
    const row = document.createElement('div');
    row.className = 'mc-row';
    const copyBtn = document.createElement('button');
    copyBtn.className = 'tb small';
    copyBtn.textContent = '复制配置';
    copyBtn.onclick = async () => {
      const ok = await copyText(recipe.build(MCP_DOC_PATH));
      mcpUi = markConfigured(mcpUi, recipe.id);
      renderMcp();
      toast(ok ? `${recipe.name} 配置已复制` : '复制失败：浏览器拒绝剪贴板权限');
    };
    const toolsBtn = document.createElement('button');
    toolsBtn.className = 'tb small';
    toolsBtn.textContent = done ? `✓ ${MCP_TOOLS.length} 工具` : `${MCP_TOOLS.length} 工具`;
    toolsBtn.onclick = () => {
      openModal(
        `MCP 工具（${MCP_TOOLS.length}）`,
        MCP_TOOLS.map(
          (tl) => `<div class="row kv"><code>${tl.name}</code><span>${tl.description}</span></div>`,
        ).join(''),
      );
    };
    row.append(copyBtn, toolsBtn);
    card.append(name, cmd, note, row);
    mcpClientsEl.appendChild(card);
  }
  const log = $('#mcp-log');
  log.textContent = [
    `server: gameui-studio v0.9.0 (protocol ${MCP_PROTOCOL_VERSION})`,
    `transport: stdio (JSON-RPC 2.0)`,
    `tools: ${MCP_TOOLS.map((x) => x.name).join(', ')}`,
    `build: npm run build:mcp  →  ${MCP_DOC_PATH}`,
    `run:   node ${MCP_DOC_PATH} --doc gameui-doc.json`,
    `read-only: 追加 --read-only 可禁止写入`,
  ].join('\n');
  log.scrollTop = log.scrollHeight;
}
renderMcp();
onLangChange(renderMcp);

/* ── 状态栏 ── */
const statusPage = $('#page-name-badge');
const statusCoords = $('.status-coords');
const statusSel = $('.status-sel');
const zoomLabel = $('#zoom-label');
const zoomSlider = $<HTMLInputElement>('#zoom-slider');
const zoomPreset = $<HTMLSelectElement>('#zoom-preset');
const btnGrid = $('#btn-grid');
const btnRulers = $('#btn-rulers');
const btnSnap = $('#btn-snap');

function renderStatus(): void {
  const p = store.page;
  statusPage.textContent = `${p.name} · ${p.w}×${p.h}`;
  const selCount = store.selectedIds.length;
  statusSel.textContent = selCount === 0 ? t('props.empty') : `${selCount} 个元素`;
  zoomLabel.textContent = Math.round(store.viewport.zoom * 100) + '%';
  zoomSlider.value = String(Math.round(store.viewport.zoom * 100));
  zoomSlider.value = String(Math.round(store.viewport.zoom));
  btnGrid.classList.toggle('on', store.showGrid);
  btnRulers.classList.toggle('on', store.showRulers);
  btnSnap.classList.toggle('on', store.snapEnabled);
}

store.subscribe(renderStatus);

zoomSlider.addEventListener('input', () => {
  store.setZoom(Number(zoomSlider.value) / 100);
});
zoomPreset.addEventListener('change', () => {
  const v = zoomPreset.value;
  if (v === 'fit') store.fitZoom(canvas.clientWidth, canvas.clientHeight);
  else store.setZoom(Number(v));
});
btnGrid.addEventListener('click', () => store.toggleFlag('showGrid'));
btnRulers.addEventListener('click', () => store.toggleFlag('showRulers'));
btnSnap.addEventListener('click', () => {
  store.snapEnabled = !store.snapEnabled;
  renderStatus();
  toast(store.snapEnabled ? '吸附已开启' : '吸附已关闭');
});

/* ── 右键菜单 ── */
const ctxMenu = $('#context-menu');
function closeCtx(): void {
  ctxMenu.classList.remove('open');
}
function openCtx(
  clientX: number,
  clientY: number,
  items: Array<{ label: string; action: () => void; disabled?: boolean; shortcut?: string }>,
): void {
  ctxMenu.innerHTML = '';
  for (const it of items) {
    const btn = document.createElement('button');
    btn.textContent = it.label;
    if (it.shortcut) {
      const k = document.createElement('span');
      k.className = 'cm-key';
      k.textContent = it.shortcut;
      btn.appendChild(k);
    }
    if (it.disabled) {
      btn.disabled = true;
    } else {
      btn.addEventListener('click', () => {
        it.action();
        closeCtx();
      });
    }
    ctxMenu.appendChild(btn);
  }
  ctxMenu.classList.add('open');
  const w = ctxMenu.offsetWidth;
  const h = ctxMenu.offsetHeight;
  void w;
  void h;
  const vw = window.innerWidth,
    vh = window.innerHeight;
  ctxMenu.style.left = `${Math.min(clientX, vw - ctxMenu.offsetWidth - 8)}px`;
  ctxMenu.style.top = `${Math.min(clientY, vh - ctxMenu.offsetHeight - 8)}px`;
}
document.addEventListener('click', closeCtx);

/* 右键菜单项构建 */
type CtxItem = { label: string; action: () => void; disabled?: boolean; shortcut?: string };

function buildCtxItems(hit: DocElement | null): CtxItem[] {
  const items: CtxItem[] = [];
  const selCount = store.selectedIds.length;
  const hasSel = selCount > 0;
  const found = hit ? (store.page.elements.find((e) => e.id === hit.id) ?? null) : null;
  const locked = found?.locked === true;
  const hidden = found?.visible === false;

  const toggleLock = (): void => {
    if (hasSel) store.updateMany(store.selectedIds, { locked: !locked });
    else if (found) store.updateMany([found.id], { locked: !locked });
  };
  const toggleVisible = (): void => {
    if (hasSel) store.updateMany(store.selectedIds, { visible: !hidden });
    else if (found) store.updateMany([found.id], { visible: !hidden });
  };

  if (hasSel) {
    items.push({ label: '剪切', action: () => store.cut(), shortcut: 'Ctrl+X' });
    items.push({ label: '复制', action: () => store.copy(), shortcut: 'Ctrl+C' });
    items.push({ label: '粘贴', action: () => store.paste(), disabled: !store.canPaste, shortcut: 'Ctrl+V' });
    items.push({ label: '删除', action: () => store.deleteSelected(), shortcut: 'Del' });
    items.push({ label: '复制副本', action: () => store.duplicateSelected(), shortcut: 'Ctrl+D' });
    items.push({ label: '—', action: () => {}, disabled: true });
    items.push({ label: '置顶', action: () => store.zorder('front'), shortcut: 'Ctrl+]' });
    items.push({ label: '置底', action: () => store.zorder('back'), shortcut: 'Ctrl+[' });
    items.push({ label: '上移一层', action: () => store.zorder('forward') });
    items.push({ label: '下移一层', action: () => store.zorder('backward') });
    items.push({ label: '—', action: () => {}, disabled: true });
    items.push({ label: locked ? '解锁' : '锁定', action: toggleLock });
    items.push({ label: hidden ? '显示' : '隐藏', action: toggleVisible });
    items.push({ label: '—', action: () => {}, disabled: true });
    if (selCount >= 2) {
      items.push({ label: '左对齐', action: () => store.align('left') });
      items.push({ label: '水平居中', action: () => store.align('hcenter') });
      items.push({ label: '右对齐', action: () => store.align('right') });
      items.push({ label: '顶对齐', action: () => store.align('top') });
      items.push({ label: '垂直居中', action: () => store.align('vcenter') });
      items.push({ label: '底对齐', action: () => store.align('bottom') });
      items.push({ label: '水平分布', action: () => store.distribute('x') });
      items.push({ label: '垂直分布', action: () => store.distribute('y') });
    } else if (selCount === 1) {
      items.push({ label: '左对齐页面', action: () => store.align('left') });
      items.push({ label: '水平居中页面', action: () => store.align('hcenter') });
      items.push({ label: '右对齐页面', action: () => store.align('right') });
      items.push({ label: '顶对齐页面', action: () => store.align('top') });
      items.push({ label: '垂直居中页面', action: () => store.align('vcenter') });
      items.push({ label: '底对齐页面', action: () => store.align('bottom') });
    }
  } else if (found) {
    items.push({ label: locked ? '解锁' : '锁定', action: toggleLock });
    items.push({ label: hidden ? '显示' : '隐藏', action: toggleVisible });
  } else {
    items.push({ label: '粘贴', action: () => store.paste(), disabled: !store.canPaste, shortcut: 'Ctrl+V' });
  }
  return items;
}

/* ── 图层筛选 ── */
const filterInput = $<HTMLInputElement>('#layer-filter');
filterInput.addEventListener('input', () => {
  store.layerFilter = filterInput.value;
  store.notify();
});

/* ── 光标坐标实时更新 ── */
const onCursor = (x: number, y: number) => {
  statusCoords.textContent = `X: ${x}  Y: ${y}`;
};

/* ── 右键菜单绑定 ── */
bindCanvas(store, canvas, renderer, {
  onInlineEdit: (el) => {
    if (el.type === 'text') startInlineEdit(store, canvas, el);
  },
  onCursor,
  onContextMenu: (cx, cy, hit) => openCtx(cx, cy, buildCtxItems(hit)),
});

/* ── 启动 ── */
/* ── 启动 ── */
applyI18n();
syncLangBtn();
window.addEventListener('resize', () => store.requestRender());
store.fitZoom(canvas.clientWidth, canvas.clientHeight);
store.notify();
setTimeout(() => toast('V/H/R/O/T 绘制 · 空格平移 · Ctrl+E 导出 · Ctrl+Shift+T 换主题'), 700);
