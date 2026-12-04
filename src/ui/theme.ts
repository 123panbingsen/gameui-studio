/**
 * 主题落地 — 写 <html data-theme>、持久化、通知订阅者
 */
import type { ThemeId } from '../core/theme';
import { THEMES, THEME_STORAGE_KEY, nextThemeId, readStoredTheme, resolveInitialTheme, themeMeta } from '../core/theme';
import type { StorageAdapter } from '../core/storage';
import { defaultStorage } from '../core/storage';

let current: ThemeId = 'dark';
let storage: StorageAdapter = defaultStorage();
const subs = new Set<(id: ThemeId) => void>();

export function initTheme(customStorage?: StorageAdapter): ThemeId {
  storage = customStorage ?? defaultStorage();
  const prefersLight = typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: light)').matches;
  current = resolveInitialTheme(readStoredTheme(storage), prefersLight);
  paint(current);
  return current;
}

function paint(id: ThemeId): void {
  const root = document.documentElement;
  root.dataset['theme'] = id;
  root.style.colorScheme = themeMeta(id).scheme;
}

export function getTheme(): ThemeId {
  return current;
}

export function setTheme(id: ThemeId, persist = true): void {
  current = id;
  paint(id);
  if (persist) {
    try {
      storage.set(THEME_STORAGE_KEY, id);
    } catch {
      /* 隐私模式降级 */
    }
  }
  for (const fn of subs) fn(id);
}

export function cycleTheme(): ThemeId {
  const next = nextThemeId(current);
  setTheme(next);
  return next;
}

export function onThemeChange(fn: (id: ThemeId) => void): () => void {
  subs.add(fn);
  return () => subs.delete(fn);
}

export function themeList(): typeof THEMES {
  return THEMES;
}
