/**
 * Unity uGUI 导出器 — 生成 C# 构建脚本
 * 坐标：anchoredPosition = 中心锚点（画布中心为原点，Y 向上）
 * 锚点元素：改用 anchorMin/anchorMax + offsetMin/offsetMax（offsetMin=左下、offsetMax=右上，Y 向上）
 */
import type { Exporter, ExportResult, ExportContext } from './base';
import { resolveElements } from '../core/scene-graph';
import { uguiControl, resolveAssetPath } from './base';
import { toCenterAnchor, hexToUnity32, escString, elFill, PRESET_AXES, anchorExtents } from '../core/geometry';
import type { Page, Element } from '../core/types';

function f(n: number): string {
  return `${Number(n.toFixed(2))}f`;
}

/** 锚点元素：输出 anchorMin/anchorMax + offsetMin/offsetMax（完全描述矩形，无需 anchoredPosition） */
function uguiAnchorLines(el: Element, page: Page, rt: string): string[] {
  const axes = PRESET_AXES[el.anchor!.preset];
  const ext = anchorExtents(el, page);
  const m = el.anchor!.margin ?? { left: ext.left, top: ext.top, right: ext.right, bottom: ext.bottom };
  const cx = el.x + el.w / 2 - page.w / 2;
  const cy = el.y + el.h / 2 - page.h / 2; // 正值 = 中心偏下（Y 向下设计稿）

  // uGUI Y 向上：v='start'(顶) → anchor y=1；'end'(底) → 0；stretch → 0..1
  const axMin = axes.h === 'stretch' ? 0 : axes.h === 'start' ? 0 : axes.h === 'end' ? 1 : 0.5;
  const axMax = axes.h === 'stretch' ? 1 : axMin;
  const ayMin = axes.v === 'stretch' ? 0 : axes.v === 'start' ? 1 : axes.v === 'end' ? 0 : 0.5;
  const ayMax = axes.v === 'stretch' ? 1 : ayMin;

  // 水平：左下角/右上角相对锚点的偏移
  let offMinX: number;
  let offMaxX: number;
  if (axes.h === 'stretch') {
    offMinX = m.left;
    offMaxX = -m.right;
  } else if (axes.h === 'start') {
    offMinX = el.x;
    offMaxX = el.x + el.w;
  } else if (axes.h === 'end') {
    offMinX = -(ext.right + el.w);
    offMaxX = -ext.right;
  } else {
    offMinX = cx - el.w / 2;
    offMaxX = cx + el.w / 2;
  }

  // 垂直（Y 向上）：顶锚 offsetMax = -y，底锚 offsetMin = bottom 边距
  let offMinY: number;
  let offMaxY: number;
  if (axes.v === 'stretch') {
    offMinY = m.bottom;
    offMaxY = -m.top;
  } else if (axes.v === 'start') {
    offMinY = -(el.y + el.h);
    offMaxY = -el.y;
  } else if (axes.v === 'end') {
    offMinY = ext.bottom;
    offMaxY = ext.bottom + el.h;
  } else {
    offMinY = -cy - el.h / 2;
    offMaxY = -cy + el.h / 2;
  }

  return [
    `    ${rt}.anchorMin = new Vector2(${f(axMin)}, ${f(ayMin)});`,
    `    ${rt}.anchorMax = new Vector2(${f(axMax)}, ${f(ayMax)});`,
    `    ${rt}.offsetMin = new Vector2(${f(offMinX)}, ${f(offMinY)});`,
    `    ${rt}.offsetMax = new Vector2(${f(offMaxX)}, ${f(offMaxY)});`,
  ];
}

