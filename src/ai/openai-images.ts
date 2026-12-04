/**
 * AI 图片生成 — OpenAI 兼容协议实现（POST {baseURL}/images/generations）
 *
 * 运行时约定：fetch / AbortController / btoa 只在函数内使用，模块顶层零副作用，浏览器与 Node 双运行时可用。
 * 兼容两类响应：data[].b64_json（直接拼 dataURL）与 data[].url（二次请求下载后转 dataURL，常见于部分网关）。
 */
import { AiGenerateError } from './types';
import type { AiConfig, GenerateImageRequest, GeneratedImage } from './types';

/** 单次请求（生成 + 图片下载）默认超时：120 秒 */
const DEFAULT_TIMEOUT_MS = 120_000;

/** 响应中拿不到 MIME 时的默认图片类型 */
const DEFAULT_MIME = 'image/png';

/** 合法图片 MIME 的粗略校验（image/png、image/webp、image/jpeg …） */
const IMAGE_MIME_RE = /^image\/[\w.+-]+$/i;

/** b64 拼接分段长度：32KB 一段，避免 fromCharCode 展开参数过长 */
const B64_CHUNK = 0x8000;

/** 把任意错误转成可读字符串 */
function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** 去掉 baseURL 尾部斜杠（容忍用户粘贴时多带 / ） */
function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

/** 数值夹取：n 限制在 [1, 4]，非法值回退到下界 */
function clampInt(value: number, min: number, max: number): number {
  const v = Number.isFinite(value) ? value : min;
  return Math.min(max, Math.max(min, v));
}

/** 在候选里挑出可用的图片 MIME，全部不合格则回退默认 png */
function pickImageMime(...candidates: unknown[]): string {
  for (const c of candidates) {
    if (typeof c === 'string' && IMAGE_MIME_RE.test(c)) return c.toLowerCase();
  }
  return DEFAULT_MIME;
}

/** 从错误响应正文提取可读信息：JSON 里的 error.message 优先，其次 message/msg，兜底截断原文 */
function extractServerMessage(text: string): string {
  const raw = text.trim();
  if (!raw) return '';
  try {
    const parsed = JSON.parse(raw) as { error?: unknown; message?: unknown; msg?: unknown };
    const err = parsed.error;
    if (typeof err === 'string' && err) return err;
    if (err && typeof err === 'object') {
      const m = (err as { message?: unknown }).message;
      if (typeof m === 'string' && m) return m;
    }
    if (typeof parsed.message === 'string' && parsed.message) return parsed.message;
    if (typeof parsed.msg === 'string' && parsed.msg) return parsed.msg;
  } catch {
    // 非 JSON 正文，直接用原文
  }
  return raw.slice(0, 200);
}

/** 按状态码给出友好提示前缀 */
function statusHint(status: number): string {
  if (status === 401) return '鉴权失败（HTTP 401）：API Key 无效或未授权，请检查 apiKey 设置';
  if (status === 404) return '接口或模型不存在（HTTP 404）：请检查 baseURL 路径（形如 https://…/v1）与 model 名称';
  if (status === 400) return '请求参数被拒绝（HTTP 400）：请检查 prompt、size、n 与模型要求是否匹配';
  return `服务端返回错误（HTTP ${status}）`;
}

/** 把非 2xx 响应转成带状态码与服务端可读信息的 AiGenerateError */
async function toHttpError(res: Response): Promise<AiGenerateError> {
  let body = '';
  try {
    body = await res.text();
  } catch {
    // 拿不到正文时只报状态码
  }
  const detail = extractServerMessage(body);
  const hint = statusHint(res.status);
  return new AiGenerateError(detail ? `${hint} — ${detail}` : hint, res.status);
}

/** 带 AbortController 超时的 fetch：超时 / 网络失败都转成 AiGenerateError */
async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (timedOut) {
      throw new AiGenerateError(`请求超时（${Math.round(timeoutMs / 1000)} 秒无响应）：${url}`);
    }
    throw new AiGenerateError(`网络请求失败：${errText(err)}（请检查网络、代理与 baseURL 是否可达）`);
  } finally {
    clearTimeout(timer);
  }
}

/** Blob → dataURL：用 arrayBuffer + btoa 实现，不依赖 FileReader，浏览器 / Node 双运行时可用 */
async function blobToDataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += B64_CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + B64_CHUNK));
  }
  return `data:${pickImageMime(blob.type)};base64,${btoa(binary)}`;
}

/** 下载 url 指向的图片并转成 dataURL（不附带 API Key，避免把密钥泄漏给第三方图床） */
async function downloadImageAsDataUrl(url: string): Promise<string> {
  const res = await fetchWithTimeout(url, { method: 'GET' }, DEFAULT_TIMEOUT_MS);
  if (!res.ok) throw await toHttpError(res);
  try {
    return await blobToDataUrl(await res.blob());
  } catch (err) {
    if (err instanceof AiGenerateError) throw err;
    throw new AiGenerateError(`图片下载结果无法解析：${errText(err)}`);
  }
}

/** OpenAI 兼容响应里的单个图片项（b64_json 或 url 二选一，MIME 可选） */
interface RawImageItem {
  b64_json?: unknown;
  url?: unknown;
  mime_type?: unknown;
  mimeType?: unknown;
}

/** 取出 data 数组并做基本形状校验 */
function parseDataItems(json: unknown): RawImageItem[] {
  const data = (json as { data?: unknown } | null | undefined)?.data;
  if (!Array.isArray(data) || data.length === 0) {
    throw new AiGenerateError('服务端响应中没有图片数据（data 数组缺失或为空）');
  }
  return data as RawImageItem[];
}

/**
 * 调用 OpenAI 兼容接口生成图片
 * - 请求：POST {baseURL 去尾斜杠}/images/generations，response_format 固定 b64_json
 * - 响应：兼容 data[].b64_json 与 data[].url 两种形态；b64 前缀默认 png，响应带 MIME 时用实际值
 * - 错误：网络失败 / 超时 / 401 / 404 / 400 / 其他非 2xx 均抛 AiGenerateError
 */
export async function generateImages(config: AiConfig, req: GenerateImageRequest): Promise<GeneratedImage[]> {
  const n = clampInt(req.n, 1, 4);
  const endpoint = `${trimTrailingSlash(config.baseURL)}/images/generations`;

  const res = await fetchWithTimeout(
    endpoint,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        prompt: req.prompt,
        n,
        size: req.size,
        response_format: 'b64_json',
      }),
    },
    DEFAULT_TIMEOUT_MS,
  );
  if (!res.ok) throw await toHttpError(res);

  let json: unknown;
  try {
    json = await res.json();
  } catch {
    throw new AiGenerateError(
      `服务端返回了无法解析的响应（HTTP ${res.status}），请确认 baseURL 指向 OpenAI 兼容服务`,
    );
  }

  const items = parseDataItems(json);
  const timestamp = Date.now();
  const images: GeneratedImage[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    let dataUrl: string;
    if (typeof item.b64_json === 'string' && item.b64_json) {
      // b64 形态：默认 png，响应带 MIME 时用实际值
      dataUrl = `data:${pickImageMime(item.mime_type, item.mimeType)};base64,${item.b64_json}`;
    } else if (typeof item.url === 'string' && item.url) {
      // url 形态：二次下载后转 dataURL
      dataUrl = await downloadImageAsDataUrl(item.url);
    } else {
      throw new AiGenerateError(`第 ${i + 1} 张图片响应格式异常：既没有 b64_json 也没有 url 字段`);
    }
    images.push({ dataUrl, name: `ai-${timestamp}-${i + 1}` });
  }
  return images;
}
