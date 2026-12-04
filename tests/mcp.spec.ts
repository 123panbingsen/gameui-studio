import { describe, it, expect } from 'vitest';
import { MCP_TOOLS, MCP_RECIPES, MCP_PROTOCOL_VERSION, markConfigured, buildLog } from '../src/mcp/bridge';
import { pickTheme } from '../src/ui/dialogs';

describe('mcp bridge（UI 侧）', () => {
  it('工具列表来自 server.ts 单一来源', () => {
    expect(MCP_TOOLS.map((t) => t.name)).toEqual([
      'get_document',
      'list_pages',
      'get_page',
      'export_page',
      'get_ir',
      'validate_ir',
      'emit_code',
      'update_element',
      'add_element',
      'delete_element',
    ]);
    for (const t of MCP_TOOLS) {
      expect(t.inputSchema['type']).toBe('object');
      expect(t.description.length).toBeGreaterThan(3);
    }
  });

  it('协议版本与 MCP 规范一致', () => {
    expect(MCP_PROTOCOL_VERSION).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('接入配方包含主流客户端且命令含 doc 路径', () => {
    expect(MCP_RECIPES.map((r) => r.id)).toEqual(['claude-code', 'cursor', 'claude-desktop']);
    for (const r of MCP_RECIPES) {
      const cmd = r.build('dist-node/gameui-mcp.mjs');
      expect(cmd).toContain('gameui-mcp.mjs');
      expect(cmd.length).toBeGreaterThan(10);
      expect(r.note.length).toBeGreaterThan(5);
    }
  });

  it('Claude Code 配方形如 claude mcp add', () => {
    const r = MCP_RECIPES.find((x) => x.id === 'claude-code');
    expect(r?.build('a/b.mjs')).toBe('claude mcp add gameui -- node "a/b.mjs"');
  });

  it('Cursor 配方是合法 JSON', () => {
    const r = MCP_RECIPES.find((x) => x.id === 'cursor');
    const parsed = JSON.parse(r!.build('x/y.mjs')) as {
      mcpServers: { gameui: { command: string; args: string[] } };
    };
    expect(parsed.mcpServers.gameui.command).toBe('node');
    expect(parsed.mcpServers.gameui.args[0]).toBe('x/y.mjs');
  });

  it('Windows 路径会转成 POSIX 分隔符', () => {
    const r = MCP_RECIPES.find((x) => x.id === 'claude-code');
    expect(r?.build('C:\\a\\b.mjs')).toContain('C:/a/b.mjs');
  });

  it('markConfigured 幂等', () => {
    let s = { configuredClients: [] as string[] };
    s = markConfigured(s, 'cursor');
    expect(s.configuredClients).toEqual(['cursor']);
    s = markConfigured(s, 'cursor');
    expect(s.configuredClients).toHaveLength(1);
  });

  it('buildLog 汇总日志', () => {
    expect(
      buildLog([
        { kind: 'in', text: 'a' },
        { kind: 'out', text: 'b' },
      ]),
    ).toBe('[in] a\n[out] b');
  });
});

describe('ai theme engine', () => {
  it('关键词 → 主题', () => {
    expect(pickTheme('深海风格商城').name).toBe('深海');
    expect(pickTheme('烈焰战场').name).toBe('烈焰');
    expect(pickTheme('粉色可爱').name).toBe('糖果');
    expect(pickTheme('森林自然').name).toBe('森语');
    expect(pickTheme('黄金皇室').name).toBe('鎏金');
    expect(pickTheme('随便什么').name).toBe('暗夜');
  });
});
