import { describe, it, expect, beforeEach } from 'vitest';
import { createMcpServer, isCompatibleDoc, MCP_PROTOCOL_VERSION, TOOLS } from '../src/mcp/server';
import type { McpServer } from '../src/mcp/server';
import { IdGen } from '../src/core/id';
import { createDemoDoc } from '../src/core/doc';
import { DOC_SCHEMA_VERSION } from '../src/core/types';
import { resolveElements } from '../src/core/scene-graph';
import type { GameUIDoc } from '../src/core/types';

function makeServer(readOnly = false): { server: McpServer; getDoc: () => GameUIDoc; writes: number } {
  let doc = createDemoDoc(new IdGen(() => 0.42));
  const state = { writes: 0 };
  const server = createMcpServer({
    getDoc: () => doc,
    setDoc: (next) => {
      if (readOnly) return;
      doc = next;
      state.writes += 1;
    },
    ids: new IdGen(() => 0.7),
    version: 'test',
  });
  return {
    server,
    getDoc: () => doc,
    get writes() {
      return state.writes;
    },
  } as { server: McpServer; getDoc: () => GameUIDoc; writes: number };
}

describe('MCP server · 协议层', () => {
  let s: ReturnType<typeof makeServer>;
  beforeEach(() => {
    s = makeServer();
  });

  it('initialize 返回协议版本与能力', () => {
    const r = s.server.handle({ jsonrpc: '2.0', id: 1, method: 'initialize' });
    expect(r?.id).toBe(1);
    const result = r?.result as {
      protocolVersion: string;
      capabilities: { tools: unknown };
      serverInfo: { name: string };
    };
    expect(result.protocolVersion).toBe(MCP_PROTOCOL_VERSION);
    expect(result.capabilities.tools).toBeTruthy();
    expect(result.serverInfo.name).toBe('gameui-studio');
  });

  it('tools/list 暴露全部工具且 schema 合法', () => {
    const r = s.server.handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const tools = (r?.result as { tools: typeof TOOLS }).tools;
    expect(tools).toHaveLength(TOOLS.length);
    expect(tools.map((t) => t.name)).toContain('export_page');
    for (const t of tools) {
      expect(t.inputSchema['type']).toBe('object');
      expect(t.description.length).toBeGreaterThanOrEqual(4);
    }
  });

  it('通知（无 id）不应答', () => {
    expect(s.server.handle({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull();
  });

  it('未知方法返回 -32601', () => {
    const r = s.server.handle({ jsonrpc: '2.0', id: 3, method: 'nope' });
    expect(r?.error?.code).toBe(-32601);
  });

  it('缺少 method 返回 -32600', () => {
    const r = s.server.handle({ jsonrpc: '2.0', id: 4 });
    expect(r?.error?.code).toBe(-32600);
  });

  it('ping 返回空结果', () => {
    expect(s.server.handle({ jsonrpc: '2.0', id: 5, method: 'ping' })?.result).toEqual({});
  });
});

describe('MCP server · 工具', () => {
  let s: ReturnType<typeof makeServer>;
  beforeEach(() => {
    s = makeServer();
  });

  const call = (name: string, args: Record<string, unknown> = {}): { text: string; isError: boolean } => {
    const r = s.server.handle({
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/call',
      params: { name, arguments: args },
    });
    const result = r?.result as { content: Array<{ text: string }>; isError?: boolean };
    return { text: result.content[0]?.text ?? '', isError: result.isError === true };
  };

  it('get_document 返回完整文档', () => {
    const out = JSON.parse(call('get_document').text) as GameUIDoc;
    expect(out.pages).toHaveLength(2);
    expect(out.version).toBe(DOC_SCHEMA_VERSION);
  });

  it('list_pages 返回页面摘要', () => {
    const out = JSON.parse(call('list_pages').text) as { pages: Array<{ name: string; elements: number }> };
    expect(out.pages[0]?.name).toBe('Start');
    expect(out.pages[0]?.elements).toBeGreaterThan(0);
  });

  it('get_page 支持指定 pageId 与缺省', () => {
    const byDefault = JSON.parse(call('get_page').text) as { name: string };
    expect(byDefault.name).toBe('Start');
    const shopId = s.getDoc().pages[1]?.id as string;
    const byId = JSON.parse(call('get_page', { pageId: shopId }).text) as { name: string };
    expect(byId.name).toBe('Shop');
  });

  it('export_page 生成对应引擎代码', () => {
    const r = call('export_page', { target: 'godot' });
    const out = JSON.parse(r.text) as { filename: string; language: string; code: string };
    expect(out.filename).toMatch(/\.tscn$/);
    expect(out.code).toContain('[gd_scene');
    expect(r.isError).toBe(false);
  });

  it('export_page 未知目标返回工具错误', () => {
    const r = call('export_page', { target: 'flash' });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('未知导出目标');
  });

  it('update_element 修改并回写', () => {
    const page = s.getDoc().pages[0]!;
    const el = resolveElements(page).find((e) => e.type === 'text')!;
    const r = call('update_element', { elementId: el.id, patch: { text: 'MCP 改的', x: 12 } });
    expect(r.isError).toBe(false);
    const updated = JSON.parse(r.text) as { text: string; x: number };
    expect(updated.text).toBe('MCP 改的');
    expect(updated.x).toBe(12);
    // 文档真的变了
    const after = resolveElements(s.getDoc().pages[0]!).find((e) => e.id === el.id)!;
    expect((after as { text: string }).text).toBe('MCP 改的');
  });

  it('update_element 元素不存在报错', () => {
    const r = call('update_element', { elementId: 'nope', patch: { x: 1 } });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('元素不存在');
  });

  it('add_element 新建元素并回写', () => {
    const before = resolveElements(s.getDoc().pages[0]!).length;
    const r = call('add_element', { type: 'button', x: 10, y: 20, w: 120, h: 48, props: { label: '好' } });
    expect(r.isError).toBe(false);
    const el = JSON.parse(r.text) as { type: string; label: string; w: number };
    expect(el.type).toBe('button');
    expect(el.label).toBe('好');
    expect(resolveElements(s.getDoc().pages[0]!).length).toBe(before + 1);
  });

  it('add_element 未知类型报错', () => {
    const r = call('add_element', { type: 'spaceship' });
    expect(r.isError).toBe(true);
  });

  it('delete_element 删除', () => {
    const page = s.getDoc().pages[0]!;
    const id = resolveElements(page)[0]!.id;
    const r = call('delete_element', { elementId: id });
    expect(r.isError).toBe(false);
    expect(resolveElements(s.getDoc().pages[0]!).some((e) => e.id === id)).toBe(false);
  });

  it('只读模式不写回', () => {
    const ro = makeServer(true);
    const page = ro.getDoc().pages[0]!;
    const el = resolveElements(page)[0]!;
    const r = ro.server.handle({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'update_element', arguments: { elementId: el.id, patch: { x: 99 } } },
    });
    expect(r).toBeTruthy();
    expect(resolveElements(ro.getDoc().pages[0]!)[0]!.x).toBe(el.x); // 未变
  });

  it('未知工具名返回工具错误', () => {
    const r = call('teleport');
    expect(r.isError).toBe(true);
    expect(r.text).toContain('未知工具');
  });
});

describe('MCP server · 资产管线工具', () => {
  const s = makeServer();
  const call = (name: string, args: Record<string, unknown> = {}): { text: string; isError: boolean } => {
    const r = s.server.handle({
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/call',
      params: { name, arguments: args },
    });
    const result = r?.result as { content: Array<{ text: string }>; isError?: boolean };
    return { text: result.content[0]?.text ?? '', isError: result.isError === true };
  };

  interface IrOut {
    pageId: string;
    ir: { task_type: string; layers: Array<{ id: string; name: string }>; actions: unknown[] };
    validation: { ok: boolean; issueCount: number; issues: unknown[] };
  }

  it('get_ir 从页面生成 IR 并附带校验摘要', () => {
    const r = call('get_ir');
    expect(r.isError).toBe(false);
    const out = JSON.parse(r.text) as IrOut;
    expect(out.pageId).toBe(s.getDoc().pages[0]!.id);
    expect(out.ir.layers.length).toBeGreaterThan(0);
    expect(typeof out.validation.ok).toBe('boolean');
    expect(out.validation.issueCount).toBe(out.validation.issues.length);
  });

  it('get_ir 支持指定 pageId', () => {
    const shopId = s.getDoc().pages[1]!.id;
    const out = JSON.parse(call('get_ir', { pageId: shopId }).text) as IrOut;
    expect(out.pageId).toBe(shopId);
  });

  it('validate_ir 接受自身生成的 IR', () => {
    const ir = (JSON.parse(call('get_ir').text) as IrOut).ir;
    const r = call('validate_ir', { ir });
    const out = JSON.parse(r.text) as { ok: boolean; issueCount: number };
    expect(r.isError).toBe(false);
    expect(out.ok).toBe(true);
    expect(out.issueCount).toBe(0);
  });

  it('validate_ir 对空对象给出问题清单', () => {
    const out = JSON.parse(call('validate_ir', { ir: {} }).text) as {
      ok: boolean;
      issues: Array<{ code: string }>;
    };
    expect(out.ok).toBe(false);
    expect(out.issues.length).toBeGreaterThan(0);
    expect(out.issues[0]?.code).toBeTruthy();
  });

  it('validate_ir 缺少 ir 参数时报工具错误', () => {
    const r = call('validate_ir');
    expect(r.isError).toBe(true);
    expect(r.text).toContain('ir');
  });

  it('emit_code 从页面生成 Unity 代码', () => {
    const r = call('emit_code', { target: 'unity_ugui' });
    expect(r.isError).toBe(false);
    const out = JSON.parse(r.text) as {
      target: string;
      files: Array<{ path: string; lines: number; code: string }>;
      todos: string[];
    };
    expect(out.target).toBe('unity_ugui');
    expect(out.files.length).toBeGreaterThan(0);
    expect(out.files[0]!.path).toMatch(/\.cs$/);
    expect(out.files[0]!.code).toContain('RectTransform');
    expect(out.files[0]!.lines).toBeGreaterThan(1);
  });

  it('emit_code 直接消费传入 IR 并按选区裁剪', () => {
    const ir = (JSON.parse(call('get_ir').text) as IrOut).ir;
    const full = JSON.parse(call('emit_code', { target: 'unity_ugui', ir }).text) as {
      files: Array<{ code: string }>;
    };
    const seed = (() => {
      const parents = new Set(ir.layers.map((l) => (l as { parent_id?: string }).parent_id).filter(Boolean));
      const leaf = ir.layers.find((l) => !parents.has(l.id));
      return (leaf ?? ir.layers[ir.layers.length - 1]!).id;
    })();
    const partial = JSON.parse(call('emit_code', { target: 'unity_ugui', ir, selectedIds: [seed] }).text) as {
      files: Array<{ code: string }>;
    };
    expect(full.files[0]!.code.length).toBeGreaterThan(partial.files[0]!.code.length);
  });

  it('emit_code 支持 Unreal UMG', () => {
    const out = JSON.parse(call('emit_code', { target: 'unreal_umg' }).text) as {
      files: Array<{ code: string }>;
    };
    expect(out.files[0]!.code).toContain('UCanvasPanelSlot');
  });

  it('emit_code 未知目标返回可用清单', () => {
    const r = call('emit_code', { target: 'web_react' });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('unity_ugui');
  });

  it('emit_code 遇到坏 IR 返回错误而不是崩溃', () => {
    const r = call('emit_code', { target: 'unity_ugui', ir: { layers: 'nope' } });
    expect(r.isError).toBe(true);
  });
});

describe('isCompatibleDoc', () => {
  it('接受合法文档', () => {
    expect(isCompatibleDoc(createDemoDoc(new IdGen(() => 1)))).toBe(true);
  });
  it('拒绝非法结构', () => {
    expect(isCompatibleDoc(null)).toBe(false);
    expect(isCompatibleDoc({})).toBe(false);
    expect(isCompatibleDoc({ version: 1, pages: [] })).toBe(false);
    expect(isCompatibleDoc({ version: 99, pages: [{ id: 'a' }] })).toBe(false);
  });
});
