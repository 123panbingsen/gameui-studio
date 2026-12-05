/**
 * Cocos Creator 3.x 导出器 — TypeScript 组件
 * 锚点元素：附加 Widget 组件按边/中心对齐 + 边距（isAlign* + left/right/top/bottom / *Center）
 */
import type { Exporter, ExportResult, ExportContext } from './base';
import { resolveElements } from '../core/scene-graph';
import { cocosControl, resolveAssetPath } from './base';
import { toCenterAnchor, hexToUnity32, escString, elFill, PRESET_AXES, anchorExtents } from '../core/geometry';
import type { Page, Element } from '../core/types';

/** 锚点元素：Widget 对齐配置（父节点四边为参照） */
function cocosWidgetLines(el: Element, page: Page, n: string, idx: number): string[] {
  const axes = PRESET_AXES[el.anchor!.preset];
  const ext = anchorExtents(el, page);
  const m = el.anchor!.margin ?? { left: ext.left, top: ext.top, right: ext.right, bottom: ext.bottom };
  const cx = el.x + el.w / 2 - page.w / 2;
  const cy = el.y + el.h / 2 - page.h / 2; // 正值 = 中心偏下（Cocos Y 向上 → 取负）
  const wg = `wg${idx}`;
  const lines: string[] = [`    const ${wg} = ${n}.addComponent(Widget);`];

  if (axes.h === 'stretch') {
    lines.push(`    ${wg}.isAlignLeft = true; ${wg}.left = ${m.left};`);
    lines.push(`    ${wg}.isAlignRight = true; ${wg}.right = ${m.right};`);
  } else if (axes.h === 'start') {
    lines.push(`    ${wg}.isAlignLeft = true; ${wg}.left = ${el.x};`);
  } else if (axes.h === 'end') {
    lines.push(`    ${wg}.isAlignRight = true; ${wg}.right = ${ext.right};`);
  } else {
    lines.push(`    ${wg}.isAlignHorizontalCenter = true; ${wg}.horizontalCenter = ${cx};`);
  }

  if (axes.v === 'stretch') {
    lines.push(`    ${wg}.isAlignTop = true; ${wg}.top = ${m.top};`);
    lines.push(`    ${wg}.isAlignBottom = true; ${wg}.bottom = ${m.bottom};`);
  } else if (axes.v === 'start') {
    lines.push(`    ${wg}.isAlignTop = true; ${wg}.top = ${el.y};`);
  } else if (axes.v === 'end') {
    lines.push(`    ${wg}.isAlignBottom = true; ${wg}.bottom = ${ext.bottom};`);
  } else {
    lines.push(`    ${wg}.isAlignVerticalCenter = true; ${wg}.verticalCenter = ${-cy};`);
  }

  lines.push(`    ${wg}.alignMode = Widget.AlignMode.ON_WINDOW_RESIZE;`);
  return lines;
}

