/**
 * 应用状态总线 — core(文档) / render(交互) / ui(面板) 的接线层
 * 通知分两级：notify()（结构变更，重绘全部面板）与 notifyTransform()（仅几何变化，只重绘画布）。
 */
import { IdGen } from '../core/id';
import { History } from '../core/history';
import type { GameUIDoc, Page, Element, ElementType, Asset } from '../core/types';
import {
  createDemoDoc,
  findPage,
  createElement,
  appendElement,
  updateElement,
  hitTest,
  serialize,
  deserialize,
  createComponentFrom,
  updateComponent,
  syncInstanceToComponent,
  detachInstance,
  resetInstanceOverrides,
  deleteComponent,
  createComponentInstance,
} from '../core/doc';
import { resolvePage, instancesOfComponent } from '../core/resolve';
import type { ComponentDef } from '../core/types';
import { alignPatches, distributePatches, reorder, reorderByIds, boundsOf } from '../core/arrange';
import type { AlignMode, ZAction } from '../core/arrange';
import { copyElements, pasteElements, canPaste } from '../core/clipboard';
import type { Clipboard } from '../core/clipboard';
import type { Tool } from '../render/interact';
import type { DrawPreview, Marquee } from '../render/renderer';
import type { CanvasRenderer } from '../render/renderer';
import type { Guide } from '../core/snap';
import type { StorageAdapter } from '../core/storage';
import { defaultStorage, memoryStorage } from '../core/storage';

export interface Viewport {
  zoom: number;
  panX: number;
  panY: number;
}

type Listener = () => void;

const AUTOSAVE_KEY = 'gameui-studio:doc';
const AUTOSAVE_DELAY = 600;

export class EditorStore {
  doc: GameUIDoc;
  currentPageId: string;
  selectedIds: string[] = [];
  tool: Tool = 'select';
  viewport: Viewport = { zoom: 0.55, panX: 0, panY: 0 };
  showGrid = false;
  showOutlines = false;
  showRulers = true;
  snapEnabled = true;
  /** 最近一次资源导入结果（供 UI 把新资源落到画布） */
  lastImport: { importedAssets: Asset[] } | null = null;
  hoverId: string | null = null;
  cursor: { x: number; y: number } | null = null;
  layerFilter = '';
  drawPreview: DrawPreview | null = null;
  marquee: Marquee | null = null;
  guides: Guide[] = [];
  clipboardRef: Clipboard | null = null;

  readonly ids = new IdGen();
  private history: History<GameUIDoc>;
  private listeners = new Set<Listener>();
  private renderer: CanvasRenderer | null = null;
  private raf = 0;
  private autosaveTimer: ReturnType<typeof setTimeout> | null = null;
  private storage: StorageAdapter;

  constructor(doc?: GameUIDoc, private readonly persist = true, storage?: StorageAdapter) {
    this.storage = storage ?? (persist ? defaultStorage() : memoryStorage());
    const restored = this.persist ? this.loadAutosave() : null;
    this.doc = doc ?? restored ?? createDemoDoc(this.ids);
    this.currentPageId = this.doc.pages[0]?.id ?? '';
    this.history = new History<GameUIDoc>(this.doc);
  }

  /* ── 订阅 ── */
  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  notify(): void {
    for (const fn of this.listeners) fn();
    this.requestRender();
  }

  /** 仅几何变化：跳过面板重建，只刷画布 */
  notifyTransform(): void {
    this.requestRender();
  }

  attachRenderer(r: CanvasRenderer): void {
    this.renderer = r;
    this.requestRender();
  }

  requestRender(): void {
    if (this.raf) return;
    const raf = typeof requestAnimationFrame === 'function'
      ? requestAnimationFrame
      : (cb: FrameRequestCallback): number => setTimeout(() => cb(Date.now()), 16) as unknown as number;
    this.raf = raf(() => {
      this.raf = 0;
      if (!this.renderer) return;
      this.renderer.markDirty();
      this.renderer.render(this.page, this.viewport, {
        selectedIds: this.selectedIds,
        hoverId: this.hoverId,
        showGrid: this.showGrid,
        showOutlines: this.showOutlines,
        showRulers: this.showRulers,
        drawPreview: this.drawPreview,
        marquee: this.marquee,
        guides: this.guides,
      });
    });
  }

