/**
 * AI 图片生成 — 公共类型
 */

/** AI 服务配置：任意 OpenAI 兼容服务（火山方舟 / OpenAI / 各类网关），由用户自行填写，工具不内置付费服务 */
export interface AiConfig {
  /** 服务基地址，如 https://ark.cn-beijing.volces.com/api/v3 */
  baseURL: string;
  /** API Key（明文本地存储，单机工具约定，UI 侧注明） */
  apiKey: string;
  /** 模型名，如 doubao-seedream-4-0 或 gpt-image-1 */
  model: string;
}

/** 一次生图请求 */
export interface GenerateImageRequest {
  /** 提示词 */
  prompt: string;
  /** 生成张数，发送前会被夹取到 1-4 */
  n: number;
  /** 图片尺寸，如 1024x1024 */
  size: string;
}

/** 生图结果（dataUrl 可直接作为资产库 image 的 src） */
export interface GeneratedImage {
  /** dataURL，形如 data:image/png;base64,... */
  dataUrl: string;
  /** 自动命名：ai-<时间戳>-<序号> */
  name: string;
}

/** 生图流程的友好错误（网络失败 / 超时 / HTTP 非 2xx / 响应异常），message 含状态码与服务端可读信息 */
export class AiGenerateError extends Error {
  /** HTTP 状态码；网络失败与超时没有该字段 */
  readonly status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = 'AiGenerateError';
    this.status = status;
  }
}
