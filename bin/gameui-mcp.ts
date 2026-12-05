#!/usr/bin/env node
/**
 * GameUI Studio MCP Server — Node stdio 实现（JSON-RPC 2.0 over stdout/stdin）
 *
 * 用法：
 *   node dist-node/gameui-mcp.mjs --doc ./gameui-doc.json
 *   node dist-node/gameui-mcp.mjs --doc ./gameui-doc.json --read-only
 *   node dist-node/gameui-mcp.mjs --self-test
 *
 * 接入 Claude Code：
 *   claude mcp add gameui -- node /绝对路径/dist-node/gameui-mcp.mjs --doc /绝对路径/gameui-doc.json
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { createMcpServer, isCompatibleDoc, TOOLS } from '../src/mcp/server';
import { IdGen } from '../src/core/id';
import { DOC_SCHEMA_VERSION } from '../src/core/types';
import type { GameUIDoc } from '../src/core/types';
import { deserialize, serialize } from '../src/core/doc';

interface Args {
  doc: string;
  readOnly: boolean;
  selfTest: boolean;
}

function parseArgs(argv: readonly string[]): Args {
  const out: Args = { doc: 'gameui-doc.json', readOnly: false, selfTest: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--doc' || a === '-d') {
      const next = argv[i + 1];
      if (next) {
        out.doc = next;
        i++;
      }
    } else if (a === '--read-only') {
      out.readOnly = true;
    } else if (a === '--self-test') {
      out.selfTest = true;
    } else if (a === '--help' || a === '-h') {
      process.stderr.write(`GameUI Studio MCP server\n\n  用法: gameui-mcp [--doc <path>] [--read-only] [--self-test]\n\n工具: ${TOOLS.map((t) => t.name).join(', ')}\n`);
      process.exit(0);
    }
  }
  return out;
}

/** 空文档（文件不存在时用） */
function blankDoc(): GameUIDoc {
  return {
    version: DOC_SCHEMA_VERSION,
    name: 'Untitled',
    pages: [{ id: 'pg_1_0000', name: 'Page 1', w: 750, h: 1334, bg: '#0d0f0e', elements: [] }],
    assets: [],
  };
}

function loadDoc(path: string): GameUIDoc {
  if (!existsSync(path)) return blankDoc();
  const raw = readFileSync(path, 'utf8');
  const doc: unknown = JSON.parse(raw);
  if (!isCompatibleDoc(doc)) {
    throw new Error(`文档格式不兼容（需要 version <= ${DOC_SCHEMA_VERSION} 且 pages 非空）：${path}`);
  }
  // 统一走 deserialize：normalizePage 是外部 JSON 的唯一归一化关口，
  // 缺失 elements / 残留派生 entities / 显式 model 都在这里收敛，写回路径才不会从畸形文档开始
  return deserialize(raw);
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const docPath = resolve(process.cwd(), args.doc);

  let doc: GameUIDoc;
  try {
    doc = loadDoc(docPath);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    process.stderr.write(`[gameui-mcp] 读取文档失败：${msg}\n`);
    process.exit(1);
    return;
  }

  const ids = new IdGen();
  const server = createMcpServer({
    getDoc: () => doc,
    setDoc: (next) => {
      if (args.readOnly) {
        process.stderr.write('[gameui-mcp] 只读模式，忽略写入\n');
        return;
      }
      doc = next;
      writeFileSync(docPath, serialize(doc), 'utf8');
    },
    ids,
    version: '0.9.0',
  });

  if (args.selfTest) {
    const r1 = server.handle({ jsonrpc: '2.0', id: 1, method: 'initialize' });
    const r2 = server.handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const r3 = server.handle({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'list_pages', arguments: {} } });
    const r4 = server.handle({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'export_page', arguments: { target: 'ugui' } },
    });
    const out = [r1, r2, r3, r4].map((r) => JSON.stringify(r)).join('\n');
    process.stdout.write(out + '\n');
    process.stderr.write(`[gameui-mcp] self-test OK · doc=${docPath} · pages=${doc.pages.length}\n`);
    return;
  }

  process.stderr.write(`[gameui-mcp] ready · doc=${docPath} · tools=${TOOLS.length}${args.readOnly ? ' · read-only' : ''}\n`);

  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', (line) => {
    const text = line.trim();
    if (!text) return;
    let req: unknown;
    try {
      req = JSON.parse(text);
    } catch {
      process.stdout.write(
        JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n',
      );
      return;
    }
    // 支持批量请求（数组）
    const batch = Array.isArray(req) ? req : [req];
    const responses: unknown[] = [];
    for (const item of batch) {
      const res = server.handle(item as Parameters<typeof server.handle>[0]);
      if (res) responses.push(res);
    }
    if (responses.length === 0) return;
    process.stdout.write((Array.isArray(req) ? JSON.stringify(responses) : JSON.stringify(responses[0])) + '\n');
  });

  rl.on('close', () => process.exit(0));
}

main();
