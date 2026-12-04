/**
 * 剪贴板 — 内部复制/粘贴（带 id 重写与偏移），纯函数
 */
import type { Element } from './types';
import type { IdGen } from './id';

export interface Clipboard {
  elements: Element[];
}

const PASTE_OFFSET = 16;

/** 复制：深拷贝选区（保持顺序） */
export function copyElements(els: readonly Element[]): Clipboard {
  return { elements: structuredClone(els as Element[]) };
}

/** 是否有可粘贴内容 */
export function canPaste(cb: Clipboard | null): boolean {
  return Boolean(cb && cb.elements.length > 0);
}

/**
 * 粘贴：全新 id、级联偏移、名称加后缀。
 * offsetStep 支持连续粘贴错位累进。
 */
export function pasteElements(cb: Clipboard, ids: IdGen, offsetStep = 0): Element[] {
  const d = PASTE_OFFSET * (offsetStep + 1);
  return cb.elements.map((e) => ({
    ...structuredClone(e),
    id: ids.next('el'),
    x: e.x + d,
    y: e.y + d,
    name: `${e.name} 副本`,
    locked: false,
  }));
}
