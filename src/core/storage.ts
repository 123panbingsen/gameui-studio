/**
 * 存储适配器 — 让持久化不依赖具体运行环境（浏览器 localStorage / 内存 / 自定义）
 */
export interface StorageAdapter {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

/** 内存实现（测试与隐私模式降级用） */
export function memoryStorage(): StorageAdapter {
  const map = new Map<string, string>();
  return {
    get: (k) => map.get(k) ?? null,
    set: (k, v) => void map.set(k, v),
    remove: (k) => void map.delete(k),
  };
}

/** 探测 localStorage；不可用时回退内存实现 */
export function defaultStorage(): StorageAdapter {
  try {
    const ls = globalThis.localStorage;
    const probe = '__gameui_probe__';
    ls.setItem(probe, '1');
    ls.removeItem(probe);
    return {
      get: (k) => ls.getItem(k),
      set: (k, v) => ls.setItem(k, v),
      remove: (k) => ls.removeItem(k),
    };
  } catch {
    return memoryStorage();
  }
}
