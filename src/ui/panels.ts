/**
 * 面板渲染 — 页面 / 图层 / 属性 / 资源
 * 性能：仅结构变更时全量重建；拖拽路径由 store.notifyTransform 跳过本层。
 */
import type { EditorStore } from './store';
import { ELEMENT_META, ANCHOR_PRESETS } from '../core/types';
import { resolveElements } from '../core/scene-graph';
import type { Element, Page, ButtonElement, ImageElement, InteractionAction, AnchorPreset, StateStyle } from '../core/types';
import { t } from '../i18n/index';
import type { Asset } from '../core/types';
import { instancesOfComponent } from '../core/resolve';
import { toast } from './dialogs';

function esc(s: string): string {
  return String(s).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string,
  );
}

/* ── 页面 ── */
export function renderPagesPanel(store: EditorStore, root: HTMLElement): void {
  root.innerHTML = '';
  for (const p of store.doc.pages) {
    const li = document.createElement('li');
    li.className = 'pg' + (p.id === store.currentPageId ? ' active' : '');
    li.dataset['pageId'] = p.id;
    const thumb = document.createElement('canvas');
    thumb.className = 'pg-thumb';
    thumb.width = 34;
    thumb.height = 44;
    paintThumb(thumb, p.bg, p.w, p.h, resolveElements(p));
    const label = document.createElement('div');
    label.className = 'pg-name';
    label.textContent = p.name;
    const count = document.createElement('span');
    count.className = 'pg-count';
    count.textContent = String(resolveElements(p).length);
    li.append(thumb, label, count);

    li.addEventListener('click', () => store.switchPage(p.id));
    li.addEventListener('dblclick', () => {
      const name = window.prompt(t('panel.pages'), p.name);
      if (name && name.trim()) store.renamePage(p.id, name.trim());
    });
    li.title = `${p.name} · ${p.w}×${p.h}`;
    root.appendChild(li);
  }
}

function paintThumb(cv: HTMLCanvasElement, bg: string, w: number, h: number, els: readonly Element[]): void {
  const ctx = cv.getContext('2d');
  if (!ctx) return;
  const s = Math.min(cv.width / w, cv.height / h);
  ctx.fillStyle = bg === '#0d0f0e' || bg === '#000' ? '#1a201c' : bg;
  ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.save();
  ctx.scale(s, s);
  for (const el of els) {
    if (el.visible === false) continue;
    const fill = (el as { fill?: string }).fill;
    if (el.type === 'image') continue;
    ctx.fillStyle = fill ?? (el.type === 'text' ? '#8fa294' : '#2f3b33');
    if (el.type === 'text' || el.type === 'list') {
      const items = el.type === 'list' ? el.items : 1;
      const step = el.type === 'list' ? el.itemH + el.gap : el.h;
      for (let i = 0; i < Math.min(items, 6); i++) {
        ctx.fillRect(
          el.x,
          el.y + i * step,
          Math.min(el.w, 40),
          Math.min(el.type === 'list' ? el.itemH : 6, 8),
        );
      }
    } else {
      ctx.fillRect(el.x, el.y, el.w, el.h);
    }
  }
  ctx.restore();
}

