import { describe, it, expect, vi, afterEach } from 'vitest';
import { generateImages } from '../src/ai/openai-images';
import { AiGenerateError } from '../src/ai/types';
import type { AiConfig, GenerateImageRequest } from '../src/ai/types';
import { AI_CONFIG_STORAGE_KEY, loadAiConfig, saveAiConfig, clearAiConfig } from '../src/ai/settings';
import { memoryStorage } from '../src/core/storage';

/** 构造 JSON 响应桩：只实现本模块会用到 ok / status / json / text */
function jsonResponse(body: unknown, status = 200): Response {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => JSON.parse(text),
    text: async () => text,
  } as unknown as Response;
}

/** 构造图片下载响应桩：blob 只实现 arrayBuffer / type（不依赖真实 Blob / FileReader） */
function blobResponse(bytes: number[], mime = 'image/png'): Response {
  const blob = { type: mime, arrayBuffer: async () => new Uint8Array(bytes).buffer } as unknown as Blob;
  return { ok: true, status: 200, blob: async () => blob } as unknown as Response;
}

/** 断言 promise 以 AiGenerateError 拒绝，并返回该错误供进一步断言 */
async function expectAiError(p: Promise<unknown>): Promise<AiGenerateError> {
  try {
    await p;
  } catch (err) {
    expect(err).toBeInstanceOf(AiGenerateError);
    return err as AiGenerateError;
  }
  throw new Error('期望抛出 AiGenerateError，但调用成功返回了');
}

/** 配置夹具：baseURL 故意带尾斜杠，验证拼接时会去掉 */
const CFG: AiConfig = {
  baseURL: 'https://ark.example.com/api/v3/',
  apiKey: 'sk-test-key',
  model: 'doubao-seedream-4-0',
};