  /* ── 查询 ── */
  /** 渲染/导出/面板消费的页：组件实例已物化（模板样式合并入实例覆盖） */
  /** 解析页缓存：resolvePage 对含组件实例的页每次产出新 elements 数组，
   *  不缓存会击穿下游所有基于数组身份的 memo（如 scene-graph 的实体派生缓存）。
   *  键为 doc/pageId 身份——store 变更一律经 mutate() 换 doc 引用，天然失效。 */
  private resolvedPageCache: { doc: GameUIDoc; pageId: string; page: Page } | null = null;

  get page(): Page {
    const c = this.resolvedPageCache;
    if (c && c.doc === this.doc && c.pageId === this.currentPageId) return c.page;
    const p = findPage(this.doc, this.currentPageId);
    if (!p) throw new Error('currentPageId invalid');
    const resolved = resolvePage(p, this.doc.components);
    this.resolvedPageCache = { doc: this.doc, pageId: this.currentPageId, page: resolved };
    return resolved;
  }

  /** 原始页（未解析）— 编辑落盘、序列化用 */
  get rawPage(): Page {
    const p = findPage(this.doc, this.currentPageId);
    if (!p) throw new Error('currentPageId invalid');
    return p;
  }

  /** 选中元素（已解析：实例显示模板样式 + 覆盖） */
  get selected(): Element | null {
    const id = this.selectedIds[0];
    return id ? (this.page.elements.find((e) => e.id === id) ?? null) : null;
  }

  get selection(): Element[] {
    const set = new Set(this.selectedIds);
    return this.page.elements.filter((e) => set.has(e.id));
  }

  get hasSelection(): boolean {
    return this.selectedIds.length > 0;
  }

  get canUndo(): boolean {
    return this.history.canUndo;
  }

  get canRedo(): boolean {
    return this.history.canRedo;
  }

  get canPaste(): boolean {
    return canPaste(this.clipboardRef);
  }

  /* ── 选择 ── */
  select(id: string | null, additive = false): void {
    if (id === null) {
      this.selectedIds = [];
    } else if (additive) {
      this.selectedIds = this.selectedIds.includes(id)
        ? this.selectedIds.filter((x) => x !== id)
        : [...this.selectedIds, id];
    } else {
      this.selectedIds = [id];
    }
    this.notify();
  }

  selectMany(ids: string[]): void {
    this.selectedIds = [...new Set(ids)];
    this.notify();
  }

  selectAll(): void {
    this.selectedIds = this.page.elements.filter((e) => !e.locked && e.visible !== false).map((e) => e.id);
    this.notify();
  }

  /* ── 历史 ── */
  commit(): void {
    this.history.push(this.doc);
    this.scheduleAutosave();
    this.notify();
  }

  undo(): boolean {
    const d = this.history.undo();
    if (!d) return false;
    this.doc = d;
    this.fixSelection();
    this.scheduleAutosave();
    this.notify();
    return true;
  }

  redo(): boolean {
    const d = this.history.redo();
    if (!d) return false;
    this.doc = d;
    this.fixSelection();
    this.scheduleAutosave();
    this.notify();
    return true;
  }

  private fixSelection(): void {
    if (!findPage(this.doc, this.currentPageId)) {
      this.currentPageId = this.doc.pages[0]?.id ?? '';
    }
    const alive = new Set(this.page.elements.map((e) => e.id));
    this.selectedIds = this.selectedIds.filter((id) => alive.has(id));
  }

  /* ── 页面 ── */
  switchPage(pageId: string): void {
    this.currentPageId = pageId;
    this.selectedIds = [];
    this.notify();
  }

  addPage(): void {
    const pg: Page = {
      id: this.ids.next('pg'),
      name: `页面 ${this.doc.pages.length + 1}`,
      w: this.page.w,
      h: this.page.h,
      bg: '#0d0f0e',
      elements: [],
    };
    this.doc = { ...this.doc, pages: [...this.doc.pages, pg] };
    this.currentPageId = pg.id;
    this.commit();
  }

  deletePage(pageId: string): void {
    if (this.doc.pages.length <= 1) return;
    this.doc = { ...this.doc, pages: this.doc.pages.filter((p) => p.id !== pageId) };
    if (this.currentPageId === pageId) this.currentPageId = this.doc.pages[0]?.id ?? '';
    this.selectedIds = [];
    this.commit();
  }

  renamePage(pageId: string, name: string): void {
    this.updatePage(pageId, { name });
  }