/* ── 图层（支持拖拽排序） ── */
export function renderLayersPanel(store: EditorStore, root: HTMLElement): void {
  root.innerHTML = '';
  const q = store.layerFilter.trim().toLowerCase();
  const all = [...store.page.elements].reverse();
  const els = q ? all.filter((el) => el.name.toLowerCase().includes(q) || el.type.includes(q)) : all;
  const sel = new Set(store.selectedIds);
  let dragId: string | null = null;

  if (els.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'ly-empty';
    empty.textContent = q ? `无匹配「${store.layerFilter}」` : '（空图层）';
    root.appendChild(empty);
    return;
  }

  for (const el of els) {
    const li = document.createElement('li');
    li.className = 'ly' + (sel.has(el.id) ? ' active' : '');
    li.dataset['id'] = el.id;
    li.draggable = true;

    const icon = document.createElement('span');
    icon.className = 'icon';
    icon.textContent = ELEMENT_META[el.type].icon;

    const name = document.createElement('span');
    name.className = 'ly-name';
    name.textContent = el.name;

    const vis = document.createElement('button');
    vis.className = 'vis' + (el.visible === false ? ' off' : '');
    vis.textContent = el.visible === false ? '◌' : '◉';
    vis.title = t('props.visible');

    const lock = document.createElement('button');
    lock.className = 'lock' + (el.locked ? ' on' : '');
    lock.textContent = el.locked ? '▣' : '▢';
    lock.title = t('props.locked');

    vis.addEventListener('click', (e) => {
      e.stopPropagation();
      store.updateMany([el.id], { visible: el.visible === false });
    });
    lock.addEventListener('click', (e) => {
      e.stopPropagation();
      store.updateMany([el.id], { locked: !el.locked });
    });

    li.addEventListener('click', (e) => store.select(el.id, e.shiftKey));
    li.addEventListener('dragstart', (e) => {
      dragId = el.id;
      e.dataTransfer?.setData('text/plain', el.id);
      li.classList.add('dragging');
    });
    li.addEventListener('dragend', () => li.classList.remove('dragging'));
    li.addEventListener('dragover', (e) => {
      e.preventDefault();
      li.classList.add('drop-target');
    });
    li.addEventListener('dragleave', () => li.classList.remove('drop-target'));
    li.addEventListener('drop', (e) => {
      e.preventDefault();
      li.classList.remove('drop-target');
      const from = dragId ?? e.dataTransfer?.getData('text/plain');
      if (!from || from === el.id) return;
      const order = [...els].map((x) => x.id);
      const fromIdx = order.indexOf(from);
      const toIdx = order.indexOf(el.id);
      if (fromIdx < 0 || toIdx < 0) return;
      order.splice(fromIdx, 1);
      order.splice(toIdx, 0, from);
      store.reorderLayers(order);
    });

    li.append(icon, name, vis, lock);
    root.appendChild(li);
  }
}

