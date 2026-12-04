/**
 * AI 服务配置持久化 — 基于 core 层存储适配器（浏览器 localStorage 优先，不可用时内存兜底）
 * apiKey 明文存储：单机工具约定，由 UI 侧向用户注明。
 */
import type { StorageAdapter } from '../core/storage';
import { defaultStorage } from '../core/storage';
import type { AiConfig } from './types';

/** 存储键 */
export const AI_CONFIG_STORAGE_KEY = 'gameui-studio:ai-config';

/** 读取已保存的 AI 配置；不存在或数据损坏时返回 null（不向上抛） */
export function loadAiConfig(storage: StorageAdapter = defaultStorage()): AiConfig | null {
  const raw = storage.get(AI_CONFIG_STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<AiConfig>;
    if (
      typeof parsed.baseURL === 'string' &&
      typeof parsed.apiKey === 'string' &&
      typeof parsed.model === 'string'
    ) {
      return { baseURL: parsed.baseURL, apiKey: parsed.apiKey, model: parsed.model };
    }
    return null;
  } catch {
    return null;
  }
}

/** 保存 AI 配置（JSON 存储，只保留三个字段，避免混入多余状态） */
export function saveAiConfig(config: AiConfig, storage: StorageAdapter = defaultStorage()): void {
  storage.set(
    AI_CONFIG_STORAGE_KEY,
    JSON.stringify({ baseURL: config.baseURL, apiKey: config.apiKey, model: config.model }),
  );
}

/** 清除已保存的 AI 配置 */
export function clearAiConfig(storage: StorageAdapter = defaultStorage()): void {
  storage.remove(AI_CONFIG_STORAGE_KEY);
}