  /** 页面属性更新（名称/尺寸/背景） */
  updatePage(pageId: string, patch: Partial<Pick<Page, 'name' | 'w' | 'h' | 'bg'>>): void {
    this.doc = {
      ...this.doc,
      pages: this.doc.pages.map((p) => (p.id === pageId ? { ...p, ...patch } : p)),
    };
    this.commit();
  }

  /** 整页替换（IR 重建画布用，保留页面 id） */
  replacePage(pageId: string, next: Page): void {
    this.doc = {
      ...this.doc,
      pages: this.doc.pages.map((p) => (p.id === pageId ? { ...next, id: pageId } : p)),
    };
    this.selectedIds = [];
    this.commit();
  }

  /* ── 元素 ── */
  addElement(type: ElementType, geom: { x: number; y: number; w: number; h: number }, overrides: Record<string, unknown> = {}): Element {
    const el = createElement(this.ids, type, geom, overrides);
    this.doc = appendElement(this.doc, this.currentPageId, el);
    this.selectedIds = [el.id];
    this.tool = 'select';
    this.commit();
    return el;
  }

  /* ── 组件（符号） ── */

  get components(): ComponentDef[] {
    return this.doc.components ?? [];
  }

  /** 从首个选中元素创建组件，原元素转为首个实例 */
  createComponentFromSelection(name?: string): string | null {
    const id = this.selectedIds[0];
    if (!id) return null;
    const raw = this.rawPage.elements.find((e) => e.id === id);
    if (!raw) return null;
    const { doc, componentId } = createComponentFrom(this.doc, this.currentPageId, id, this.ids, name);
    this.doc = doc;
    this.commit();
    return componentId;
  }

  /** 把选中实例的当前样式同步回模板（改一处全站生效的另一半） */
  syncSelectedToComponent(): void {
    const id = this.selectedIds[0];
    if (!id) return;
    this.doc = syncInstanceToComponent(this.doc, this.currentPageId, id);
    this.commit();
  }

  /** 选中实例物化脱离组件（保留当前样式快照） */
  detachSelectedFromComponent(): void {
    const id = this.selectedIds[0];
    if (!id) return;
    this.doc = detachInstance(this.doc, this.currentPageId, id);
    this.commit();
  }

  /** 复位选中实例的样式覆盖（回到纯模板外观） */
  resetSelectedOverrides(): void {
    const id = this.selectedIds[0];
    if (!id) return;
    this.doc = resetInstanceOverrides(this.doc, this.currentPageId, id);
    this.commit();
  }

  /** 组件重命名 */
  renameComponent(componentId: string, name: string): void {
    this.doc = updateComponent(this.doc, componentId, { name });
    this.commit();
  }

  /** 删除组件：实例先物化不丢样式 */
  removeComponent(componentId: string): void {
    this.doc = deleteComponent(this.doc, componentId);
    this.commit();
  }

  /** 在当前页放置组件实例（双击组件库条目） */
  placeComponent(componentId: string, x: number, y: number): Element | null {
    const el = createComponentInstance(this.ids, this.doc, componentId, { x, y });
    if (!el) return null;
    this.doc = appendElement(this.doc, this.currentPageId, el);
    this.selectedIds = [el.id];
    this.tool = 'select';
    this.commit();
    return el;
  }

  /** 指定组件的实例数量（组件库 UI 显示用） */
  instanceCount(componentId: string): number {
    return instancesOfComponent(this.doc, componentId).length;
  }

  updateSelected(patch: Partial<Element>): void {
    if (!this.hasSelection) return;
    this.updateMany(this.selectedIds, patch as Record<string, unknown>);
  }

  /** 批量更新（一次历史提交） */
  updateMany(ids: readonly string[], patch: Record<string, unknown>): void {
    if (ids.length === 0) return;
    const set = new Set(ids);
    this.doc = {
      ...this.doc,
      pages: this.doc.pages.map((p) =>
        p.id === this.currentPageId
          ? { ...p, elements: p.elements.map((e) => (set.has(e.id) ? ({ ...e, ...patch } as Element) : e)) }
          : p,
      ),
    };
    this.commit();
  }

  /** 拖拽中：只改文档不提交历史（性能敏感路径） */
  updateSilent(id: string, patch: Record<string, unknown>): void {
    this.doc = updateElement(this.doc, this.currentPageId, id, patch as Partial<Element>);
  }