/* ── 属性 ── */
export function renderPropsPanel(store: EditorStore, root: HTMLElement, chip: HTMLElement): void {
  const sel = store.selection;
  const first = sel[0];

  if (!first) {
    // 未选中 → 显示页面设置（比空提示有用）
    const p = store.page;
    chip.textContent = 'page';
    root.innerHTML =
      `<div class="group">页面</div>` +
      textRow('名称', 'pageName', p.name) +
      numRow('宽', 'pageW', p.w, 1, 8192) +
      numRow('高', 'pageH', p.h, 1, 8192) +
      colorRow('背景', 'pageBg', p.bg) +
      `<div class="group">画布</div>` +
      `<div class="row"><label>元素</label><span class="muted">${p.elements.length} 个</span></div>` +
      `<div class="row"><label>选中</label><span class="muted">${store.selectedIds.length} 个</span></div>` +
      `<div class="empty" style="padding-top:6px">${esc(t('props.empty'))}</div>`;

    const applyPage = (patch: Partial<{ name: string; w: number; h: number; bg: string }>): void => {
      store.updatePage(store.currentPageId, patch);
    };
    (root.querySelector('[data-k="pageName"]') as HTMLInputElement | null)?.addEventListener(
      'change',
      (e) => {
        applyPage({ name: (e.target as HTMLInputElement).value.trim() || 'Page' });
      },
    );
    (root.querySelector('[data-k="pageW"]') as HTMLInputElement | null)?.addEventListener('change', (e) => {
      applyPage({ w: Math.max(1, Number((e.target as HTMLInputElement).value) || p.w) });
    });
    (root.querySelector('[data-k="pageH"]') as HTMLInputElement | null)?.addEventListener('change', (e) => {
      applyPage({ h: Math.max(1, Number((e.target as HTMLInputElement).value) || p.h) });
    });
    (root.querySelector('[data-k="pageBg"]') as HTMLInputElement | null)?.addEventListener('change', (e) => {
      applyPage({ bg: (e.target as HTMLInputElement).value });
    });
    return;
  }

  if (sel.length > 1) {
    chip.textContent = `${sel.length}`;
    root.innerHTML =
      `<div class="empty">${esc(t('props.multi', { n: sel.length }))}</div>` +
      `<div class="group">${esc(t('props.group.transform'))}</div>` +
      numRow(t('props.x'), 'x', common('x', sel)) +
      numRow(t('props.y'), 'y', common('y', sel)) +
      `<div class="group">${esc(t('props.group.common'))}</div>` +
      `<div class="row"><button class="tb danger" id="tx-del">${esc(t('props.delete'))}</button></div>`;
    bindPropertyInputs(
      root,
      store,
      sel.map((e) => e.id),
    );
    root.querySelector('#tx-del')?.addEventListener('click', () => store.deleteSelected());
    return;
  }

  chip.textContent = first.type;
  const rows: string[] = [];
  const g = (k: string): string => `<div class="group">${esc(t(k))}</div>`;

  rows.push(componentSection(store, first));
  rows.push(g('props.group.transform'));
  rows.push(numRow(t('props.x'), 'x', first.x));
  rows.push(numRow(t('props.y'), 'y', first.y));
  rows.push(numRow(t('props.w'), 'w', first.w));
  rows.push(numRow(t('props.h'), 'h', first.h));
  if (first.rotation !== undefined) rows.push(numRow(t('props.rotation'), 'rotation', first.rotation ?? 0));
  rows.push(numRow(t('props.opacity'), 'opacity', first.opacity ?? 1, 0, 1, 0.05));

  switch (first.type) {
    case 'rect':
      rows.push(g('props.group.appearance'));
      rows.push(colorRow(t('props.fill'), 'fill', first.fill));
      rows.push(numRow(t('props.radius'), 'radius', first.radius, 0, 999));
      break;
    case 'ellipse':
      rows.push(g('props.group.appearance'));
      rows.push(colorRow(t('props.fill'), 'fill', first.fill));
      break;
    case 'text':
      rows.push(g('props.group.text'));
      rows.push(textRow(t('props.content'), 'text', first.text));
      rows.push(numRow(t('props.fontSize'), 'fontSize', first.fontSize, 6, 240));
      rows.push(colorRow(t('props.color'), 'color', first.color));
      rows.push(checkRow(t('props.bold'), 'bold', Boolean(first.bold)));
      break;
    case 'button':
      rows.push(g('props.group.appearance'));
      rows.push(textRow(t('props.label'), 'label', first.label));
      rows.push(colorRow(t('props.fill'), 'fill', first.fill));
      rows.push(colorRow(t('props.textColor'), 'textColor', first.textColor));
      rows.push(numRow(t('props.radius'), 'radius', first.radius, 0, 999));
      break;
    case 'list':
      rows.push(g('props.group.list'));
      rows.push(numRow(t('props.items'), 'items', first.items, 1, 60));
      rows.push(numRow(t('props.itemH'), 'itemH', first.itemH, 8, 400));
      rows.push(numRow(t('props.gap'), 'gap', first.gap, 0, 120));
      rows.push(colorRow(t('props.fill'), 'fill', first.fill));
      break;
    case 'image':
      rows.push(g('props.group.image'));
      rows.push(textRow(t('props.src'), 'src', first.src));
      rows.push(`<div class="row"><label>${esc(t('props.fit'))}</label><select data-k="fit">
        <option value="fill" ${first.fit === 'fill' ? 'selected' : ''}>fill</option>
        <option value="cover" ${first.fit === 'cover' ? 'selected' : ''}>cover</option>
        <option value="contain" ${first.fit === 'contain' ? 'selected' : ''}>contain</option>
      </select></div>`);
      rows.push(nineSliceSection(first));
      break;
    case 'hotspot':
      break;
  }

  rows.push(anchorSection(first, store.page));
  if (first.type === 'button') rows.push(statesSection(first));
  rows.push(interactSection(first, store));

  rows.push(g('props.group.common'));
  rows.push(textRow(t('props.name'), 'name', first.name));
  rows.push(checkRow(t('props.locked'), 'locked', Boolean(first.locked)));
  rows.push(checkRow(t('props.visible'), 'visible', first.visible !== false));
  rows.push(
    `<div class="row" style="margin-top:8px"><button class="tb danger" id="el-del">${esc(t('props.delete'))}</button></div>`,
  );

  root.innerHTML = rows.join('');
  bindPropertyInputs(root, store, [first.id]);
  bindComponentSection(root, store, first);
  bindAnchorSection(root, store, first);
  if (first.type === 'image') bindNineSliceSection(root, store, first);
  if (first.type === 'button') bindStatesSection(root, store, first);
  bindInteractSection(root, store, first);
  root.querySelector('#el-del')?.addEventListener('click', () => store.deleteSelected());
}

