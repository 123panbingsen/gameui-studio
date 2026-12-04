/**
 * IR → Unity 代码生成器
 *
 * - emitUnityUgui    : uGUI 构建脚本（绝对定位：anchorMin/Max 全 0，anchoredPosition 取 bbox 中心点）
 * - emitUnityAnimator: 每个 action 一个 AnimationClip 占位 + AnimatorController 状态机
 *
 * 本文件同时导出 IR 选区 / 布局工具：emit-unreal.ts 复用同一套实现，
 * 保证两个栈的选区过滤语义逐字一致（本任务只允许改动四个文件，故不新建 util 模块）。
 *
 * 硬规则：
 * - IR 里为 null 的字段不编造数值，输出 /* TODO: field *​/ 占位并在 todos 里登记；
 * - 所有生成的标识符保持 ASCII，中文只出现在注释里。
 */

import type { BBox, CodegenResult, IrAction, IrDoc, IrLayer } from './types';
import { ROOT_ID } from './types';
import { escString, hexToUnity32, parseHex, toCenterAnchor } from '../core/geometry';

/* ────────────────────────── 共享 IR 工具 ────────────────────────── */

export interface CanvasSize {
  w: number;
  h: number;
}

export interface PixelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface IrSelection {
  /** 参与生成的图层（选中节点 + 全部后代） */
  kept: IrLayer[];
  /** 选区根：父节点未被选中的图层，作为独立子树挂到 root 容器 */
  roots: IrLayer[];
  /** 因未选中而被省略的图层 id */
  omitted: string[];
  /** 选区是否跨多个父级 */
  crossParent: boolean;
  /** 是否启用了选区过滤 */
  filtered: boolean;
}

export interface LayerNode {
  layer: IrLayer;
  children: LayerNode[];
}

/** 画布尺寸：meta.canvas 优先，缺失或非法回退 750x1334 并推 todo */
export function canvasOf(ir: IrDoc): { canvas: CanvasSize; todo: string | null } {
  const c = ir.meta.canvas;
  if (c !== null && c !== undefined && Number.isFinite(c.w) && Number.isFinite(c.h) && c.w > 0 && c.h > 0) {
    return { canvas: { w: c.w, h: c.h }, todo: null };
  }
  return { canvas: { w: 750, h: 1334 }, todo: 'TODO: meta.canvas 缺失或非法，画布回退 750x1334' };
}

/** 归一化 bbox → 像素矩形；任何非有限值都视为缺失 */
export function pxRect(bbox: BBox, canvas: CanvasSize): PixelRect | null {
  const [x, y, w, h] = bbox;
  if (![x, y, w, h].every((v) => typeof v === 'number' && Number.isFinite(v))) return null;
  return { x: x * canvas.w, y: y * canvas.h, w: w * canvas.w, h: h * canvas.h };
}

/** 数字统一保留 1 位小数，供 C#/C++ 浮点字面量使用 */
export function fmt(n: number): string {
  return (Math.round(n * 10) / 10).toFixed(1);
}

/** 任意字符串 → ASCII 标识符 */
export function asciiIdent(raw: string, fallback: string): string {
  const cleaned = raw
    .replace(/[^A-Za-z0-9_]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+/, '')
    .replace(/_+$/, '');
  if (cleaned.length === 0) return fallback;
  return /^[0-9]/.test(cleaned) ? `L_${cleaned}` : cleaned;
}

/** raw → PascalCase ASCII（用于类名） */
export function pascalAscii(raw: string): string {
  const parts = raw.split(/[^A-Za-z0-9]+/).filter((p) => p.length > 0);
  const joined = parts.map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join('');
  if (joined.length === 0) return '';
  return /^[0-9]/.test(joined) ? `X${joined}` : joined;
}

/** 同一文档内去重的标识符池 */
export function makeIdentPool(): (raw: string, fallback: string) => string {
  const used = new Map<string, number>();
  return (raw: string, fallback: string): string => {
    const base = asciiIdent(raw, fallback);
    const count = used.get(base) ?? 0;
    used.set(base, count + 1);
    return count === 0 ? base : `${base}_${count}`;
  };
}

/** 文件名 / 类名根：取自 meta.source、meta.style，缺失回退 GameUIFromIR */
export function docClassName(ir: IrDoc): string {
  const raw = ir.meta.source ?? ir.meta.style ?? '';
  const pascal = pascalAscii(raw);
  return `GameUI${pascal.length > 0 ? pascal : 'FromIR'}`;
}

