/**
 * 行内文本编辑 — 在画布上覆盖 textarea，Enter 提交 / Esc 取消 / 失焦提交
 */
import type { EditorStore } from './store';
import type { TextElement } from '../core/types';

export function startInlineEdit(store: EditorStore, canvas: HTMLCanvasElement, el: TextElement): void {
  const wrap = canvas.parentElement;
  if (!wrap) return;

  const ta = document.createElement('textarea');
  ta.className = 'inline-editor';
  ta.value = el.text;
  ta.spellcheck = false;

  const apply = (): void => {
    document.body.style.cursor = '';
    ta.remove();
    if (ta.value !== el.text) store.updateMany([el.id], { text: ta.value });
    else store.select(el.id);
  };
  const cancel = (): void => {
    ta.remove();
    store.select(el.id);
  };

  positionEditor(ta, canvas, store, el);

  ta.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      cancel();
    } else if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      apply();
    }
  });
  ta.addEventListener('blur', apply);

  wrap.appendChild(ta);
  ta.focus();
  ta.select();
}

function positionEditor(ta: HTMLTextAreaElement, canvas: HTMLCanvasElement, store: EditorStore, el: TextElement): void {
  const vp = store.viewport;
  const rect = canvas.getBoundingClientRect();
  const wrapRect = canvas.parentElement?.getBoundingClientRect() ?? rect;
  ta.style.left = `${rect.left - wrapRect.left + vp.panX + el.x * vp.zoom}px`;
  ta.style.top = `${rect.top - wrapRect.top + vp.panY + el.y * vp.zoom}px`;
  ta.style.width = `${Math.max(60, el.w * vp.zoom)}px`;
  ta.style.height = `${Math.max(28, el.h * vp.zoom)}px`;
  ta.style.fontSize = `${Math.max(9, el.fontSize * vp.zoom)}px`;
  ta.style.color = el.color;
  ta.style.fontWeight = el.bold ? '700' : '400';
  ta.style.textAlign = el.align ?? 'center';
}