/* ── 组件（符号复用） ── */

/** 属性面板中的组件区块：实例显示同步/脱离/复位；普通元素显示「创建组件」 */
function componentSection(store: EditorStore, el: Element): string {
  if (el.componentId) {
    const def = store.components.find((c) => c.id === el.componentId);
    const name = def?.name ?? '（已删除）';
    const n = store.instanceCount(el.componentId);
    return (
      `<div class="group">${esc(t('props.group.component'))}</div>` +
      `<div class="row"><label>${esc(t('props.comp.name'))}</label><span class="muted">${esc(name)} · ${n} ${esc(t('props.comp.instances'))}</span></div>` +
      `<div class="row" style="gap:6px">` +
      `<button class="tb" id="comp-sync">${esc(t('props.comp.sync'))}</button>` +
      `<button class="tb" id="comp-reset">${esc(t('props.comp.reset'))}</button>` +
      `</div>` +
      `<div class="row"><button class="tb danger" id="comp-detach">${esc(t('props.comp.detach'))}</button></div>`
    );
  }
  return (
    `<div class="group">${esc(t('props.group.component'))}</div>` +
    `<div class="row"><button class="tb" id="comp-create">${esc(t('props.comp.create'))}</button></div>`
  );
}

function bindComponentSection(root: HTMLElement, store: EditorStore, el: Element): void {
  if (el.componentId) {
    root.querySelector('#comp-sync')?.addEventListener('click', () => store.syncSelectedToComponent());
    root.querySelector('#comp-reset')?.addEventListener('click', () => store.resetSelectedOverrides());
    root.querySelector('#comp-detach')?.addEventListener('click', () => store.detachSelectedFromComponent());
  } else {
    root.querySelector('#comp-create')?.addEventListener('click', () => {
      const componentId = store.createComponentFromSelection();
      if (componentId) toast(`${t('props.comp.created')}：${store.components.find((c) => c.id === componentId)?.name ?? ''}`);
    });
  }
}

/** 组件库面板：列表 + 双击落画布 + 重命名 / 删除 */
export function renderComponentsPanel(store: EditorStore, root: HTMLElement): void {
  const comps = store.components;
  let html = `<div class="group">${esc(t('comp.title'))}</div>`;
  if (!comps.length) {
    html += `<div class="empty">${esc(t('comp.empty'))}</div>`;
  } else {
    html += '<ul class="pages-list">';
    for (const c of comps) {
      const n = store.instanceCount(c.id);
      html +=
        `<li data-cp="${esc(c.id)}" title="${esc(c.name)}">` +
        `<span class="cp-name">${esc(c.name)}</span>` +
        `<span class="muted">${n} ${esc(t('props.comp.instances'))}</span>` +
        `<button class="tb danger" data-cp-del="${esc(c.id)}" title="${esc(t('comp.delete'))}">✕</button>` +
        `</li>`;
    }
    html += '</ul>';
  }
  root.innerHTML = html;

  root.querySelectorAll('li[data-cp]').forEach((li) => {
    const id = (li as HTMLElement).dataset.cp!;
    li.addEventListener('dblclick', () => {
      const p = store.page;
      const el = store.placeComponent(id, Math.round(p.w / 2 - 40), Math.round(p.h / 3));
      if (el) toast(`${t('comp.placed')}：${el.name}`);
    });
    li.addEventListener('click', () => {
      // 单击选中首个实例（没有实例则不动）
      const first = instancesOfComponent(store.doc, id)[0];
      if (first) {
        store.switchPage(first.pageId);
        store.select(first.el.id);
      }
    });
  });
  root.querySelectorAll('[data-cp-del]').forEach((b) => {
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = (b as HTMLElement).dataset.cpDel!;
      const name = store.components.find((c) => c.id === id)?.name ?? '';
      store.removeComponent(id);
      toast(`${t('comp.deleted')}：${name}`);
    });
  });
}