  deleteSelected(): void {
    if (!this.hasSelection) return;
    const set = new Set(this.selectedIds);
    this.doc = {
      ...this.doc,
      pages: this.doc.pages.map((p) =>
        p.id === this.currentPageId ? { ...p, elements: p.elements.filter((e) => !set.has(e.id)) } : p,
      ),
    };
    this.selectedIds = [];
    this.commit();
  }

  duplicateSelected(): void {
    if (!this.hasSelection) return;
    const set = new Set(this.selectedIds);
    const copies = this.rawPage.elements
      .filter((e) => set.has(e.id))
      .map((e) => ({
        ...structuredClone(e),
        id: this.ids.next('el'),
        x: e.x + 20,
        y: e.y + 20,
        name: `${e.name} 副本`,
      }));
    this.doc = {
      ...this.doc,
      pages: this.doc.pages.map((p) =>
        p.id === this.currentPageId ? { ...p, elements: [...p.elements, ...copies] } : p,
      ),
    };
    this.selectedIds = copies.map((c) => c.id);
    this.commit();
  }

  copy(): void {
    if (!this.hasSelection) return;
    this.clipboardRef = copyElements(this.selection);
    this.notify();
  }

  cut(): void {
    this.copy();
    this.deleteSelected();
  }

  paste(): void {
    if (!this.clipboardRef) return;
    const pasted = pasteElements(this.clipboardRef, this.ids);
    this.doc = {
      ...this.doc,
      pages: this.doc.pages.map((p) =>
        p.id === this.currentPageId ? { ...p, elements: [...p.elements, ...pasted] } : p,
      ),
    };
    this.selectedIds = pasted.map((e) => e.id);
    this.commit();
  }

  /* ── 排列 ── */
  align(mode: AlignMode): void {
    if (!this.hasSelection) return;
    const sel = this.selection;
    const ref = sel.length === 1
      ? { x: 0, y: 0, w: this.page.w, h: this.page.h }
      : (boundsOf(sel) as { x: number; y: number; w: number; h: number });
    const patches = alignPatches(sel, ref, mode);
    this.doc = {
      ...this.doc,
      pages: this.doc.pages.map((p) =>
        p.id === this.currentPageId
          ? {
              ...p,
              elements: p.elements.map((e) => {
                const patch = patches.get(e.id);
                if (!patch) return e;
                return {
                  ...e,
                  x: patch.x !== undefined ? Math.round(patch.x) : e.x,
                  y: patch.y !== undefined ? Math.round(patch.y) : e.y,
                } as Element;
              }),
            }
          : p,
      ),
    };
    this.commit();
  }

  distribute(axis: 'x' | 'y'): void {
    if (this.selection.length < 3) return;
    const sel = this.selection;
    const ref = boundsOf(sel) as { x: number; y: number; w: number; h: number };
    const patches = distributePatches(sel, axis, ref);
    this.doc = {
      ...this.doc,
      pages: this.doc.pages.map((p) =>
        p.id === this.currentPageId
          ? {
              ...p,
              elements: p.elements.map((e) => {
                const patch = patches.get(e.id);
                if (!patch) return e;
                return {
                  ...e,
                  x: patch.x !== undefined ? patch.x : e.x,
                  y: patch.y !== undefined ? patch.y : e.y,
                } as Element;
              }),
            }
          : p,
      ),
    };
    this.commit();
  }

  zorder(action: ZAction): void {
    if (!this.hasSelection) return;
    const next = reorder(this.page.elements, this.selectedIds, action);
    this.doc = {
      ...this.doc,
      pages: this.doc.pages.map((p) => (p.id === this.currentPageId ? { ...p, elements: next } : p)),
    };
    this.commit();
  }

  /** 图层拖动排序：传入新顺序（自上而下）后翻转回绘制顺序 */
  reorderLayers(topDownIds: readonly string[]): void {
    const next = reorderByIds(this.page.elements, [...topDownIds].reverse());
    this.doc = {
      ...this.doc,
      pages: this.doc.pages.map((p) => (p.id === this.currentPageId ? { ...p, elements: next } : p)),
    };
    this.commit();
  }