const REQ: GenerateImageRequest = { prompt: '一把发光的剑图标', n: 1, size: '1024x1024' };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('AI 生图 · b64_json 响应', () => {
  it('单张成功：URL 去尾斜杠、携带 Bearer、请求体完整，dataUrl 默认 png 前缀', async () => {
    const fetchMock = vi.fn(
      async (_input: string, _init?: RequestInit) => jsonResponse({ data: [{ b64_json: 'aGVsbG8=' }] }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const out = await generateImages(CFG, REQ);

    expect(out).toHaveLength(1);
    expect(out[0]!.dataUrl).toBe('data:image/png;base64,aGVsbG8=');
    expect(out[0]!.name).toMatch(/^ai-\d+-1$/);

    const calls = fetchMock.mock.calls as unknown as Array<[string, RequestInit]>;
    const [url, init] = calls[0]!;
    expect(url).toBe('https://ark.example.com/api/v3/images/generations');
    expect(init.method).toBe('POST');
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer sk-test-key');
    expect(headers['Content-Type']).toBe('application/json');
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body.model).toBe('doubao-seedream-4-0');
    expect(body.prompt).toBe('一把发光的剑图标');
    expect(body.size).toBe('1024x1024');
    expect(body.response_format).toBe('b64_json');
  });

  it('多张成功：序号递增，mime_type 覆盖默认前缀', async () => {
    const fetchMock = vi.fn(
      async (_input: string, _init?: RequestInit) =>
        jsonResponse({
          data: [{ b64_json: 'AAA=' }, { b64_json: 'BBB=', mime_type: 'image/webp' }, { b64_json: 'CCC=' }],
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const out = await generateImages(CFG, { ...REQ, n: 3 });

    expect(out).toHaveLength(3);
    expect(out[0]!.dataUrl).toBe('data:image/png;base64,AAA=');
    expect(out[1]!.dataUrl).toBe('data:image/webp;base64,BBB=');
    expect(out[2]!.dataUrl).toBe('data:image/png;base64,CCC=');
    const names = out.map((img) => img.name);
    expect(names[0]).toMatch(/^ai-\d+-1$/);
    expect(names[1]).toMatch(/^ai-\d+-2$/);
    expect(names[2]).toMatch(/^ai-\d+-3$/);
    // 同一批共用同一个时间戳
    expect(new Set(names.map((n) => n.split('-')[1])).size).toBe(1);
  });
});

describe('AI 生图 · url 响应', () => {
  it('单张：按 url 二次 fetch 下载，blob 转 dataURL', async () => {
    const fetchMock = vi.fn(async (input: string, _init?: RequestInit): Promise<Response> => {
      if (input.includes('images/generations')) {
        return jsonResponse({ data: [{ url: 'https://cdn.example.com/img.png' }] });
      }
      if (input === 'https://cdn.example.com/img.png') return blobResponse([104, 105]); // 'hi' → 'aGk='
      throw new Error(`意外的 fetch 调用：${input}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const out = await generateImages(CFG, REQ);

    expect(fetchMock.mock.calls).toHaveLength(2); // 生成 + 下载各一次
    expect(out[0]!.dataUrl).toBe('data:image/png;base64,aGk=');
    expect(out[0]!.name).toMatch(/^ai-\d+-1$/);
  });

  it('多张：依次下载；非图片 MIME 回退 png', async () => {
    const fetchMock = vi.fn(async (input: string, _init?: RequestInit): Promise<Response> => {
      if (input.includes('images/generations')) {
        return jsonResponse({ data: [{ url: 'https://cdn.example.com/a.png' }, { url: 'https://cdn.example.com/b.bin' }] });
      }
      if (input.endsWith('/a.png')) return blobResponse([104, 105], 'image/png');
      return blobResponse([106], 'application/octet-stream'); // 拿不到图片 MIME → png
    });
    vi.stubGlobal('fetch', fetchMock);

    const out = await generateImages(CFG, { ...REQ, n: 2 });

    expect(out).toHaveLength(2);
    expect(out[0]!.dataUrl).toBe('data:image/png;base64,aGk=');
    expect(out[1]!.dataUrl).toBe('data:image/png;base64,ag=='); // btoa('j')
    expect(fetchMock.mock.calls).toHaveLength(3);
  });

  it('下载 url 返回非 2xx 时抛 AiGenerateError', async () => {
    const fetchMock = vi.fn(async (input: string, _init?: RequestInit): Promise<Response> => {
      if (input.includes('images/generations')) {
        return jsonResponse({ data: [{ url: 'https://cdn.example.com/gone.png' }] });
      }
      return jsonResponse({ error: { message: 'cdn miss' } }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    const err = await expectAiError(generateImages(CFG, REQ));
    expect(err.status).toBe(404);
    expect(err.message).toContain('HTTP 404');
    expect(err.message).toContain('cdn miss');
  });
});

describe('AI 生图 · 错误处理', () => {
  it('401：message 带状态码、原因与 error.message', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ error: { message: 'Invalid API key provided' } }, 401)),
    );
    const err = await expectAiError(generateImages(CFG, REQ));
    expect(err.name).toBe('AiGenerateError');
    expect(err.status).toBe(401);
    expect(err.message).toContain('HTTP 401');
    expect(err.message).toContain('鉴权失败');
    expect(err.message).toContain('Invalid API key provided');
  });

  it('404：提示 baseURL / model 有误，带服务端信息', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: { message: 'model not found: nope' } }, 404)));
    const err = await expectAiError(generateImages(CFG, REQ));
    expect(err.status).toBe(404);
    expect(err.message).toContain('HTTP 404');
    expect(err.message).toContain('model not found: nope');
  });

  it('400：非 JSON 正文时直接使用原文', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse('Bad prompt length', 400)));
    const err = await expectAiError(generateImages(CFG, REQ));
    expect(err.status).toBe(400);
    expect(err.message).toContain('HTTP 400');
    expect(err.message).toContain('Bad prompt length');
  });

  it('其他非 2xx（如 429）：通用服务端错误提示', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: { message: 'quota exceeded' } }, 429)));
    const err = await expectAiError(generateImages(CFG, REQ));
    expect(err.status).toBe(429);
    expect(err.message).toContain('HTTP 429');
    expect(err.message).toContain('quota exceeded');
  });

  it('网络失败：无 status，message 带原因', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    const err = await expectAiError(generateImages(CFG, REQ));
    expect(err.status).toBeUndefined();
    expect(err.message).toContain('网络请求失败');
    expect(err.message).toContain('Failed to fetch');
  });

  it('data 数组为空：抛响应异常错误', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ data: [] })));
    const err = await expectAiError(generateImages(CFG, REQ));
    expect(err.status).toBeUndefined();
    expect(err.message).toContain('没有图片数据');
  });

  it('成功状态但正文非 JSON：抛解析错误', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse('<html>gateway down</html>')));
    const err = await expectAiError(generateImages(CFG, REQ));
    expect(err.message).toContain('无法解析');
  });

  it('响应项既无 b64_json 也无 url：指出第几张', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ data: [{ b64_json: 'AAA=' }, {}] })),
    );
    const err = await expectAiError(generateImages(CFG, REQ));
    expect(err.message).toContain('第 2 张');
  });
});

describe('AI 生图 · 参数夹取', () => {
  it('n 越界被夹到 1-4，非法值回退 1', async () => {
    const fetchMock = vi.fn(
      async (_input: string, _init?: RequestInit) => jsonResponse({ data: [{ b64_json: 'AAA=' }] }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await generateImages(CFG, { ...REQ, n: 0 });
    await generateImages(CFG, { ...REQ, n: 99 });
    await generateImages(CFG, { ...REQ, n: Number.NaN });

    const ns = fetchMock.mock.calls.map((c) => {
      const init = (c as unknown as [string, RequestInit])[1];
      return (JSON.parse(init.body as string) as { n: number }).n;
    });
    expect(ns).toEqual([1, 4, 1]);
  });
});

describe('AI 配置持久化', () => {
  it('save → load roundtrip，clear 后为 null', () => {
    const store = memoryStorage();
    const cfg: AiConfig = {
      baseURL: 'https://ark.cn-beijing.volces.com/api/v3',
      apiKey: 'key-123',
      model: 'doubao-seedream-4-0',
    };

    expect(loadAiConfig(store)).toBeNull(); // 未保存过
    saveAiConfig(cfg, store);
    expect(loadAiConfig(store)).toEqual(cfg);
    expect(store.get(AI_CONFIG_STORAGE_KEY)).toBe(JSON.stringify(cfg)); // JSON 存储

    clearAiConfig(store);
    expect(loadAiConfig(store)).toBeNull();
    expect(store.get(AI_CONFIG_STORAGE_KEY)).toBeNull();
  });

  it('损坏数据返回 null 而不是抛错', () => {
    const store = memoryStorage();
    store.set(AI_CONFIG_STORAGE_KEY, '{oops 不是 JSON');
    expect(loadAiConfig(store)).toBeNull();

    store.set(AI_CONFIG_STORAGE_KEY, JSON.stringify({ baseURL: 1, apiKey: 'x', model: 'm' })); // 字段类型不对
    expect(loadAiConfig(store)).toBeNull();

    store.set(AI_CONFIG_STORAGE_KEY, JSON.stringify({ baseURL: 'https://x' })); // 缺字段
    expect(loadAiConfig(store)).toBeNull();
  });
});