/* ── 锚点（多分辨率适配） ── */

function anchorSection(el: Element, page: Page): string {
  const preset = el.anchor?.preset ?? '';
  const options = ['<option value="">（自由）</option>']
    .concat(ANCHOR_PRESETS.map((a) => `<option value="${a.key}"${a.key === preset ? ' selected' : ''}>${esc(a.label)}</option>`));
  let html =
    `<div class="group">${esc(t('props.group.anchor'))}</div>` +
    `<div class="row"><label>${esc(t('props.anchor.preset'))}</label><select data-anchor="preset">${options.join('')}</select></div>`;
  const meta = ANCHOR_PRESETS.find((a) => a.key === preset);
  if (meta?.stretches) {
    const m = el.anchor?.margin ?? {
      left: el.x,
      top: el.y,
      right: page.w - el.x - el.w,
      bottom: page.h - el.y - el.h,
    };
    const mInputs = (['left', 'top', 'right', 'bottom'] as const)
      .map((k) => `<input type="number" data-anchor-margin="${k}" value="${Math.round(m[k])}" title="${k}">`)
      .join('');
    html +=
      `<div class="row"><label>${esc(t('props.anchor.margin'))}</label><span class="anchor-margins">${mInputs}</span></div>`;
  }
  return html;
}

function bindAnchorSection(root: HTMLElement, store: EditorStore, el: Element): void {
  const sel = root.querySelector('[data-anchor="preset"]') as HTMLSelectElement | null;
  sel?.addEventListener('change', () => {
    const v = sel.value;
    if (!v) {
      store.updateMany([el.id], { anchor: undefined });
      return;
    }
    const meta = ANCHOR_PRESETS.find((a) => a.key === v);
    if (!meta) return;
    const page = store.page;
    // 切换 stretch 预设：沿用同预设旧 margin，否则按元素当前位置推算
    const margin =
      meta.stretches && !(el.anchor?.preset === v && el.anchor?.margin)
        ? { left: el.x, top: el.y, right: page.w - el.x - el.w, bottom: page.h - el.y - el.h }
        : el.anchor?.preset === v
          ? el.anchor?.margin
          : undefined;
    const patch: Record<string, unknown> = { preset: v as AnchorPreset };
    if (meta.stretches && margin) patch['margin'] = margin;
    store.updateMany([el.id], { anchor: patch });
  });

  root.querySelectorAll('[data-anchor-margin]').forEach((node) => {
    const inp = node as HTMLInputElement;
    inp.addEventListener('change', () => {
      const cur = el.anchor;
      if (!cur?.margin) return;
      const mk = (inp.dataset['anchorMargin'] ?? '') as 'left' | 'top' | 'right' | 'bottom' | '';
      if (!mk) return;
      const v = Number(inp.value);
      if (Number.isNaN(v)) return;
      store.updateMany([el.id], { anchor: { ...cur, margin: { ...cur.margin, [mk]: v } } });
    });
  });
}

/* ── 九宫格（图片资产闭环） ── */

const NINE_KEYS = ['left', 'top', 'right', 'bottom'] as const;

function nineSliceSection(el: ImageElement): string {
  const ns = el.nineSlice;
  const inputs = NINE_KEYS.map(
    (k) =>
      `<input type="number" data-nine="${k}" value="${Math.round(ns?.[k] ?? 0)}" min="0" max="999" title="${k}">`,
  ).join('');
  return (
    `<div class="group">${esc(t('props.group.nine'))}</div>` +
    `<div class="row"><label>${esc(t('props.nine.inset'))}</label><span class="anchor-margins">${inputs}</span></div>` +
    `<div class="row"><span class="muted">${esc(t('props.nine.hint'))}</span></div>`
  );
}

