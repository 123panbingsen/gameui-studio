/**
 * 导出器统一接口 — 每个目标框架一个纯函数生成器
 * 约定：输入 Page（元素树），输出 { filename, code }，无副作用、可快照测试。
 */
import type { Page, Element } from '../core/types';
import type { Box } from '../core/geometry';

export interface ExportResult {
  filename: string;
  language: string;
  code: string;
}

/**
 * 导出上下文（zip 资产闭环时由调用方构造）：
 * - assetPathOf：元素 src → 包内相对路径（如 assets/foo.png）；无 ctx 时导出器保持旧有行为（data URL / 注释）
 * - scales：实际产出的倍率档位（web srcset 等多档引用用）
 */
export interface ExportContext {
  assetPathOf?: (el: Element) => string | null;
  scales?: readonly number[];
}

export interface Exporter {
  id: string;
  name: string;
  description: string;
  icon: string;
  run(page: Page, ctx?: ExportContext): ExportResult;
}

/** 导出器注册表（可被插件扩展） */
const registry = new Map<string, Exporter>();

export function registerExporter(ex: Exporter): void {
  registry.set(ex.id, ex);
}

export function getExporters(): Exporter[] {
  return [...registry.values()];
}

export function runExporter(id: string, page: Page, ctx?: ExportContext): ExportResult {
  const ex = registry.get(id);
  if (!ex) throw new Error(`Unknown exporter: ${id}`);
  return ex.run(page, ctx);
}

/** 带上下文解析元素资产路径；无映射返回 null */
export function resolveAssetPath(el: Element, ctx?: ExportContext): string | null {
  if (el.type !== 'image' || !el.src) return null;
  return ctx?.assetPathOf?.(el) ?? null;
}

/** 倍率档位 >1 的列表（用于 srcset 等），ctx 缺省回退 [2, 3] */
export function extraScales(ctx?: ExportContext): number[] {
  return (ctx?.scales ?? [2, 3]).filter((s) => s > 1);
}

/* 控件类型映射表 —— 各引擎用 */
export function uguiControl(el: Element): string {
  switch (el.type) {
    case 'rect':
    case 'ellipse':
    case 'image':
      return 'Image';
    case 'text':
      return 'Text';
    case 'button':
      return 'Button';
    case 'list':
      return 'ScrollRect';
    case 'hotspot':
      return 'Button';
  }
}

export function cocosControl(el: Element): string {
  switch (el.type) {
    case 'rect':
    case 'ellipse':
    case 'image':
      return 'Sprite';
    case 'text':
      return 'Label';
    case 'button':
    case 'hotspot':
      return 'Button';
    case 'list':
      return 'ScrollView';
  }
}

export function godotControl(el: Element): string {
  switch (el.type) {
    case 'rect':
      return 'ColorRect';
    case 'ellipse':
    case 'image':
      return 'TextureRect';
    case 'text':
      return 'Label';
    case 'button':
    case 'hotspot':
      return 'Button';
    case 'list':
      return 'ScrollContainer';
  }
}

export function asBox(el: Element): Box {
  return { x: el.x, y: el.y, w: el.w, h: el.h };
}