function elementCode(el: Element, page: Page, idx: number, ctx?: ExportContext): string {
  const { cx, cy } = toCenterAnchor(el, page);
  const go = `go${idx}`;
  const lines: string[] = [];
  const anchored = Boolean(el.anchor && el.anchor.preset !== 'top-left');
  lines.push(`    // ${el.name} ${el.w}x${el.h} @(${el.x},${el.y}) -> ugui:${uguiControl(el)}${anchored ? ` anchor:${el.anchor!.preset}` : ''}`);
  lines.push(`    var ${go} = new GameObject("${escString(el.name, '"')}");`);
  lines.push(`    ${go}.transform.SetParent(transform, false);`);
  lines.push(`    var rt${idx} = ${go}.AddComponent<RectTransform>();`);
  if (anchored) {
    lines.push(...uguiAnchorLines(el, page, `rt${idx}`));
  } else {
    lines.push(`    rt${idx}.anchoredPosition = new Vector2(${cx.toFixed(1)}f, ${cy.toFixed(1)}f);`);
    lines.push(`    rt${idx}.sizeDelta = new Vector2(${el.w}f, ${el.h}f);`);
  }
  switch (el.type) {
    case 'text':
      lines.push(`    var txt${idx} = ${go}.AddComponent<TMPro.TextMeshProUGUI>();`);
      lines.push(`    txt${idx}.text = "${escString(el.text, '"')}";`);
      lines.push(`    txt${idx}.fontSize = ${el.fontSize}f;`);
      lines.push(`    txt${idx}.color = ${hexToUnity32(el.color)};`);
      lines.push(`    txt${idx}.alignment = TMPro.TextAlignmentOptions.Center;`);
      break;
    case 'button':
    case 'hotspot':
      lines.push(`    var img${idx} = ${go}.AddComponent<Image>();`);
      lines.push(`    img${idx}.color = ${hexToUnity32(el.type === 'button' ? (el as {fill?: string}).fill ?? "#ffffff" : '#ffffff00')};`);
      lines.push(`    var btn${idx} = ${go}.AddComponent<Button>();`);
      if (el.type === 'button') {
        lines.push(`    var lbl${idx} = new GameObject("label");`);
        lines.push(`    lbl${idx}.transform.SetParent(${go}.transform, false);`);
        lines.push(`    var ltxt${idx} = lbl${idx}.AddComponent<TMPro.TextMeshProUGUI>();`);
        lines.push(`    ltxt${idx}.text = "${escString(el.label, '"')}";`);
        lines.push(`    ltxt${idx}.fontSize = ${el.fontSize ?? 20}f;`);
        lines.push(`    ltxt${idx}.color = ${hexToUnity32(el.textColor)};`);
        lines.push(`    ltxt${idx}.alignment = TMPro.TextAlignmentOptions.Center;`);
      }
      break;
    case 'list': {
      lines.push(`    var sv${idx} = ${go}.AddComponent<ScrollRect>();`);
      lines.push(`    var vp${idx} = new GameObject("viewport");`);
      lines.push(`    vp${idx}.transform.SetParent(${go}.transform, false);`);
      lines.push(`    var vrt${idx} = vp${idx}.AddComponent<RectTransform>();`);
      lines.push(`    vrt${idx}.anchorMin = Vector2.zero; vrt${idx}.anchorMax = Vector2.one;`);
      lines.push(`    sv${idx}.viewport = vrt${idx};`);
      lines.push(`    // items=${el.items} itemH=${el.itemH} gap=${el.gap}`);
      break;
    }
    case 'image': {
      const assetPath = resolveAssetPath(el, ctx);
      lines.push(`    var img${idx} = ${go}.AddComponent<Image>();`);
      if (assetPath) {
        if (el.nineSlice) {
          const ns = el.nineSlice;
          lines.push(`    img${idx}.type = Image.Type.Sliced; // sprite: ${assetPath} borders: L${ns.left} T${ns.top} R${ns.right} B${ns.bottom}（纹理导入设置同值）`);
        } else {
          lines.push(`    img${idx}.color = new Color32(255, 255, 255, 255);`);
          lines.push(`    img${idx}.sprite = null; // TODO: 装入 ${assetPath} 并设 Sprite`);
        }
      } else {
        lines.push(`    img${idx}.color = ${hexToUnity32(elFill(el))};`);
      }
      break;
    }
    default:
      lines.push(`    var img${idx} = ${go}.AddComponent<Image>();`);
      lines.push(`    img${idx}.color = ${hexToUnity32(elFill(el))};`);
      if (el.type === 'rect' && el.radius > 0) {
        lines.push(`    // cornerRadius=${el.radius} — use sliced 9-patch sprite or VectorGraphics`);
      }
  }
  return lines.join('\n');
}

export const uguiExporter: Exporter = {
  id: 'ugui',
  name: 'Unity uGUI',
  description: 'C# 脚本：Canvas + Image/Button/TMP_Text',
  icon: '🎮',
  run(page: Page, ctx?: ExportContext): ExportResult {
    const cls = `VberExport_${page.name.replace(/[^A-Za-z0-9_]/g, '_')}`;
    const body = resolveElements(page).map((el, i) => elementCode(el, page, i, ctx)).join('\n\n');
    const code = `// Generated by GameUI Studio — Unity uGUI (page: ${page.name}, ${page.w}x${page.h})
using UnityEngine;
using UnityEngine.UI;

public class ${cls} : MonoBehaviour
{
  void Build()
  {
    var canvas = gameObject.AddComponent<Canvas>();
    canvas.renderMode = RenderMode.ScreenSpaceOverlay;
    var scaler = gameObject.AddComponent<CanvasScaler>();
    scaler.uiScaleMode = CanvasScaler.ScaleMode.ScaleWithScreenSize;
    scaler.referenceResolution = new Vector2(${page.w}f, ${page.h}f);
    var bg = gameObject.AddComponent<Image>();
    bg.color = ${hexToUnity32(page.bg)};

${body}
  }
}
`;
    return { filename: `${cls}.cs`, language: 'csharp', code };
  },
};