function bindNineSliceSection(root: HTMLElement, store: EditorStore, el: ImageElement): void {
  root.querySelectorAll('[data-nine]').forEach((node) => {
    const inp = node as HTMLInputElement;
    inp.addEventListener('change', () => {
      const key = (inp.dataset['nine'] ?? '') as (typeof NINE_KEYS)[number];
      if (!NINE_KEYS.includes(key)) return;
      const cur = el.nineSlice ?? { left: 0, top: 0, right: 0, bottom: 0 };
      const v = Number(inp.value);
      if (Number.isNaN(v)) return;
      const next = { ...cur, [key]: Math.max(0, Math.round(v)) };
      const allZero = NINE_KEYS.every((k) => next[k] === 0);
      store.updateMany([el.id], { nineSlice: allZero ? undefined : next });
    });
  });
}

/* ── 控件状态（按钮） ── */

function statesSection(el: ButtonElement): string {
  let html = `<div class="group">${esc(t('props.group.states'))}</div>`;
  html += checkRow(t('props.disabled'), 'disabled', el.disabled === true);
  const defs: Array<[keyof NonNullable<ButtonElement['states']>, string]> = [
    ['hover', t('props.states.hover')],
    ['pressed', t('props.states.pressed')],
    ['disabled', t('props.states.disabled')],
  ];
  for (const [k, label] of defs) {
    const st = el.states?.[k];
    html +=
      `<div class="row"><label>${esc(label)}</label><span class="state-pair">` +
      `<input type="color" data-state="${k}" data-field="fill" value="${esc(st?.fill ?? el.fill)}"${st?.fill ? '' : ' data-unset="1"'}>` +
      `<button class="mini state-clear" data-state-clear="${k}.fill" title="${esc(t('props.states.clear'))}">✕</button>` +
      `<input type="color" data-state="${k}" data-field="textColor" value="${esc(st?.textColor ?? el.textColor)}"${st?.textColor ? '' : ' data-unset="1"'}>` +
      `<button class="mini state-clear" data-state-clear="${k}.textColor" title="${esc(t('props.states.clear'))}">✕</button>` +
      `</span></div>`;
  }
  return html;
}

function bindStatesSection(root: HTMLElement, store: EditorStore, el: ButtonElement): void {
  root.querySelectorAll('[data-state]').forEach((node) => {
    const inp = node as HTMLInputElement;
    inp.addEventListener('change', () => {
      const k = inp.dataset['state'] as keyof NonNullable<ButtonElement['states']>;
      const field = (inp.dataset['field'] ?? 'fill') as keyof StateStyle;
      const next: StateStyle = { ...el.states?.[k], [field]: inp.value };
      store.updateMany([el.id], { states: { ...el.states, [k]: next } });
    });
  });
  root.querySelectorAll('[data-state-clear]').forEach((node) => {
    node.addEventListener('click', () => {
      const raw = (node as HTMLElement).dataset['stateClear'] ?? '';
      const [k, field] = raw.split('.') as [keyof NonNullable<ButtonElement['states']>, keyof StateStyle];
      const cur = { ...el.states?.[k] };
      delete cur[field];
      const hasAny = Object.keys(cur).length > 0;
      const states = { ...el.states };
      if (hasAny) states[k] = cur;
      else delete states[k];
      store.updateMany([el.id], { states: hasAny ? states : undefined });
    });
  });
}

/* ── 交互 ── */

const ACTION_KINDS: Array<{ kind: InteractionAction['kind']; label: string }> = [
  { kind: 'navigate', label: '跳转页面' },
  { kind: 'show', label: '显示元素' },
  { kind: 'hide', label: '隐藏元素' },
  { kind: 'toggle', label: '切换显隐' },
];

function interactSection(el: Element, store: EditorStore): string {
  const actions = el.interactions?.click ?? [];
  let html = `<div class="group">${esc(t('props.group.interact'))}</div>`;
  if (actions.length === 0) {
    html += `<div class="row"><span class="muted">${esc(t('interact.none'))}</span></div>`;
  }
  actions.forEach((a, i) => {
    html +=
      `<div class="row act-row"><span class="idx">${i + 1}</span>` +
      `<select data-act-kind="${i}">${ACTION_KINDS.map((k) => `<option value="${k.kind}"${a.kind === k.kind ? ' selected' : ''}>${k.label}</option>`).join('')}</select>`;
    if (a.kind === 'navigate') {
      html += `<select data-act-target="${i}">${store.doc.pages
        .map((p) => `<option value="${esc(p.id)}"${p.id === a.pageId ? ' selected' : ''}>${esc(p.name)}</option>`)
        .join('')}</select>`;
    } else {
      html += `<select data-act-target="${i}">${store.page.elements
        .map((e) => `<option value="${esc(e.id)}"${e.id === a.targetId ? ' selected' : ''}>${esc(e.name)}</option>`)
        .join('')}</select>`;
    }
    html += `<button class="mini" data-act-del="${i}" title="${esc(t('props.delete'))}">✕</button></div>`;
  });
  html += `<div class="row"><button class="tb" data-act-add>＋ ${esc(t('interact.add'))}</button></div>`;
  return html;
}