function elementCode(el: Element, page: Page, idx: number, ctx?: ExportContext): string {
  const { cx, cy } = toCenterAnchor(el, page);
  const n = `n${idx}`;
  const lines: string[] = [];
  const anchored = Boolean(el.anchor && el.anchor.preset !== 'top-left');
  lines.push(`    // ${el.name} -> cc:${cocosControl(el)}${anchored ? ` anchor:${el.anchor!.preset}` : ''}`);
  lines.push(`    const ${n} = new Node('${escString(el.name, "'")}');`);
  lines.push(`    const ut${idx} = ${n}.addComponent(UITransform);`);
  lines.push(`    ut${idx}.setContentSize(${el.w}, ${el.h});`);
  lines.push(`    ${n}.setPosition(${cx.toFixed(1)}, ${cy.toFixed(1)}, 0);`);
  if (anchored) lines.push(...cocosWidgetLines(el, page, n, idx));
  switch (el.type) {
    case 'text':
      lines.push(`    const lbl${idx} = ${n}.addComponent(Label);`);
      lines.push(`    lbl${idx}.string = '${escString(el.text, "'")}';`);
      lines.push(`    lbl${idx}.fontSize = ${el.fontSize};`);
      lines.push(`    lbl${idx}.color = ${hexToUnity32(el.color)}; // cc.Color`);
      lines.push(`    lbl${idx}.horizontalAlign = Label.HorizontalAlign.CENTER;`);
      break;
    case 'button':
    case 'hotspot':
      lines.push(`    ${n}.addComponent(Sprite); // fill: ${el.type === 'button' ? el.fill : 'transparent'}`);
      lines.push(`    const btn${idx} = ${n}.addComponent(Button);`);
      lines.push(`    btn${idx}.transition = Button.Transition.COLOR;`);
      if (el.type === 'button') {
        lines.push(`    const lbl${idx} = ${n}.addComponent(Label);`);
        lines.push(`    lbl${idx}.string = '${escString(el.label, "'")}';`);
        lines.push(`    lbl${idx}.fontSize = ${el.fontSize ?? 20};`);
        lines.push(`    lbl${idx}.color = ${hexToUnity32(el.textColor)}; // cc.Color`);
      }
      break;
    case 'list':
      lines.push(`    const sv${idx} = ${n}.addComponent(ScrollView);`);
      lines.push(`    const layout${idx} = new Node('content');`);
      lines.push(`    layout${idx}.parent = ${n};`);
      lines.push(`    const ly${idx} = layout${idx}.addComponent(Layout);`);
      lines.push(`    ly${idx}.type = Layout.Type.VERTICAL;`);
      lines.push(`    ly${idx}.spacingY = ${el.gap};`);
      lines.push(`    for (let i = 0; i < ${el.items}; i++) {`);
      lines.push(`      const item = new Node('item_' + i);`);
      lines.push(`      item.parent = layout${idx};`);
      lines.push(`      item.addComponent(UITransform).setContentSize(${el.w}, ${el.itemH});`);
      lines.push(`    }`);
      break;
    case 'image': {
      const assetPath = resolveAssetPath(el, ctx);
      lines.push(`    const sp${idx} = ${n}.addComponent(Sprite);`);
      if (assetPath) {
        const bundlePath = assetPath.replace(/^assets\//, '').replace(/\.[a-z0-9]+$/i, '');
        lines.push(`    sp${idx}.spriteFrame = null; // TODO: load '${bundlePath}/spriteFrame'（resourcesManager / bundle）`);
        if (el.nineSlice) {
          const ns = el.nineSlice;
          lines.push(`    sp${idx}.type = Sprite.Type.SLICED; // nine-slice borders: L${ns.left} T${ns.top} R${ns.right} B${ns.bottom}（SpriteFrame 配置同值）`);
        }
      } else {
        lines.push(`    // fill: ${elFill(el)}`);
      }
      break;
    }
    default:
      lines.push(`    const sp${idx} = ${n}.addComponent(Sprite);`);
      lines.push(`    // fill: ${elFill(el)}${el.type === 'rect' && el.radius > 0 ? `, cornerRadius: ${el.radius}` : ''}`);
  }
  lines.push(`    this.node.addChild(${n});`);
  return lines.join('\n');
}

export const cocosExporter: Exporter = {
  id: 'cocos',
  name: 'Cocos Creator 3.x',
  description: 'TypeScript：Node + Sprite/Label/Button/ScrollView',
  icon: '🥥',
  run(page: Page, ctx?: ExportContext): ExportResult {
    const cls = `GameUIExport${page.name.replace(/[^A-Za-z0-9_]/g, '_')}`;
    const body = resolveElements(page).map((el, i) => elementCode(el, page, i, ctx)).join('\n\n');
    const code = `// Generated by GameUI Studio — Cocos Creator 3.x (page: ${page.name})
import { _decorator, Component, Node, UITransform, Sprite, Label, Button, ScrollView, Layout, Color, Vec3, Widget } from 'cc';
const { ccclass } = _decorator;

@ccclass('${cls}')
export class ${cls} extends Component {
  start() {
${body}
  }
}
`;
    return { filename: `${cls}.ts`, language: 'typescript', code };
  },
};
