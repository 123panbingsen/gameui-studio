import { describe, it, expect } from 'vitest';
import { THEMES, THEME_STORAGE_KEY, isThemeId, themeMeta, readStoredTheme, resolveInitialTheme, nextThemeId } from '../src/core/theme';
import { memoryStorage } from '../src/core/storage';

describe('theme core', () => {
  it('内置 4 套主题且元数据完整', () => {
    expect(THEMES.map((t) => t.id)).toEqual(['dark', 'light', 'midnight', 'amber']);
    for (const th of THEMES) {
      expect(th.labelKey.startsWith('theme.')).toBe(true);
      expect(th.swatch).toHaveLength(2);
      expect(['dark', 'light']).toContain(th.scheme);
    }
  });

  it('isThemeId 校验非法值', () => {
    expect(isThemeId('light')).toBe(true);
    expect(isThemeId('neon')).toBe(false);
    expect(isThemeId(null)).toBe(false);
    expect(isThemeId(42)).toBe(false);
  });

  it('themeMeta 对未知 id 回退到首个主题', () => {
    expect(themeMeta('dark').id).toBe('dark');
    expect(themeMeta('nope' as never).id).toBe('dark');
  });

  it('readStoredTheme 忽略非法存储值', () => {
    const s = memoryStorage();
    expect(readStoredTheme(s)).toBeNull();
    s.set(THEME_STORAGE_KEY, 'garbage');
    expect(readStoredTheme(s)).toBeNull();
    s.set(THEME_STORAGE_KEY, 'amber');
    expect(readStoredTheme(s)).toBe('amber');
  });

  it('readStoredTheme 对抛错存储降级为 null', () => {
    const boom = {
      get: () => {
        throw new Error('denied');
      },
      set: () => undefined,
      remove: () => undefined,
    };
    expect(readStoredTheme(boom)).toBeNull();
  });

  it('resolveInitialTheme：已保存优先 > 系统偏好 > dark', () => {
    expect(resolveInitialTheme('midnight', true)).toBe('midnight');
    expect(resolveInitialTheme(null, true)).toBe('light');
    expect(resolveInitialTheme(null, false)).toBe('dark');
  });

  it('nextThemeId 循环且回绕', () => {
    expect(nextThemeId('dark')).toBe('light');
    expect(nextThemeId('light')).toBe('midnight');
    expect(nextThemeId('midnight')).toBe('amber');
    expect(nextThemeId('amber')).toBe('dark');
  });
});