function bindInteractSection(root: HTMLElement, store: EditorStore, el: Element): void {
  const actions = (): InteractionAction[] => [...(el.interactions?.click ?? [])];
  const write = (next: InteractionAction[]): void => {
    store.updateMany([el.id], { interactions: next.length > 0 ? { click: next } : undefined });
  };

  root.querySelector('[data-act-add]')?.addEventListener('click', () => {
    // 默认动作：有其他页则跳页面，否则切换自身外的第一个元素，都没有则切换自身
    const otherPage = store.doc.pages.find((p) => p.id !== store.currentPageId);
    if (otherPage) {
      write([...actions(), { kind: 'navigate', pageId: otherPage.id }]);
      return;
    }
    const other = store.page.elements.find((e) => e.id !== el.id);
    write([...actions(), { kind: 'toggle', targetId: (other ?? el).id }]);
  });

  root.querySelectorAll('[data-act-kind]').forEach((node) => {
    const sel = node as HTMLSelectElement;
    sel.addEventListener('change', () => {
      const i = Number(sel.dataset['actKind']);
      const list = actions();
      const a = list[i];
      if (!a) return;
      const kind = sel.value as InteractionAction['kind'];
      if (kind === 'navigate') {
        const otherPage = store.doc.pages.find((p) => p.id !== store.currentPageId) ?? store.doc.pages[0];
        list[i] = otherPage ? { kind, pageId: otherPage.id } : a;
      } else {
        const other = store.page.elements.find((e) => e.id !== el.id) ?? el;
        list[i] = { kind, targetId: other.id };
      }
      write(list);
    });
  });

  root.querySelectorAll('[data-act-target]').forEach((node) => {
    const sel = node as HTMLSelectElement;
    sel.addEventListener('change', () => {
      const i = Number(sel.dataset['actTarget']);
      const list = actions();
      const a = list[i];
      if (!a) return;
      if (a.kind === 'navigate') list[i] = { kind: 'navigate', pageId: sel.value };
      else list[i] = { kind: a.kind, targetId: sel.value };
      write(list);
    });
  });

  root.querySelectorAll('[data-act-del]').forEach((node) => {
    node.addEventListener('click', () => {
      const i = Number((node as HTMLElement).dataset['actDel']);
      const list = actions();
      list.splice(i, 1);
      write(list);
    });
  });
}

/** 多选时取共同值，不同则留空 */
function common(key: 'x' | 'y', sel: readonly Element[]): number | string {
  const firstEl = sel[0];
  if (!firstEl) return '';
  const v = firstEl[key];
  return sel.every((e) => e[key] === v) ? v : '';
}

function bindPropertyInputs(root: HTMLElement, store: EditorStore, ids: string[]): void {
  root.querySelectorAll('[data-k]').forEach((node) => {
    const inp = node as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
    const key = inp.dataset['k'];
    if (!key) return;

    const commit = (): void => {
      const input = inp as HTMLInputElement;
      let value: unknown;
      if (input.type === 'checkbox') value = input.checked;
      else if (input.type === 'number') {
        value = input.value === '' ? undefined : Number(input.value);
        if (value === undefined) return;
      } else value = input.value;
      store.updateMany(ids, { [key]: value });
    };
    inp.addEventListener('change', commit);

    // 数值标签拖拽微调（Figma 式 scrub）
    if (inp instanceof HTMLInputElement && inp.type === 'number') {
      const label = inp.parentElement?.querySelector('label');
      if (!label) return;
      label.classList.add('scrub');
      let startX = 0;
      let startVal = 0;
      let dragging = false;
      const step = Number(inp.step) || 1;
      label.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        dragging = true;
        startX = e.clientX;
        startVal = Number(inp.value) || 0;
        label.setPointerCapture(e.pointerId);
      });
      label.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        const dx = e.clientX - startX;
        const next = Math.round((startVal + dx * step) / step) * step;
        inp.value = String(Number(next.toFixed(4)));
      });
      const end = (): void => {
        if (!dragging) return;
        dragging = false;
        commit();
      };
      label.addEventListener('pointerup', end);
      label.addEventListener('pointercancel', end);
    }
  });
}

