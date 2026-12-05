/**
 * MCP 协议分发器 — 运行时无关（不碰 stdio / HTTP / DOM），纯函数，可单测
 * 实现 JSON-RPC 2.0 子集 + MCP 的 initialize / tools/list / tools/call
 *
 * 落地层见 bin/gameui-mcp.mjs（Node stdio 服务器）
 */
import type { GameUIDoc, Element, Page } from '../core/types';
import { DOC_SCHEMA_VERSION } from '../core/types';
import { resolveElements } from '../core/scene-graph';
import {
  findPage,
  findElement,
  updateElement,
  appendElement,
  createElement,
  deleteElement,
} from '../core/doc';
import type { IdGen } from '../core/id';
import { getExporters, runExporter } from '../exporters/index';
import { registerBuiltins } from '../exporters/index';
import { pageToIr } from '../ir/from-canvas';
import { resolvePage as materializePage } from '../core/resolve';
import { validateIr } from '../ir/validate';
import { emitCode, SUPPORTED_TARGETS } from '../ir/emit';
import type { IrDoc, TargetStack } from '../ir/types';

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export interface McpDeps {
  /** 读取当前文档 */
  getDoc: () => GameUIDoc;
  /** 写回文档（持久化） */
  setDoc: (doc: GameUIDoc) => void;
  /** 生成新元素 id */
  ids: IdGen;
  /** 服务版本号 */
  version?: string;
}

interface ToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export const MCP_PROTOCOL_VERSION = '2024-11-05';

export const TOOLS: readonly ToolDef[] = [
  {
    name: 'get_document',
    description: '读取完整设计文档（页面、元素、资源）',
    inputSchema: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'list_pages',
    description: '列出所有页面及其尺寸与元素数量',
    inputSchema: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'get_page',
    description: '读取单个页面的完整元素树',
    inputSchema: {
      type: 'object',
      properties: { pageId: { type: 'string', description: '页面 id（省略则用第一个页面）' } },
      required: [],
    },
  },
  {
    name: 'export_page',
    description: '把页面导出为目标引擎代码，返回文件名与代码文本',
    inputSchema: {
      type: 'object',
      properties: {
        pageId: { type: 'string' },
        target: {
          type: 'string',
          enum: ['ugui', 'cocos', 'godot', 'web', 'flutter', 'swiftui'],
          description: '目标引擎',
        },
      },
      required: ['target'],
    },
  },
  {
    name: 'get_ir',
    description: '把页面转换为统一资产 IR（图层 / 动作 / 校验问题），供外部 AI 直接消费',
    inputSchema: {
      type: 'object',
      properties: { pageId: { type: 'string', description: '页面 id（省略则用第一个页面）' } },
      required: [],
    },
  },
  {
    name: 'validate_ir',
    description: '校验一份 IR，返回是否通过以及全部问题（不修改文档）',
    inputSchema: {
      type: 'object',
      properties: { ir: { type: 'object', description: '待校验的 IR JSON' } },
      required: ['ir'],
    },
  },
  {
    name: 'emit_code',
    description: '由页面或给定 IR 生成 Unity / Unreal 目标栈代码（含 todo 清单）',
    inputSchema: {
      type: 'object',
      properties: {
        target: {
          type: 'string',
          enum: ['unity_ugui', 'unity_animator', 'unreal_umg', 'unreal_animbp'],
          description: '目标技术栈',
        },
        pageId: { type: 'string', description: '页面 id（省略则用第一个页面）' },
        ir: { type: 'object', description: '直接传入 IR；省略时从页面实时转换' },
        selectedIds: {
          type: 'array',
          items: { type: 'string' },
          description: '只生成这些节点及其子树',
        },
      },
      required: ['target'],
    },
  },
  {
    name: 'update_element',
    description: '更新元素属性（x/y/w/h/fill/text/label/visible/locked 等），返回更新后的元素',
    inputSchema: {
      type: 'object',
      properties: {
        elementId: { type: 'string' },
        pageId: { type: 'string' },
        patch: { type: 'object', description: '要合并的属性' },
      },
      required: ['elementId', 'patch'],
    },
  },
  {
    name: 'add_element',
    description: '在页面上新建元素，返回新元素',
    inputSchema: {
      type: 'object',
      properties: {
        pageId: { type: 'string' },
        type: {
          type: 'string',
          enum: ['rect', 'ellipse', 'text', 'image', 'button', 'list', 'hotspot'],
        },
        x: { type: 'number' },
        y: { type: 'number' },
        w: { type: 'number' },
        h: { type: 'number' },
        props: { type: 'object', description: '额外属性（name/fill/text/label…）' },
      },
      required: ['type'],
    },
  },
  {
    name: 'delete_element',
    description: '删除元素',
    inputSchema: {
      type: 'object',
      properties: { elementId: { type: 'string' }, pageId: { type: 'string' } },
      required: ['elementId'],
    },
  },
];