  /** 方向键微调 */
  nudge(dx: number, dy: number): void {
    if (!this.hasSelection) return;
    const set = new Set(this.selectedIds);
    this.doc = {
      ...this.doc,
      pages: this.doc.pages.map((p) =>
        p.id === this.currentPageId
          ? { ...p, elements: p.elements.map((e) => (set.has(e.id) ? { ...e, x: e.x + dx, y: e.y + dy } : e)) }
          : p,
      ),
    };
    this.commit();
  }

  hit(x: number, y: number): Element | null {
    return hitTest(this.page, x, y);
  }

  /** 框选命中（与矩形相交） */
  hitRect(x0: number, y0: number, x1: number, y1: number): Element[] {
    const rx = Math.min(x0, x1);
    const ry = Math.min(y0, y1);
    const rw = Math.abs(x1 - x0);
    const rh = Math.abs(y1 - y0);
    return this.page.elements.filter(
      (e) => e.visible !== false && !e.locked && e.x < rx + rw && e.x + e.w > rx && e.y < ry + rh && e.y + e.h > ry,
    );
  }

  /* ── 视图 ── */
  setZoom(z: number): void {
    const clamped = Math.min(4, Math.max(0.08, z));
    this.viewport = { ...this.viewport, zoom: clamped };
    this.notify();
  }

  zoomAt(factor: number, anchorX: number, anchorY: number): void {
    const old = this.viewport;
    const nz = Math.min(4, Math.max(0.08, old.zoom * factor));
    this.viewport = {
      zoom: nz,
      panX: anchorX - ((anchorX - old.panX) / old.zoom) * nz,
      panY: anchorY - ((anchorY - old.panY) / old.zoom) * nz,
    };
    this.notify();
  }

  panBy(dx: number, dy: number): void {
    this.viewport = { ...this.viewport, panX: this.viewport.panX + dx, panY: this.viewport.panY + dy };
    this.notifyTransform();
  }

  fitZoom(canvasW: number, canvasH: number): void {
    const p = this.page;
    if (canvasW <= 0 || canvasH <= 0) return;
    const z = Math.min((canvasW - 80) / p.w, (canvasH - 90) / p.h);
    const zoom = Math.min(4, Math.max(0.08, z));
    this.viewport = {
      zoom,
      panX: (canvasW - p.w * zoom) / 2,
      panY: (canvasH - p.h * zoom) / 2,
    };
    this.notify();
  }

  setFlag(flag: 'showGrid' | 'showOutlines' | 'showRulers', value: boolean): void {
    this[flag] = value;
    this.notify();
  }

  toggleFlag(flag: 'showGrid' | 'showOutlines' | 'showRulers'): boolean {
    this[flag] = !this[flag];
    this.notify();
    return this[flag];
  }

  /* ── 资产 ── */
  /** 批量新增图片资产（本地导入/AI 生成共用），记录 lastImport 供 UI 精确落位 */
  addAssets(items: { name: string; src: string }[]): Asset[] {
    if (items.length === 0) return [];
    const created: Asset[] = items.map((it) => ({
      id: this.ids.next('as'),
      name: it.name,
      kind: 'image' as const,
      src: it.src,
    }));
    this.doc = { ...this.doc, assets: [...this.doc.assets, ...created] };
    this.lastImport = { importedAssets: created };
    this.commit();
    return created;
  }

  /* ── 序列化 / 持久化 ── */
  exportJSON(): string {
    return serialize(this.doc);
  }

  importJSON(raw: string): boolean {
    try {
      this.doc = deserialize(raw);
      this.currentPageId = this.doc.pages[0]?.id ?? '';
      this.selectedIds = [];
      this.history.reset(this.doc);
      this.scheduleAutosave();
      this.notify();
      return true;
    } catch {
      return false;
    }
  }

  private scheduleAutosave(): void {
    if (!this.persist) return;
    if (this.autosaveTimer) clearTimeout(this.autosaveTimer);
    this.autosaveTimer = setTimeout(() => {
      try {
        this.storage.set(AUTOSAVE_KEY, this.exportJSON());
      } catch {
        /* 配额满或隐私模式：静默降级 */
      }
    }, AUTOSAVE_DELAY);
  }

  clearAutosave(): void {
    try {
      this.storage.remove(AUTOSAVE_KEY);
    } catch {
      /* ignore */
    }
  }

  private loadAutosave(): GameUIDoc | null {
    try {
      const raw = this.storage.get(AUTOSAVE_KEY);
      if (!raw) return null;
      return deserialize(raw);
    } catch {
      return null;
    }
  }
}
