/**
 * SwiftUI 导出器 — Swift View
 * 锚点元素：页面含锚点元素时用 GeometryReader 包裹 ZStack，锚点子项按边距/中心偏移计算 position/frame
 */
import type { Exporter, ExportResult, ExportContext } from './base';
import { resolveElements } from '../core/scene-graph';
import { resolveAssetPath } from './base';
import { hexToSwift, escString, elFill, elRadius, PRESET_AXES, anchorExtents } from '../core/geometry';
import type { Page, Element } from '../core/types';

function fmt(n: number): string {
  const v = Number(n.toFixed(2));
  return String(v);
}

/** 图片资产视图：Image(slug).resizable()（九宫格带 capInsets）；无资产回退矩形 */
function swiftuiImageWidget(el: Element, ctx?: ExportContext): string | null {
  if (el.type !== 'image') return null;
  const assetPath = resolveAssetPath(el, ctx);
  if (!assetPath) return null;
  const slug = assetPath.replace(/^assets\//, '').replace(/\.[a-z0-9]+$/i, '');
  if (el.nineSlice) {
    const ns = el.nineSlice;
    return `Image("${slug}")\n          .resizable(capInsets: EdgeInsets(top: ${ns.top}, leading: ${ns.left}, bottom: ${ns.bottom}, trailing: ${ns.right}))`;
  }
  return `Image("${slug}")\n          .resizable()`;
}

/** 元素视图 + 定位修饰（锚点元素用 geo 尺寸计算中心与拉伸尺寸） */
function swiftuiView(el: Element, page: Page, ctx?: ExportContext): string {
  const anchor = el.anchor && el.anchor.preset !== 'top-left' ? el.anchor : null;
  const image = el.type === 'image' ? swiftuiImageWidget(el, ctx) : null;

  // 无锚点：保持原有输出（修饰符顺序不变）
  if (!anchor) {
    const pos = `.position(x: ${el.x + el.w / 2}, y: ${el.y + el.h / 2})`;
    switch (el.type) {
      case 'text':
        return `Text("${escString(el.text, '"')}")\n          .font(.system(size: ${el.fontSize}${el.bold ? ', weight: .bold' : ''}))\n          .foregroundColor(${hexToSwift(el.color)})\n          .multilineTextAlignment(.center)\n          .frame(width: ${el.w}, height: ${el.h})${pos}`;
      case 'button':
        return `Button("${escString(el.label, '"')}") {}\n          .frame(width: ${el.w}, height: ${el.h})\n          .background(${hexToSwift(el.fill)})\n          .foregroundColor(${hexToSwift(el.textColor)})\n          .cornerRadius(${el.radius})${pos}`;
      case 'ellipse':
        return `Circle()\n          .fill(${hexToSwift(el.fill)})\n          .frame(width: ${el.w}, height: ${el.h})${pos}`;
      default:
        return `${image ?? `RoundedRectangle(cornerRadius: ${elRadius(el)})\n          .fill(${hexToSwift(elFill(el))})`}\n          .frame(width: ${el.w}, height: ${el.h})${pos}`;
    }
  }

  const axes = PRESET_AXES[anchor.preset];
  const ext = anchorExtents(el, page);
  const m = anchor.margin ?? { left: ext.left, top: ext.top, right: ext.right, bottom: ext.bottom };
  const cx = el.x + el.w / 2 - page.w / 2;
  const cy = el.y + el.h / 2 - page.h / 2;

  // 拉伸轴：frame 用 geo 计算尺寸；固定轴保持原尺寸
  const widthExpr = axes.h === 'stretch' ? `geo.size.width - ${fmt(m.left)} - ${fmt(m.right)}` : `${el.w}`;
  const heightExpr = axes.v === 'stretch' ? `geo.size.height - ${fmt(m.top)} - ${fmt(m.bottom)}` : `${el.h}`;

  // 中心点（position 以中心为锚）
  let px: string;
  if (axes.h === 'stretch') px = `geo.size.width / 2 + ${fmt((m.left - m.right) / 2)}`;
  else if (axes.h === 'start') px = `${el.x + el.w / 2}`;
  else if (axes.h === 'end') px = `geo.size.width - ${fmt(ext.right)} - ${el.w / 2}`;
  else px = `geo.size.width / 2 + ${fmt(cx)}`;

  let py: string;
  if (axes.v === 'stretch') py = `geo.size.height / 2 + ${fmt((m.top - m.bottom) / 2)}`;
  else if (axes.v === 'start') py = `${el.y + el.h / 2}`;
  else if (axes.v === 'end') py = `geo.size.height - ${fmt(ext.bottom)} - ${el.h / 2}`;
  else py = `geo.size.height / 2 + ${fmt(cy)}`;

  const inner = (() => {
    switch (el.type) {
      case 'text':
        return `Text("${escString(el.text, '"')}")\n          .font(.system(size: ${el.fontSize}${el.bold ? ', weight: .bold' : ''}))\n          .foregroundColor(${hexToSwift(el.color)})\n          .multilineTextAlignment(.center)`;
      case 'button':
        return `Button("${escString(el.label, '"')}") {}\n          .background(${hexToSwift(el.fill)})\n          .foregroundColor(${hexToSwift(el.textColor)})\n          .cornerRadius(${el.radius})`;
      case 'ellipse':
        return `Circle()\n          .fill(${hexToSwift(el.fill)})`;
      default:
        return image ?? `RoundedRectangle(cornerRadius: ${elRadius(el)})\n          .fill(${hexToSwift(elFill(el))})`;
    }
  })();

  return `${inner}\n          .frame(width: ${widthExpr}, height: ${heightExpr})\n          .position(x: ${px}, y: ${py})`;
}

export const swiftuiExporter: Exporter = {
  id: 'swiftui',
  name: 'SwiftUI',
  description: 'Swift：ZStack + position 视图',
  icon: '🍎',
  run(page: Page, ctx?: ExportContext): ExportResult {
    const cls = `GameUIExport${page.name.replace(/[^A-Za-z0-9_]/g, '_')}`;
    const els = resolveElements(page);
    const anyAnchored = els.some((el) => el.anchor && el.anchor.preset !== 'top-left');
    const children = els
      .filter((el) => el.visible !== false)
      .map((el) => `        ${swiftuiView(el, page, ctx)}`)
      .join('\n');

    // 无锚点元素时保持原模板；有锚点时用 GeometryReader 提供 geo 尺寸
    const body = anyAnchored
      ? `    GeometryReader { geo in\n      ZStack {\n        ${hexToSwift(page.bg)}\n          .ignoresSafeArea()\n${children}\n      }\n    }`
      : `    ZStack {\n      ${hexToSwift(page.bg)}\n        .ignoresSafeArea()\n${children}\n    }\n    .frame(width: ${page.w}, height: ${page.h})`;

    const code = `// Generated by GameUI Studio — SwiftUI (page: ${page.name})
import SwiftUI

struct ${cls}: View {
  var body: some View {
${body}
  }
}

#Preview {
  ${cls}()
    .frame(width: ${page.w}, height: ${page.h})
}
`;
    return { filename: `${cls}.swift`, language: 'swift', code };
  },
};
