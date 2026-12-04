/**
 * CanvasRenderer 适配层 — 避免 store 直接依赖 DOM 类型（便于 jsdom 测试）
 * 实际渲染逻辑在 src/render/renderer.ts
 */
export { CanvasRenderer } from '../render/renderer';