function sortByZ(layers: readonly IrLayer[]): IrLayer[] {
  return [...layers].sort((a, b) => a.z_index - b.z_index || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** 取某父节点下的子层，按 z_index 升序（UGUI/UMG 后加的在上层） */
export function childrenOf(layers: readonly IrLayer[], parentId: string | null): IrLayer[] {
  const kids: IrLayer[] = [];
  for (const layer of layers) {
    const pid = layer.parent_id === undefined ? null : layer.parent_id;
    if (pid === parentId) kids.push(layer);
  }
  return sortByZ(kids);
}

/** 顶层容器层：parent_id 为 null 或指向不存在的节点 */
export function docRoots(layers: readonly IrLayer[]): IrLayer[] {
  const ids = new Set(layers.map((l) => l.id));
  return sortByZ(layers.filter((l) => l.parent_id === null || l.parent_id === undefined || !ids.has(l.parent_id)));
}

/**
 * 选区过滤：selectedIds 非空时只保留这些节点及其后代。
 * 返回的 roots 是“父节点未被选中”的节点 → 生成时挂到 root 容器；其余未选中节点进 omitted。
 */
export function selectIrLayers(ir: IrDoc, selectedIds?: readonly string[]): IrSelection {
  const layers = ir.layers;
  const byId = new Map<string, IrLayer>();
  for (const layer of layers) {
    if (!byId.has(layer.id)) byId.set(layer.id, layer);
  }

  const seeds = (selectedIds ?? []).filter((id) => byId.has(id));
  if (seeds.length === 0) {
    return {
      kept: [...layers],
      roots: docRoots(layers),
      omitted: [],
      crossParent: false,
      filtered: false,
    };
  }

  const keptIds = new Set<string>();
  const stack: string[] = [...seeds];
  while (stack.length > 0) {
    const id = stack.pop();
    if (id === undefined || keptIds.has(id)) continue;
    const layer = byId.get(id);
    if (layer === undefined) continue;
    keptIds.add(id);
    for (const child of childrenOf(layers, id)) stack.push(child.id);
  }

  // 祖先只作为容器，不算“被省略的兄弟节点”
  const ancestorIds = new Set<string>();
  for (const id of keptIds) {
    let cursor = byId.get(id)?.parent_id ?? null;
    let guard = 0;
    while (cursor !== null && guard < 512) {
      ancestorIds.add(cursor);
      cursor = byId.get(cursor)?.parent_id ?? null;
      guard += 1;
    }
  }

  const kept = layers.filter((l) => keptIds.has(l.id));
  const omitted = layers
    .filter((l) => !keptIds.has(l.id) && !ancestorIds.has(l.id) && l.id !== ROOT_ID)
    .map((l) => l.id);
  const roots = sortByZ(kept.filter((l) => l.parent_id === null || l.parent_id === undefined || !keptIds.has(l.parent_id)));
  const parentKeys = new Set(roots.map((l) => l.parent_id ?? ROOT_ID));

  return { kept, roots, omitted, crossParent: parentKeys.size > 1, filtered: true };
}

/** 由图层集合与根节点还原生成树（带环保护） */
export function buildForest(layers: readonly IrLayer[], roots: readonly IrLayer[]): LayerNode[] {
  const visited = new Set<string>();
  const walk = (layer: IrLayer, depth: number): LayerNode => {
    visited.add(layer.id);
    const node: LayerNode = { layer, children: [] };
    if (depth < 64) {
      for (const child of childrenOf(layers, layer.id)) {
        if (!visited.has(child.id)) node.children.push(walk(child, depth + 1));
      }
    }
    return node;
  };
  const forest: LayerNode[] = [];
  for (const root of sortByZ(roots)) {
    if (!visited.has(root.id)) forest.push(walk(root, 0));
  }
  return forest;
}

/* ────────────────────────── uGUI 生成 ────────────────────────── */

const SPRITE_TYPES: ReadonlySet<string> = new Set([
  'image', 'icon', 'background', 'decoration', 'card', 'badge', 'bar', 'progress_bar',
  'slider', 'joystick', 'minimap', 'animation_frame', 'button',
]);

const CONTAINER_TYPES: ReadonlySet<string> = new Set([
  'page', 'group', 'container', 'popup', 'toast', 'tooltip', 'list', 'list_item',
]);

type UguiKind = 'text' | 'button' | 'input' | 'list' | 'slider' | 'minimap' | 'image';

function uguiKind(layer: IrLayer): UguiKind {
  switch (layer.type) {
    case 'text':
    case 'label':
      return 'text';
    case 'button':
      return 'button';
    case 'input':
      return 'input';
    case 'list':
    case 'list_item':
      return 'list';
    case 'bar':
    case 'progress_bar':
    case 'slider':
      return 'slider';
    case 'minimap':
      return 'minimap';
    default:
      return 'image';
  }
}

interface UguiContext {
  canvas: CanvasSize;
  taskType: IrDoc['task_type'];
  pool: (raw: string, fallback: string) => string;
  addTodo: (msg: string) => void;
  addComponent: (name: string) => void;
  addAsset: (name: string) => void;
  usesText: boolean;
}

function alignName(align: 'left' | 'center' | 'right'): string {
  switch (align) {
    case 'left':
      return 'Left';
    case 'right':
      return 'Right';
    default:
      return 'Center';
  }
}

function textExpression(layer: IrLayer, ctx: UguiContext): { expr: string; comment: string | null } {
  const key = layer.localization_key;
  if (key !== null && key !== undefined && key.length > 0) {
    return { expr: `L10n.Get("${escString(key, '"')}")`, comment: `// localization_key=${key}` };
  }
  ctx.addTodo(`TODO: ${layer.asset_name} 的 localization_key 缺失（已回退原文/占位，不编造 key）`);
  if (layer.text !== null && layer.text !== undefined && layer.text.length > 0) {
    return { expr: `"${escString(layer.text, '"')}"`, comment: '/* TODO: localization_key */' };
  }
  return { expr: 'string.Empty', comment: '/* TODO: localization_key & text 均缺失 */' };
}

function emitFill(target: string, layer: IrLayer, ctx: UguiContext, lines: string[]): void {
  const fill = layer.style.fill;
  if (fill !== null && fill.length > 0) {
    lines.push(`        ${target}.color = ${hexToUnity32(fill)};`);
  } else {
    lines.push(`        ${target}.color = Color.magenta; /* TODO: style.fill 缺失 */`);
    ctx.addTodo(`TODO: ${layer.asset_name} 的 style.fill 缺失（代码中以 Color.magenta 占位，不表示设计值）`);
  }
  const opacity = layer.style.opacity;
  if (opacity !== null && Number.isFinite(opacity)) {
    lines.push(
      `        ${target}.color = new Color(${target}.color.r, ${target}.color.g, ${target}.color.b, ${fmt(opacity)}f); // style.opacity`,
    );
  }
}

function shade(hex: string, factor: number): string {
  const { r, g, b, a } = parseHex(hex);
  const mix = (v: number): number =>
    Math.max(0, Math.min(255, Math.round(factor >= 1 ? v + (255 - v) * (factor - 1) : v * factor)));
  return `new Color32(${mix(r)}, ${mix(g)}, ${mix(b)}, ${Math.round(a * 255)})`;
}

function emitStateColors(layer: IrLayer, ctx: UguiContext, lines: string[]): void {
  const fill = layer.style.fill;
  if (layer.type !== 'button' || fill === null || layer.state === 'default' || layer.state === 'static') return;
  lines.push('        // state 变体 → ColorBlock（颜色由 style.fill 派生，非臆造）');
  lines.push('        var colors = btn.colors;');
  lines.push(`        colors.normalColor = ${hexToUnity32(fill)};`);
  lines.push(`        colors.highlightedColor = ${shade(fill, 1.15)};`);
  lines.push(`        colors.pressedColor = ${shade(fill, 0.85)};`);
  lines.push('        colors.disabledColor = new Color32(128, 128, 128, 255);');
  lines.push('        btn.colors = colors;');
  ctx.addTodo(`TODO: ${layer.asset_name} 的 state=${layer.state} 已映射为 ColorBlock，需美术确认派生色`);
}

function emitRadius(layer: IrLayer, ctx: UguiContext, lines: string[]): void {
  const radius = layer.style.radius;
  if (radius !== null && Number.isFinite(radius)) {
    if (radius > 0) {
      lines.push(
        `        // style.radius=${fmt(radius)} —— UGUI 无圆角属性：改用九宫格 Sprite（Image.Type.Sliced）或 Mask+Image`,
      );
      lines.push('        img.type = Image.Type.Sliced;');
      ctx.addTodo(
        `TODO: ${layer.asset_name} 的 style.radius=${fmt(radius)} 需要九宫格 Sprite（当前仅注释 + Sliced 标记）`,
      );
    }
    // radius=0 不需要九宫格，不推 todo
  } else {
    lines.push('        /* TODO: style.radius 缺失 —— 未推测圆角 */');
    ctx.addTodo(`TODO: ${layer.asset_name} 的 style.radius 缺失`);
  }
  const nine = layer.asset.nineSlice;
  if (nine !== null && nine !== undefined) {
    lines.push(
      `        // asset.nineSlice: L=${nine.left} T=${nine.top} R=${nine.right} B=${nine.bottom} —— Sprite Editor 设 Border 后使用 Sliced`,
    );
    lines.push('        img.type = Image.Type.Sliced;');
    ctx.addTodo(
      `TODO: ${layer.asset_name} 的 asset.nineSlice 需要 9-slice Sprite（border L${nine.left} T${nine.top} R${nine.right} B${nine.bottom}）`,
    );
  }
}

function emitFrameHints(layer: IrLayer, ctx: UguiContext, lines: string[]): void {
  if (layer.style.stroke !== null) {
    lines.push(`        var outline = go.AddComponent<Outline>(); // style.stroke=${layer.style.stroke}`);
    lines.push(`        outline.effectColor = ${hexToUnity32(layer.style.stroke)};`);
    ctx.addComponent('Outline');
  }
  if (layer.style.shadow !== null) {
    lines.push(`        var shadow = go.AddComponent<Shadow>(); // style.shadow=${layer.style.shadow}`);
    lines.push('        shadow.effectDistance = new Vector2(0f, -4f); // 距离缺失，仅方向占位');
    ctx.addComponent('Shadow');
    ctx.addTodo(`TODO: ${layer.asset_name} 的 style.shadow 只给出 CSS 值，offset/blur 需人工换算`);
  }
  const format = layer.asset.exportFormat;
  if (format !== null && format !== undefined) {
    lines.push(`        // asset.exportFormat=${format} —— TextureImporter: textureType=Sprite, alphaIsTransparency=true`);
  }
  if (layer.part_type !== 'unknown') {
    lines.push(`        // part_type=${layer.part_type} → 骨骼命名 Bone_${layer.part_type}`);
  }
  if (layer.slot !== 'unknown') {
    lines.push(`        // slot=${layer.slot} → 挂点节点 Slot_${layer.slot}`);
  }
  if (layer.swap_slot !== null) {
    lines.push(`        // swap_slot=${layer.swap_slot} → 换装接口由 EquipmentSlot 统一替换 Sprite`);
    ctx.addTodo(`TODO: ${layer.asset_name} 的 swap_slot=${layer.swap_slot} 需要换装接口`);
  }
  if (layer.expression_slot !== null) {
    lines.push(`        // expression_slot=${layer.expression_slot} → FaceController.SetExpression(slot, sprite)`);
    ctx.addTodo(`TODO: ${layer.asset_name} 的 expression_slot=${layer.expression_slot} 需要表情接口`);
  }
}

function emitLabelChild(layer: IrLayer, ctx: UguiContext, lines: string[]): void {
  const text = textExpression(layer, ctx);
  ctx.usesText = true;
  ctx.addComponent('TextMeshProUGUI');
  lines.push('        // 按钮文案子节点');
  lines.push('        var labelGo = new GameObject("label");');
  lines.push('        labelGo.transform.SetParent(go.transform, false);');
  lines.push('        var labelRt = labelGo.AddComponent<RectTransform>();');
  lines.push('        labelRt.anchorMin = Vector2.zero;');
  lines.push('        labelRt.anchorMax = Vector2.one;');
  lines.push('        labelRt.offsetMin = Vector2.zero;');
  lines.push('        labelRt.offsetMax = Vector2.zero;');
  lines.push('        var labelText = labelGo.AddComponent<TMPro.TextMeshProUGUI>();');
  lines.push(`        labelText.text = ${text.expr};${text.comment === null ? '' : ` ${text.comment}`}`);
  const fontSize = layer.style.typography?.fontSize ?? null;
  if (fontSize !== null && Number.isFinite(fontSize)) {
    lines.push(`        labelText.fontSize = ${fmt(fontSize)}f;`);
  }
  lines.push('        labelText.alignment = TextAlignmentOptions.Center;');
}

function emitUguiNode(node: LayerNode, ident: string, childIdents: readonly string[], ctx: UguiContext): string {
  const layer = node.layer;
  const lines: string[] = [];
  const boneName = ctx.taskType === 'character' && layer.part_type !== 'unknown' ? `Bone_${layer.part_type}` : '';
  const goName = boneName.length > 0 ? boneName : layer.asset_name.length > 0 ? layer.asset_name : layer.id;

  lines.push(
    `    // ${layer.asset_name} — type=${layer.type} role=${layer.role} z=${layer.z_index}` +
      (layer.uncertain ? '（uncertain：需人工复核）' : ''),
  );
  lines.push(`    private void Build_${ident}(Transform parent)`);
  lines.push('    {');
  lines.push(`        var go = new GameObject("${escString(goName, '"')}");`);
  lines.push('        go.transform.SetParent(parent, false);');
  lines.push('        var rt = go.AddComponent<RectTransform>();');
  ctx.addComponent('RectTransform');

  const rect = pxRect(layer.bbox, ctx.canvas);
  if (rect !== null) {
    const center = toCenterAnchor(rect, ctx.canvas);
    lines.push('        // anchorMin/anchorMax 由 bbox 推导；本项目绝对定位，锚点统一 (0,0)');
    lines.push('        rt.anchorMin = Vector2.zero;');
    lines.push('        rt.anchorMax = Vector2.zero;');
    const pivot = layer.asset.pivot;
    if (pivot !== null && pivot !== undefined) {
      lines.push(`        rt.pivot = new Vector2(${fmt(pivot[0])}f, ${fmt(1 - pivot[1])}f); // asset.pivot，Y 轴翻转`);
    } else {
      lines.push('        rt.pivot = new Vector2(0.5f, 0.5f); // asset.pivot 缺失，中心枢轴');
    }
    lines.push(`        rt.anchoredPosition = new Vector2(${fmt(center.cx)}f, ${fmt(center.cy)}f);`);
    lines.push(`        rt.sizeDelta = new Vector2(${fmt(rect.w)}f, ${fmt(rect.h)}f);`);
  } else {
    lines.push('        /* TODO: bbox 缺失或非法 —— 未设置 anchoredPosition / sizeDelta */');
    ctx.addTodo(`TODO: ${layer.asset_name} 的 bbox 缺失或非法`);
  }

  lines.push('');
  const kind = uguiKind(layer);
  if (kind === 'text') {
    ctx.usesText = true;
    ctx.addComponent('TextMeshProUGUI');
    lines.push('        var txt = go.AddComponent<TMPro.TextMeshProUGUI>();');
    const text = textExpression(layer, ctx);
    lines.push(`        txt.text = ${text.expr};${text.comment === null ? '' : ` ${text.comment}`}`);
    const typography = layer.style.typography;
    const fontSize = typography === null ? null : typography.fontSize;
    if (fontSize !== null && Number.isFinite(fontSize)) {
      lines.push(`        txt.fontSize = ${fmt(fontSize)}f;`);
    } else {
      lines.push('        /* TODO: style.typography.fontSize 缺失 —— 不推测字号 */');
      ctx.addTodo(`TODO: ${layer.asset_name} 的 style.typography.fontSize 缺失`);
    }
    const textColor = typography === null ? null : typography.color;
    if (textColor !== null && textColor.length > 0) {
      lines.push(`        txt.color = ${hexToUnity32(textColor)};`);
    } else {
      lines.push('        /* TODO: style.typography.color 缺失 —— 不推测文字颜色 */');
      ctx.addTodo(`TODO: ${layer.asset_name} 的 style.typography.color 缺失`);
    }
    const align = typography === null ? null : typography.align;
    if (align !== null) {
      lines.push(`        txt.alignment = TextAlignmentOptions.${alignName(align)};`);
    }
    const family = typography === null ? null : typography.fontFamily;
    if (family !== null && family.length > 0) {
      lines.push(`        // fontFamily=${family} —— 需导入 TMP_FontAsset 后赋给 txt.font`);
      ctx.addTodo(`TODO: ${layer.asset_name} 的 fontFamily=${family} 需要导入字体资源`);
    }
  } else if (kind === 'button') {
    ctx.addComponent('Image');
    ctx.addComponent('Button');
    lines.push('        var img = go.AddComponent<Image>();');
    emitFill('img', layer, ctx, lines);
    lines.push('        var btn = go.AddComponent<Button>();');
    emitStateColors(layer, ctx, lines);
    emitRadius(layer, ctx, lines);
    if (layer.localization_key !== null || (layer.text !== null && layer.text.length > 0)) {
      emitLabelChild(layer, ctx, lines);
    }
  } else if (kind === 'input') {
    ctx.addComponent('Image');
    ctx.addComponent('TMP_InputField');
    lines.push('        var img = go.AddComponent<Image>();');
    emitFill('img', layer, ctx, lines);
    lines.push('        var input = go.AddComponent<TMP_InputField>();');
    lines.push('        /* TODO: TMP_InputField 的 textViewport / textComponent 需绑定子节点 */');
    ctx.addTodo(`TODO: ${layer.asset_name} 是 input，输入框的 viewport 与 textComponent 需人工绑定`);
    emitRadius(layer, ctx, lines);
  } else if (kind === 'list') {
    ctx.addComponent('ScrollRect');
    lines.push('        var scroll = go.AddComponent<ScrollRect>();');
    lines.push('        var viewportGo = new GameObject("viewport");');
    lines.push('        viewportGo.transform.SetParent(go.transform, false);');
    lines.push('        var viewportRt = viewportGo.AddComponent<RectTransform>();');
    lines.push('        viewportRt.anchorMin = Vector2.zero;');
    lines.push('        viewportRt.anchorMax = Vector2.one;');
    lines.push('        viewportRt.offsetMin = Vector2.zero;');
    lines.push('        viewportRt.offsetMax = Vector2.zero;');
    lines.push('        scroll.viewport = viewportRt;');
    lines.push('        /* TODO: ScrollRect.content 需挂 LayoutGroup + ContentSizeFitter */');
    ctx.addTodo(`TODO: ${layer.asset_name} 是列表，content 与 LayoutGroup 需人工补齐`);
  } else if (kind === 'slider') {
    ctx.addComponent('Slider');
    lines.push('        var slider = go.AddComponent<Slider>();');
    const direction = layer.layout.fillDirection ?? null;
    if (direction !== null) {
      lines.push(`        // layout.fillDirection=${direction}`);
      lines.push(`        slider.direction = Slider.Direction.${sliderDirection(direction)};`);
    } else {
      lines.push('        /* TODO: layout.fillDirection 缺失 —— 未设置 Slider.direction */');
      ctx.addTodo(`TODO: ${layer.asset_name} 的 layout.fillDirection 缺失`);
    }
    lines.push('        /* TODO: Slider 的 background / fillRect / handleRect 需绑定子节点 */');
    ctx.addTodo(`TODO: ${layer.asset_name} 是进度条，Slider 子节点需人工绑定`);
  } else if (kind === 'minimap') {
    ctx.addComponent('RawImage');
    lines.push('        var raw = go.AddComponent<RawImage>();');
    lines.push('        // minimap → RawImage + RenderTexture（资源缺失，未生成赋值）');
    ctx.addTodo(`TODO: ${layer.asset_name} 是 minimap，需提供 RenderTexture 后赋给 raw.texture`);
  } else {
    const isContainer = CONTAINER_TYPES.has(layer.type);
    const hasFill = layer.style.fill !== null && layer.style.fill.length > 0;
    if (isContainer && !hasFill) {
      lines.push('        // 容器且 style.fill 为 null —— 不生成 Image，避免臆造背景色');
    } else {
      ctx.addComponent('Image');
      lines.push('        var img = go.AddComponent<Image>();');
      emitFill('img', layer, ctx, lines);
      emitRadius(layer, ctx, lines);
      if (SPRITE_TYPES.has(layer.type) && layer.sliceable !== false) {
        ctx.addAsset(`${layer.asset_name}.png`);
      }
    }
    if (layer.type === 'joystick') {
      lines.push('        // joystick：Unity 无内置摇杆，Image 仅作底盘占位');
      ctx.addTodo(`TODO: ${layer.asset_name} 是 joystick，需接入第三方摇杆组件`);
    }
  }

  emitFrameHints(layer, ctx, lines);

  if (childIdents.length > 0) {
    lines.push('');
    for (const child of childIdents) lines.push(`        Build_${child}(go.transform);`);
  }
  lines.push('    }');
  return lines.join('\n');
}

function sliderDirection(direction: string): string {
  switch (direction) {
    case 'right_to_left':
      return 'RightToLeft';
    case 'bottom_to_top':
      return 'BottomToTop';
    case 'top_to_bottom':
      return 'TopToBottom';
    default:
      return 'LeftToRight';
  }
}

/** IR → Unity uGUI 构建脚本（单个 .cs 文件） */
export function emitUnityUgui(ir: IrDoc, selectedIds?: readonly string[]): CodegenResult {
  const todos: string[] = [];
  const assets: string[] = [];
  const components: string[] = [];

  const addTodo = (msg: string): void => {
    if (!todos.includes(msg)) todos.push(msg);
  };
  const addComponent = (name: string): void => {
    if (!components.includes(name)) components.push(name);
  };
  const addAsset = (name: string): void => {
    if (!assets.includes(name)) assets.push(name);
  };

  const cls = docClassName(ir);
  const { canvas, todo: canvasTodo } = canvasOf(ir);
  if (canvasTodo !== null) addTodo(canvasTodo);

  const selection = selectIrLayers(ir, selectedIds);
  if (selection.filtered) {
    if (selection.omitted.length > 0) {
      // 用 asset_name 而非 id，便于人读；过多时截断
      const nameOf = (id: string): string => ir.layers.find((l) => l.id === id)?.asset_name ?? id;
      const shown = selection.omitted.slice(0, 6).map(nameOf);
      const rest = selection.omitted.length - shown.length;
      addTodo(
        `TODO: 选区过滤省略 ${selection.omitted.length} 个未选中节点：${shown.join(', ')}${
          rest > 0 ? ` 等 ${rest} 个` : ''
        }（未生成代码）`,
      );
    }
    if (selection.crossParent) {
      addTodo('TODO: 选区跨多个父级，生成代码统一用 root 作为容器');
    }
  }

  const layers = selection.filtered ? selection.kept : [...ir.layers];
  const roots = selection.filtered ? selection.roots : docRoots(layers);
  const forest = buildForest(layers, roots);

  addComponent('Canvas');
  addComponent('CanvasScaler');

  const ctx: UguiContext = {
    canvas,
    taskType: ir.task_type,
    pool: makeIdentPool(),
    addTodo,
    addComponent,
    addAsset,
    usesText: false,
  };

  const methods: string[] = [];
  const walk = (node: LayerNode): string => {
    const ident = ctx.pool(node.layer.id, 'layer');
    const childIdents = node.children.map((child) => walk(child));
    methods.push(emitUguiNode(node, ident, childIdents, ctx));
    return ident;
  };
  const rootIdents = forest.map((node) => walk(node));

  const out: string[] = [];
  out.push('// Generated by GameUI Studio — IR → Unity uGUI');
  out.push(`// source: ${ir.meta.source ?? 'unknown'} | task_type: ${ir.task_type} | target: unity_ugui`);
  out.push(`// 画布: ${fmt(canvas.w)}x${fmt(canvas.h)}（bbox 为 0-1 归一化，× 画布尺寸 = 像素）`);
  out.push('// 绝对定位：anchorMin/anchorMax 全 0，anchoredPosition 取 bbox 中心点（画布中心为原点，Y 向上）');
  out.push('// 占位符约定：Color.magenta 与 /* TODO: xxx */ 表示 IR 缺失字段，不表示设计取值');
  out.push('using TMPro;');
  out.push('using UnityEngine;');
  out.push('using UnityEngine.UI;');
  out.push('');
  out.push(`public class ${cls} : MonoBehaviour`);
  out.push('{');
  out.push(`    public const float DesignWidth = ${fmt(canvas.w)}f;`);
  out.push(`    public const float DesignHeight = ${fmt(canvas.h)}f;`);
  out.push('');
  out.push('    private void Awake()');
  out.push('    {');
  out.push('        Build();');
  out.push('    }');
  out.push('');
  out.push('    public void Build()');
  out.push('    {');
  out.push('        var canvas = gameObject.GetComponent<Canvas>();');
  out.push('        if (canvas == null) canvas = gameObject.AddComponent<Canvas>();');
  out.push('        canvas.renderMode = RenderMode.ScreenSpaceOverlay;');
  out.push('');
  out.push('        var scaler = gameObject.GetComponent<CanvasScaler>();');
  out.push('        if (scaler == null) scaler = gameObject.AddComponent<CanvasScaler>();');
  out.push('        scaler.uiScaleMode = CanvasScaler.ScaleMode.ScaleWithScreenSize;');
  out.push(`        scaler.referenceResolution = new Vector2(${fmt(canvas.w)}f, ${fmt(canvas.h)}f);`);
  if (selection.filtered) {
    out.push('        // 已按选区过滤，仅生成选中子树');
  }
  if (rootIdents.length === 0) {
    out.push('        /* TODO: 选区为空或 IR 不含图层 —— 未生成任何控件 */');
    addTodo('TODO: 没有可生成的图层');
  } else {
    for (const ident of rootIdents) out.push(`        Build_${ident}(transform);`);
  }
  out.push('    }');
  out.push('');
  for (const method of methods) {
    out.push(method);
    out.push('');
  }
  out.push('}');

  if (ctx.usesText) {
    out.push('');
    out.push('/// <summary>本地化占位：接入项目实际本地化系统时替换 Get 实现</summary>');
    out.push('public static class L10n');
    out.push('{');
    out.push('    public static string Get(string key)');
    out.push('    {');
    out.push('        return key; // TODO: 接入项目本地化表');
    out.push('    }');
    out.push('}');
  }

  return {
    files: [{ path: `${cls}.cs`, content: `${out.join('\n')}\n` }],
    assets,
    components,
    todos,
  };
}

/* ────────────────────────── Animator 生成 ────────────────────────── */

function emitUnityClip(action: IrAction, className: string, addTodo: (msg: string) => void): string {
  const lines: string[] = [];
  lines.push('// Generated by GameUI Studio — IR → Unity AnimationClip 占位');
  lines.push(
    `// action=${action.action_id} type=${action.action_type} duration=${fmt(action.duration)}s fps=${fmt(action.fps)} loop=${String(action.loop)} root_motion=${String(action.root_motion)}`,
  );
  lines.push('using UnityEngine;');
  lines.push('');
  lines.push('#if UNITY_EDITOR');
  lines.push('using UnityEditor;');
  lines.push('#endif');
  lines.push('');
  lines.push(`public static class ${className}`);
  lines.push('{');
  lines.push(`    public const string ActionId = "${escString(action.action_id, '"')}";`);
  lines.push(`    public const string ActionName = "${escString(action.action_name, '"')}";`);
  lines.push(`    public const string ActionType = "${action.action_type}";`);
  lines.push(`    public const float Duration = ${fmt(action.duration)}f;`);
  lines.push(`    public const float Fps = ${fmt(action.fps)}f;`);
  lines.push(`    public const bool Loop = ${action.loop ? 'true' : 'false'};`);
  lines.push(`    public const bool RootMotion = ${action.root_motion ? 'true' : 'false'};`);
  lines.push('');
  lines.push('    // key_poses：时间(秒) + 姿态名');
  lines.push('    public struct KeyPose');
  lines.push('    {');
  lines.push('        public readonly float Time;');
  lines.push('        public readonly string PoseName;');
  lines.push('        public KeyPose(float time, string poseName)');
  lines.push('        {');
  lines.push('            Time = time;');
  lines.push('            PoseName = poseName;');
  lines.push('        }');
  lines.push('    }');
  lines.push('');
  if (action.key_poses.length === 0) {
    lines.push('    /* TODO: key_poses 缺失 —— 未推测关键帧 */');
    lines.push('    public static readonly KeyPose[] KeyPoses = new KeyPose[0];');
    addTodo(`TODO: ${action.action_id} 的 key_poses 缺失`);
  } else {
    lines.push('    public static readonly KeyPose[] KeyPoses = new KeyPose[]');
    lines.push('    {');
    for (const pose of action.key_poses) {
      lines.push(`        new KeyPose(${fmt(pose.time)}f, "${escString(pose.pose_name, '"')}"),`);
    }
    lines.push('    };');
  }
  lines.push('');
  lines.push('    // hitboxes：判定框配置（bbox 为 0-1 归一化）');
  lines.push('    public struct HitboxDef');
  lines.push('    {');
  lines.push('        public readonly float TimeStart;');
  lines.push('        public readonly float TimeEnd;');
  lines.push('        public readonly string Shape;');
  lines.push('        public readonly Rect Bbox;');
  lines.push('        public readonly string DamageType;');
  lines.push('        public HitboxDef(float timeStart, float timeEnd, string shape, Rect bbox, string damageType)');
  lines.push('        {');
  lines.push('            TimeStart = timeStart;');
  lines.push('            TimeEnd = timeEnd;');
  lines.push('            Shape = shape;');
  lines.push('            Bbox = bbox;');
  lines.push('            DamageType = damageType;');
  lines.push('        }');
  lines.push('    }');
  lines.push('');
  if (action.hitboxes.length === 0) {
    lines.push('    /* TODO: hitboxes 缺失 —— 未生成判定框 */');
    lines.push('    public static readonly HitboxDef[] Hitboxes = new HitboxDef[0];');
    addTodo(`TODO: ${action.action_id} 的 hitboxes 缺失`);
  } else {
    lines.push('    public static readonly HitboxDef[] Hitboxes = new HitboxDef[]');
    lines.push('    {');
    for (const box of action.hitboxes) {
      const [bx, by, bw, bh] = box.bbox;
      const damage = box.damageType === null ? 'null' : `"${escString(box.damageType, '"')}"`;
      lines.push(
        `        new HitboxDef(${fmt(box.timeStart)}f, ${fmt(box.timeEnd)}f, "${box.shape}", new Rect(${bx}f, ${by}f, ${bw}f, ${bh}f), ${damage}),`,
      );
    }
    lines.push('    };');
  }
  lines.push('');
  if (action.cancel_window !== null) {
    const cancel = action.cancel_window;
    lines.push(`    // cancel_window: ${fmt(cancel.start)}s ~ ${fmt(cancel.end)}s —— 可取消至 [${cancel.cancelTo.join(', ')}]`);
  } else {
    lines.push('    // TODO: cancel_window 缺失 —— 未推测取消窗口');
    addTodo(`TODO: ${action.action_id} 的 cancel_window 缺失`);
  }
  if (action.bones.length > 0) {
    lines.push('    // bones（来自 IR，仅提示层级，未生成 Transform）');
    for (const bone of action.bones) {
      const parent = bone.parentBone === null ? 'none' : bone.parentBone;
      const range =
        bone.rotationRangeHint === null
          ? 'range=? /* TODO: rotationRangeHint 缺失 */'
          : `range=${bone.rotationRangeHint[0]}..${bone.rotationRangeHint[1]}`;
      lines.push(`    //   ${bone.boneName} parent=${parent} ${range}`);
    }
  }
  if (action.notes !== null) {
    lines.push(`    // notes: ${action.notes}`);
  }
  if (action.uncertain) {
    lines.push('    // uncertain=true —— 该动作需人工复核');
    addTodo(`TODO: ${action.action_id} 标记 uncertain，需人工复核`);
  }
  lines.push('');
  lines.push('#if UNITY_EDITOR');
  lines.push('    public static AnimationClip CreateClip()');
  lines.push('    {');
  lines.push('        var clip = new AnimationClip { name = ActionName, frameRate = Fps, legacy = false };');
  lines.push('        // TODO: 曲线需由 DCC（Blender / Spine）导出后经 AnimationUtility.SetEditorCurve 写入');
  if (action.events.length === 0) {
    lines.push('        /* TODO: events 缺失 —— 未生成 AnimationEvent */');
    addTodo(`TODO: ${action.action_id} 的 events 缺失`);
  } else {
    lines.push('        var events = new AnimationEvent[]');
    lines.push('        {');
    for (const event of action.events) {
      const functionName = `On${pascalAscii(event.eventType)}`;
      const payload = event.payload === null ? '' : ` // payload=${JSON.stringify(event.payload)}`;
      lines.push(
        `            new AnimationEvent { time = ${fmt(event.time)}f, functionName = "${functionName}", stringParameter = "${escString(event.eventName, '"')}" }, // ${event.eventType}${payload}`,
      );
    }
    lines.push('        };');
    lines.push('        AnimationUtility.SetAnimationEvents(clip, events);');
  }
  lines.push('        return clip;');
  lines.push('    }');
  lines.push('#endif');
  lines.push('}');
  return `${lines.join('\n')}\n`;
}

interface NormalizedTransition {
  actionId: string;
  from: string;
  to: string;
  condition: string;
  priority: number;
}

const CONDITION_RE = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*(>=|<=|==|!=|>|<)\s*(-?[0-9]+(?:\.[0-9]+)?)\s*$/;

function emitCondition(
  condition: string,
  transition: NormalizedTransition,
  variable: string,
  addTodo: (msg: string) => void,
): string[] {
  const match = CONDITION_RE.exec(condition);
  if (match !== null) {
    const parameter = match[1] ?? 'param';
    const operator = match[2] ?? '>';
    const threshold = match[3] ?? '0';
    const mode =
      operator === '>' || operator === '>=' ? 'Greater' : operator === '<' || operator === '<=' ? 'Less' : operator === '!=' ? 'NotEqual' : 'Equals';
    const suffix = operator === '>=' || operator === '<=' ? `（${operator} 无对应枚举，按 ${mode} 近似）` : '';
    if (suffix.length > 0) {
      addTodo(`TODO: 条件 "${condition}" ${suffix}`);
    }
    return [
      `        ${variable}.AddCondition(AnimatorConditionMode.${mode}, ${fmt(Number(threshold))}f, "${parameter}");`,
    ];
  }
  if (condition.trim().length === 0) {
    addTodo(`TODO: ${transition.actionId} 的转换 ${transition.from} → ${transition.to} 条件为空`);
    return [`        /* TODO: 条件缺失 —— ${transition.from} → ${transition.to} 未生成 AddCondition */`];
  }
  addTodo(`TODO: 条件 "${condition}" 无法自动映射为 Animator 参数（已按 If + 参数名占位）`);
  return [`        ${variable}.AddCondition(AnimatorConditionMode.If, 0f, "${asciiIdent(condition, 'param')}"); // 原始条件: ${condition}`];
}

function emitUnityAnimatorSetup(ir: IrDoc, className: string, addTodo: (msg: string) => void): string {
  const transitions: NormalizedTransition[] = [];
  const seen = new Set<string>();
  for (const action of ir.actions) {
    for (const transition of action.state_machine) {
      const key = `${transition.fromState}|${transition.toState}|${transition.condition}|${transition.priority}`;
      if (seen.has(key)) continue;
      seen.add(key);
      transitions.push({
        actionId: action.action_id,
        from: transition.fromState,
        to: transition.toState,
        condition: transition.condition,
        priority: transition.priority,
      });
    }
  }
  transitions.sort((a, b) => a.priority - b.priority || a.from.localeCompare(b.from) || a.to.localeCompare(b.to));

  const states: string[] = [];
  for (const transition of transitions) {
    if (!states.includes(transition.from)) states.push(transition.from);
    if (!states.includes(transition.to)) states.push(transition.to);
  }

  const lines: string[] = [];
  lines.push('// Generated by GameUI Studio — IR → Unity AnimatorController 状态机');
  lines.push(`// source: ${ir.meta.source ?? 'unknown'} | target: unity_animator`);
  lines.push('#if UNITY_EDITOR');
  lines.push('using UnityEditor;');
  lines.push('using UnityEditor.Animations;');
  lines.push('#endif');
  lines.push('using UnityEngine;');
  lines.push('');
  lines.push('#if UNITY_EDITOR');
  lines.push(`public static class ${className}`);
  lines.push('{');
  if (ir.actions.length === 0) {
    lines.push('    // TODO: ir.actions 为空 —— 未生成状态与转换');
    lines.push('');
  }
  lines.push('    public static void Configure(AnimatorController controller)');
  lines.push('    {');
  if (transitions.length === 0) {
    lines.push('        // TODO: ir.actions 未提供可用的 state_machine —— 状态与转换留空，避免臆造');
  } else {
    lines.push('        if (controller.layers.Length == 0)');
    lines.push('        {');
    lines.push('            // TODO: controller 没有 layer，无法添加状态');
    lines.push('            return;');
    lines.push('        }');
    lines.push('');
    lines.push('        var machine = controller.layers[0].stateMachine;');
    lines.push('');
    lines.push('        // 状态（由 ir.actions[].state_machine 推导）');
    for (const state of states) {
      lines.push(`        var state_${state} = machine.AddState("${state}");`);
    }
    lines.push('');
    lines.push('        // 转换（按 priority 升序）');
    const usedNames = makeIdentPool();
    for (const transition of transitions) {
      const name = usedNames(`transition_${transition.from}_${transition.to}`, 'transition');
      lines.push(`        // [${transition.actionId}] ${transition.from} → ${transition.to} priority=${transition.priority}`);
      lines.push(`        var ${name} = state_${transition.from}.AddTransition(state_${transition.to});`);
      lines.push(`        ${name}.hasExitTime = false;`);
      lines.push(`        ${name}.duration = 0.1f; // 过渡时长缺失，取 0.1s 占位`);
      for (const condition of emitCondition(transition.condition, transition, name, addTodo)) {
        lines.push(condition);
      }
    }
  }
  lines.push('    }');
  lines.push('');
  lines.push('    public static AnimatorController Create(string assetPath)');
  lines.push('    {');
  lines.push('        var controller = AnimatorController.CreateAnimatorControllerAtPath(assetPath);');
  lines.push('        Configure(controller);');
  lines.push('        return controller;');
  lines.push('    }');
  lines.push('}');
  lines.push('#endif');
  return `${lines.join('\n')}\n`;
}

/** IR → Unity AnimationClip 占位 + AnimatorController 状态机（每个 action 一个 .cs，外加状态机 .cs） */
export function emitUnityAnimator(ir: IrDoc, selectedIds?: readonly string[]): CodegenResult {
  const todos: string[] = [];
  const components: string[] = [];
  const assets: string[] = [];

  const addTodo = (msg: string): void => {
    if (!todos.includes(msg)) todos.push(msg);
  };

  const cls = docClassName(ir);
  if (selectedIds !== undefined && selectedIds.length > 0) {
    addTodo('TODO: 选区过滤只作用于 UI 图层；Animator 生成忽略 selectedIds');
  }
  if (ir.actions.length === 0) {
    addTodo('TODO: ir.actions 为空 —— 未生成 AnimationClip 与动画状态');
  }

  const files: Array<{ path: string; content: string }> = [];
  const pool = makeIdentPool();
  for (const action of ir.actions) {
    const ident = pool(action.action_id, 'action');
    const className = `Clip_${ident}`;
    if (!components.includes(className)) components.push(className);
    files.push({ path: `Actions/${className}.cs`, content: emitUnityClip(action, className, addTodo) });
  }

  const setupClass = `${cls}AnimatorSetup`;
  components.push(setupClass);
  files.push({ path: `Animator/${setupClass}.cs`, content: emitUnityAnimatorSetup(ir, setupClass, addTodo) });

  for (const action of ir.actions) {
    if (action.root_motion) {
      addTodo(`TODO: ${action.action_id} 的 root_motion=true —— 需在 Animator 上勾选 Apply Root Motion`);
    }
  }

  return { files, assets, components, todos };
}
