/**
 * 主题定义与纯逻辑 — 不含任何 DOM 依赖，便于单测与 SSR
 * 具体落地（写 <html data-theme>）在 ui/theme.ts
 */
import type { StorageAdapter } from './storage';

export type ThemeId = 'dark' | 'light' | 'midnight' | 'amber';

export interface ThemeMeta {
  id: ThemeId;
  /** i18n key */
  labelKey: string;
  /** 原生控件/滚动条配色 */
  scheme: 'dark' | 'light';
  /** 用于切换器色块预览（强调色 + 背景色） */
  swatch: [string, string];
}

export const THEMES: readonly ThemeMeta[] = [
  { id: 'dark', labelKey: 'theme.dark', scheme: 'dark', swatch: ['#22c55e', '#090a09'] },
  { id: 'light', labelKey: 'theme.light', scheme: 'light', swatch: ['#16a34a', '#ffffff'] },
  { id: 'midnight', labelKey: 'theme.midnight', scheme: 'dark', swatch: ['#3b82f6', '#080d16'] },
  { id: 'amber', labelKey: 'theme.amber', scheme: 'dark', swatch: ['#f59e0b', '#171309'] },
];

export const THEME_STORAGE_KEY = 'gameui-studio:theme';

export function isThemeId(v: unknown): v is ThemeId {
  return typeof v === 'string' && THEMES.some((t) => t.id === v);
}

export function themeMeta(id: ThemeId): ThemeMeta {
  return THEMES.find((t) => t.id === id) ?? (THEMES[0] as ThemeMeta);
}

/** 读取已保存主题（非法值忽略） */
export function readStoredTheme(storage: StorageAdapter): ThemeId | null {
  try {
    const raw = storage.get(THEME_STORAGE_KEY);
    return isThemeId(raw) ? raw : null;
  } catch {
    return null;
  }
}

/** 初始主题：已保存 > 系统偏好 > dark */
export function resolveInitialTheme(stored: ThemeId | null, prefersLight: boolean): ThemeId {
  if (stored) return stored;
  return prefersLight ? 'light' : 'dark';
}

/** 循环到下一个主题 */
export function nextThemeId(current: ThemeId): ThemeId {
  const idx = THEMES.findIndex((t) => t.id === current);
  const next = THEMES[(idx + 1) % THEMES.length];
  return (next ?? (THEMES[0] as ThemeMeta)).id;
}
