/**
 * MCP 面板数据 — 复用 server.ts 的 TOOLS 作为单一事实来源
 * UI 只负责展示「怎么真接上」；协议实现见 src/mcp/server.ts + bin/gameui-mcp.ts
 */
import { TOOLS, MCP_PROTOCOL_VERSION } from './server';

export { TOOLS as MCP_TOOLS, TOOLS, MCP_PROTOCOL_VERSION };

/** 客户端接入配方（命令由 docPath 生成） */
export interface McpClientRecipe {
  id: string;
  name: string;
  /** 生成接入命令/配置片段 */
  build: (docPath: string) => string;
  /** 补充说明 */
  note: string;
}

export const MCP_RECIPES: readonly McpClientRecipe[] = [
  {
    id: 'claude-code',
    name: 'Claude Code',
    build: (docPath: string) => `claude mcp add gameui -- node "${docPath.replace(/\\/g, '/')}"`,
    note: '在项目目录执行一次，之后可直接读写当前设计文档。',
  },
  {
    id: 'cursor',
    name: 'Cursor',
    build: (docPath: string) =>
      JSON.stringify({ mcpServers: { gameui: { command: 'node', args: [docPath.replace(/\\/g, '/')] } } }, null, 2),
    note: '写入 ~/.cursor/mcp.json 的 mcpServers 字段。',
  },
  {
    id: 'claude-desktop',
    name: 'Claude Desktop',
    build: (docPath: string) =>
      JSON.stringify({ mcpServers: { gameui: { command: 'node', args: [docPath.replace(/\\/g, '/')] } } }, null, 2),
    note: '写入 claude_desktop_config.json 后重启客户端。',
  },
];

/** 面板日志条目 */
export interface McpLogLine {
  kind: 'in' | 'out' | 'info';
  text: string;
}

export function buildLog(entries: readonly McpLogLine[]): string {
  return entries.map((e) => `[${e.kind}] ${e.text}`).join('\n');
}

/** UI 侧配置状态（仅记录用户是否已完成配置） */
export interface McpUiState {
  configuredClients: string[];
}

export function markConfigured(state: McpUiState, clientId: string): McpUiState {
  if (state.configuredClients.includes(clientId)) return state;
  return { configuredClients: [...state.configuredClients, clientId] };
}