/** MCP 协议错误码 */
const ERR = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
} as const;

function ok(id: JsonRpcResponse['id'], result: unknown): JsonRpcResponse {
  return { jsonrpc: '2.0', id, result };
}

function fail(id: JsonRpcResponse['id'], code: number, message: string): JsonRpcResponse {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

/** 工具错误的标准包装（MCP 约定：用 isError 而非 JSON-RPC error） */
function toolError(text: string): { content: Array<{ type: 'text'; text: string }>; isError: true } {
  return { content: [{ type: 'text', text }], isError: true };
}

function toolText(text: string): { content: Array<{ type: 'text'; text: string }> } {
  return { content: [{ type: 'text', text }] };
}

function toolJson(value: unknown): { content: Array<{ type: 'text'; text: string }> } {
  return toolText(JSON.stringify(value, null, 2));
}

function resolvePage(doc: GameUIDoc, pageId: unknown): Page | undefined {
  if (typeof pageId === 'string' && pageId) return findPage(doc, pageId);
  return doc.pages[0];
}

/** 解析组件实例后的页（导出 / IR / 读取消费） */
function resolveMaterialized(doc: GameUIDoc, pageId: unknown): Page | undefined {
  const p = resolvePage(doc, pageId);
  return p ? materializePage(p, doc.components) : undefined;
}

export interface McpServer {
  /** 处理一条请求；通知类（无 id）返回 null 不应答 */
  handle: (req: JsonRpcRequest) => JsonRpcResponse | null;
}

export function createMcpServer(deps: McpDeps): McpServer {
  registerBuiltins();
  const version = deps.version ?? '0.9.0';

  function callTool(name: string, args: Record<string, unknown>): unknown {
    const doc = deps.getDoc();

    switch (name) {
      case 'get_document':
        return toolJson(doc);

      case 'list_pages':
        return toolJson({
          name: doc.name,
          version: doc.version,
          pages: doc.pages.map((p) => ({
            id: p.id,
            name: p.name,
            w: p.w,
            h: p.h,
            elements: resolveElements(p).length,
          })),
        });

      case 'get_page': {
        const page = resolveMaterialized(doc, args['pageId']);
        if (!page) return toolError('页面不存在');
        return toolJson(page);
      }

      case 'export_page': {
        const page = resolveMaterialized(doc, args['pageId']);
        if (!page) return toolError('页面不存在');
        const target = args['target'];
        if (typeof target !== 'string') return toolError('缺少 target');
        if (!getExporters().some((e) => e.id === target)) {
          return toolError(
            `未知导出目标：${target}（可用：${getExporters()
              .map((e) => e.id)
              .join(', ')}）`,
          );
        }
        const r = runExporter(target, page);
        return toolJson({
          filename: r.filename,
          language: r.language,
          code: r.code,
          lines: r.code.split('\n').length,
        });
      }

      case 'update_element': {
        const elementId = args['elementId'];
        const patch = args['patch'];
        if (typeof elementId !== 'string') return toolError('缺少 elementId');
        if (typeof patch !== 'object' || patch === null) return toolError('patch 必须是对象');
        const page = resolvePage(doc, args['pageId']);
        if (!page) return toolError('页面不存在');
        const existing = findElement(doc, page.id, elementId);
        if (!existing) return toolError(`元素不存在：${elementId}`);
        const next = updateElement(doc, page.id, elementId, patch as Partial<Element>);
        deps.setDoc(next);
        const updated = findElement(next, page.id, elementId);
        return toolJson(updated);
      }

      case 'add_element': {
        const type = args['type'];
        if (typeof type !== 'string') return toolError('缺少 type');
        const page = resolvePage(doc, args['pageId']);
        if (!page) return toolError('页面不存在');
        const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
        const geom = {
          x: num(args['x'], 0),
          y: num(args['y'], 0),
          w: num(args['w'], 160),
          h: num(args['h'], 80),
        };
        const extra = (args['props'] as Record<string, unknown> | undefined) ?? {};
        let el: Element;
        try {
          el = createElement(deps.ids, type as Element['type'], geom, extra);
        } catch {
          return toolError(`未知元素类型：${type}`);
        }
        deps.setDoc(appendElement(doc, page.id, el));
        return toolJson(el);
      }

      case 'delete_element': {
        const elementId = args['elementId'];
        if (typeof elementId !== 'string') return toolError('缺少 elementId');
        const page = resolvePage(doc, args['pageId']);
        if (!page) return toolError('页面不存在');
        if (!findElement(doc, page.id, elementId)) return toolError(`元素不存在：${elementId}`);
        deps.setDoc(deleteElement(doc, page.id, elementId));
        return toolJson({ ok: true, deleted: elementId });
      }

      case 'get_ir': {
        const page = resolveMaterialized(doc, args['pageId']);
        if (!page) return toolError('页面不存在');
        const ir = pageToIr(page, deps.ids);
        const check = validateIr(ir);
        return toolJson({
          pageId: page.id,
          ir,
          validation: { ok: check.ok, issueCount: check.issues.length, issues: check.issues },
        });
      }

      case 'validate_ir': {
        const raw = args['ir'];
        if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return toolError('ir 必须是对象');
        const check = validateIr(raw as IrDoc);
        return toolJson({ ok: check.ok, issueCount: check.issues.length, issues: check.issues });
      }

      case 'emit_code': {
        const target = args['target'];
        if (typeof target !== 'string') return toolError('缺少 target');
        if (!SUPPORTED_TARGETS.includes(target as TargetStack)) {
          return toolError(`未知目标：${target}（可用：${SUPPORTED_TARGETS.join(', ')}）`);
        }
        let ir: IrDoc;
        const rawIr = args['ir'];
        if (typeof rawIr === 'object' && rawIr !== null && !Array.isArray(rawIr)) {
          ir = rawIr as IrDoc;
        } else {
          const page = resolveMaterialized(doc, args['pageId']);
          if (!page) return toolError('页面不存在');
          ir = pageToIr(page, deps.ids);
        }
        const selectedIds = Array.isArray(args['selectedIds'])
          ? (args['selectedIds'] as unknown[]).filter(
              (x): x is string => typeof x === 'string' && x.length > 0,
            )
          : [];
        try {
          const result = emitCode(ir, target as TargetStack, selectedIds.length ? selectedIds : undefined);
          const check = validateIr(ir);
          return toolJson({
            target,
            validation: { ok: check.ok, issueCount: check.issues.length },
            files: result.files.map((f) => ({
              path: f.path,
              lines: f.content.split('\n').length,
              code: f.content,
            })),
            assets: result.assets,
            components: result.components,
            todos: result.todos,
          });
        } catch (err) {
          return toolError(`生成失败：${err instanceof Error ? err.message : String(err)}`);
        }
      }

      default:
        return toolError(`未知工具：${name}`);
    }
  }

  return {
    handle(req) {
      const id = req.id ?? null;
      const isNotification = req.id === undefined;
      const method = req.method;

      if (typeof method !== 'string') {
        return isNotification ? null : fail(id, ERR.invalidRequest, '缺少 method');
      }

      // 通知：不需应答
      if (isNotification) return null;

      switch (method) {
        case 'initialize':
          return ok(id, {
            protocolVersion: MCP_PROTOCOL_VERSION,
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: 'gameui-studio', version },
          });

        case 'tools/list':
          return ok(id, { tools: TOOLS });

        case 'tools/call': {
          const params = req.params ?? {};
          const name = params['name'];
          if (typeof name !== 'string') return fail(id, ERR.invalidParams, '缺少 name');
          const args = (params['arguments'] as Record<string, unknown> | undefined) ?? {};
          try {
            return ok(id, callTool(name, args));
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            return ok(id, toolError(`执行失败：${msg}`));
          }
        }

        case 'ping':
          return ok(id, {});

        case 'shutdown':
          return ok(id, null);

        default:
          return fail(id, ERR.methodNotFound, `未知方法：${method}`);
      }
    },
  };
}

/** 文档版本兼容性检查（供 CLI 启动时校验） */
export function isCompatibleDoc(doc: unknown): doc is GameUIDoc {
  if (typeof doc !== 'object' || doc === null) return false;
  const d = doc as Partial<GameUIDoc>;
  return (
    typeof d.version === 'number' &&
    d.version <= DOC_SCHEMA_VERSION &&
    Array.isArray(d.pages) &&
    d.pages.length > 0
  );
}
