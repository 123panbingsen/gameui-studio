/**
 * Godot 4 导出器 — 生成合法的 .tscn 场景文件（ext_resource/sub_node 结构）
 * 锚点元素：显式 anchor_left/top/right/bottom + offset_*（offset 从锚点出发，Y 向下）
 */
import type { Exporter, ExportResult, ExportContext } from './base';
import { resolveElements } from '../core/scene-graph';
import { godotControl, resolveAssetPath } from './base';
import { hexToGodot, escString, PRESET_AXES, anchorExtents } from '../core/geometry';
import type { Page, Element } from '../core/types';

/** 锚点元素：Godot 锚点分数（start=0 / center=0.5 / end=1 / stretch=0..1）与 offset 四元组 */
function godotAnchorProps(el: Element, page: Page): string[] {
  const axes = PRESET_AXES[el.anchor!.preset];
  const ext = anchorExtents(el, page);
  const m = el.anchor!.margin ?? { left: ext.left, top: ext.top, right: ext.right, bottom: ext.bottom };
  const cx = el.x + el.w / 2 - page.w / 2;
  const cy = el.y + el.h / 2 - page.h / 2;

  const frac = (plan: 'start' | 'end' | 'center'): string => (plan === 'start' ? '0.0' : plan === 'end' ? '1.0' : '0.5');
  const anchorLeft = axes.h === 'stretch' ? '0.0' : frac(axes.h);
  const anchorRight = axes.h === 'stretch' ? '1.0' : frac(axes.h);
  const anchorTop = axes.v === 'stretch' ? '0.0' : frac(axes.v);
  const anchorBottom = axes.v === 'stretch' ? '1.0' : frac(axes.v);

  // offset 从对应锚点到矩形边：start 轴 offsetLeft = x / offsetRight = x+w；end 轴取负；center 用中心偏移；stretch 用边距
  let offL: number;
  let offR: number;
  if (axes.h === 'stretch') {
    offL = m.left;
    offR = -m.right;
  } else if (axes.h === 'start') {
    offL = el.x;
    offR = el.x + el.w;
  } else if (axes.h === 'end') {
    offL = -(ext.right + el.w);
    offR = -ext.right;
  } else {
    offL = cx - el.w / 2;
    offR = cx + el.w / 2;
  }

  let offT: number;
  let offB: number;
  if (axes.v === 'stretch') {
    offT = m.top;
    offB = -m.bottom;
  } else if (axes.v === 'start') {
    offT = el.y;
    offB = el.y + el.h;
  } else if (axes.v === 'end') {
    offT = -(ext.bottom + el.h);
    offB = -ext.bottom;
  } else {
    offT = cy - el.h / 2;
    offB = cy + el.h / 2;
  }

  return [
    `anchor_left = ${anchorLeft}`,
    `anchor_top = ${anchorTop}`,
    `anchor_right = ${anchorRight}`,
    `anchor_bottom = ${anchorBottom}`,
    `offset_left = ${offL.toFixed(1)}`,
    `offset_top = ${offT.toFixed(1)}`,
    `offset_right = ${offR.toFixed(1)}`,
    `offset_bottom = ${offB.toFixed(1)}`,
  ];
}

export const godotExporter: Exporter = {
  id: 'godot',
  name: 'Godot 4',
  description: '.tscn 场景：Control 树（可直接放进场景）',
  icon: '🤖',
  run(page: Page, ctx?: ExportContext): ExportResult {
    const root = `GameUI_${page.name.replace(/[^A-Za-z0-9_]/g, '_')}`;
    const lines: string[] = [];

    const els = resolveElements(page);
    // 图片资产 → ext_resource 声明（按路径去重，多元素共用同一资源）；元素 id → 资源 id 稳定映射
    const resIdOf = new Map<string, string>();
    const extLines: string[] = [];
    const idByPath = new Map<string, string>();
    for (const el of els) {
      const assetPath = resolveAssetPath(el, ctx);
      if (!assetPath) continue;
      const id = idByPath.get(assetPath) ?? String(extLines.length + 1);
      if (!idByPath.has(assetPath)) {
        idByPath.set(assetPath, id);
        extLines.push(`[ext_resource type="Texture2D" path="res://${assetPath}" id="${id}"]`);
      }
      resIdOf.set(el.id, id);
    }

    lines.push(`[gd_scene load_steps=${extLines.length + 1} format=3]`);
    lines.push('');
    for (const ext of extLines) lines.push(ext);
    if (extLines.length > 0) lines.push('');

    lines.push(`[node name="${root}" type="Control"]`);
    lines.push(`layout_mode = 3`);
    lines.push(`anchors_preset = 15`);
    lines.push(`anchor_right = 1.0`);
    lines.push(`anchor_bottom = 1.0`);
    lines.push(`offset_left = 0.0`);
    lines.push(`offset_top = 0.0`);
    lines.push(`offset_right = ${page.w}.0`);
    lines.push(`offset_bottom = ${page.h}.0`);

    els.forEach((el, i) => {
      // 九宫格图片 → NinePatchRect；普通带资源图片 → TextureRect + texture；其余沿用控件映射
      const resId = el.type === 'image' ? resIdOf.get(el.id) : undefined;
      const type = el.type === 'image' && resId && el.nineSlice ? 'NinePatchRect' : godotControl(el);
      const nodeName = `Node${i}_${el.name.replace(/[^A-Za-z0-9_]/g, '_')}`;
      const anchored = Boolean(el.anchor && el.anchor.preset !== 'top-left');
      lines.push('');
      lines.push(`[node name="${nodeName}" type="${type}" parent="."]`);
      lines.push(`layout_mode = 0`);
      if (anchored) {
        lines.push(...godotAnchorProps(el, page));
      } else {
        lines.push(`offset_left = ${el.x}.0`);
        lines.push(`offset_top = ${el.y}.0`);
        lines.push(`offset_right = ${el.x + el.w}.0`);
        lines.push(`offset_bottom = ${el.y + el.h}.0`);
      }
      switch (el.type) {
        case 'text':
          lines.push(`text = "${escString(el.text, '"')}"`);
          lines.push(`horizontal_alignment = 1`);
          lines.push(`vertical_alignment = 1`);
          break;
        case 'rect':
          lines.push(`color = Color(${hexToGodot(el.fill)})`);
          break;
        case 'image':
          if (resId) {
            lines.push(`texture = ExtResource("${resId}")`);
            if (el.nineSlice) {
              const ns = el.nineSlice;
              lines.push(`patch_margin_left = ${ns.left}`);
              lines.push(`patch_margin_top = ${ns.top}`);
              lines.push(`patch_margin_right = ${ns.right}`);
              lines.push(`patch_margin_bottom = ${ns.bottom}`);
            }
          }
          break;
        case 'ellipse':
          break;
        case 'button':
          lines.push(`text = "${escString(el.label, '"')}"`);
          break;
        case 'hotspot':
          lines.push(`flat = true`);
          break;
        case 'list':
          lines.push(`follow_focus = true`);
          break;
      }
      if (el.rotation) lines.push(`rotation_degrees = ${el.rotation}`);
    });

    return { filename: `${root}.tscn`, language: 'gdscript', code: lines.join('\n') + '\n' };
  },
};