function numRow(
  label: string,
  key: string,
  val: number | string,
  min?: number,
  max?: number,
  step?: number,
): string {
  return `<div class="row"><label>${esc(label)}</label><input type="number" data-k="${key}" value="${val}"${
    min !== undefined ? ` min="${min}"` : ''
  }${max !== undefined ? ` max="${max}"` : ''}${step !== undefined ? ` step="${step}"` : ''}></div>`;
}

function colorRow(label: string, key: string, val: string): string {
  return `<div class="row"><label>${esc(label)}</label><input type="color" data-k="${key}" value="${esc(val)}"></div>`;
}

function textRow(label: string, key: string, val: string): string {
  return `<div class="row"><label>${esc(label)}</label><input type="text" data-k="${key}" value="${esc(val)}"></div>`;
}

function checkRow(label: string, key: string, val: boolean): string {
  return `<div class="row"><label>${esc(label)}</label><input type="checkbox" data-k="${key}" ${val ? 'checked' : ''}></div>`;
}

/* ── 资源 ── */
export function renderAssetsPanel(store: EditorStore, root: HTMLElement): void {
  root.innerHTML = '';
  if (store.doc.assets.length === 0) {
    root.innerHTML = `<div class="empty">${esc(t('assets.empty'))}</div>`;
    return;
  }
  for (const a of store.doc.assets) {
    const card = document.createElement('div');
    card.className = 'asset';
    card.title = a.name;
    card.draggable = true;
    if (a.kind === 'image' && a.src) {
      const img = document.createElement('img');
      img.src = a.src;
      img.alt = a.name;
      card.appendChild(img);
    } else {
      card.textContent = a.kind === 'font' ? '字' : a.kind === 'spine' ? '🦴' : '🖼';
    }
    card.addEventListener('dragstart', (e) => {
      e.dataTransfer?.setData('application/x-gameui-asset', a.id);
      e.dataTransfer?.setData('text/plain', a.id);
    });
    card.addEventListener('dblclick', () => insertAsset(store, a));
    root.appendChild(card);
  }
}

export function insertAsset(store: EditorStore, asset: Asset): void {
  const p = store.page;
  store.addElement(
    'image',
    { x: Math.round(p.w / 2 - 150), y: Math.round(p.h / 2 - 150), w: 300, h: 300 },
    { name: asset.name, src: asset.src ?? '', fit: 'contain' },
  );
}

/** 读取本地图片为资源 */
export function importImageFiles(store: EditorStore, files: Iterable<File>): Promise<number> {
  return new Promise((resolve) => {
    const list = [...files].filter((f) => f.type.startsWith('image/'));
    if (list.length === 0) {
      store.lastImport = { importedAssets: [] };
      return resolve(0);
    }
    const created: Asset[] = [];
    let done = 0;
    const finish = (): void => {
      store.lastImport = { importedAssets: created };
      store.commit();
      resolve(created.length);
    };
    for (const f of list) {
      const rd = new FileReader();
      rd.onload = () => {
        const asset: Asset = {
          id: store.ids.next('as'),
          name: f.name,
          kind: 'image',
          src: String(rd.result),
        };
        created.push(asset);
        store.doc = { ...store.doc, assets: [...store.doc.assets, asset] };
        done += 1;
        if (done === list.length) finish();
      };
      rd.onerror = () => {
        done += 1;
        if (done === list.length) finish();
      };
      rd.readAsDataURL(f);
    }
  });
}
