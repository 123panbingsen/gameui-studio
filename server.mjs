/**
 * GameUI Studio 本地启动器 — 零依赖静态服务
 *
 * 由「启动.cmd」调用，也可以直接 `node server.mjs`。
 * 行为：优先 8642，被占用则顺延；就绪后自动打开浏览器；关窗口即停服。
 */
import { createServer } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { readFile, stat, writeFile, mkdir, rm } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { extname, join, resolve, normalize, sep, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const APP_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(APP_DIR, 'dist');
const RUNTIME = resolve(APP_DIR, '.runtime');
const BASE_PORT = Number(process.env.GAMEUI_PORT || 8642);
const MAX_TRIES = 12;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

async function ensureBuild() {
  try {
    const s = await stat(join(ROOT, 'index.html'));
    if (s.isFile()) return true;
  } catch {
    /* 未构建 */
  }
  console.log('[启动] 未找到 dist/index.html，开始构建 …');
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const ok = await new Promise((res) => {
    const p = spawn(npm, ['run', 'build'], { stdio: 'inherit', cwd: APP_DIR, shell: process.platform === 'win32' });
    p.on('exit', (code) => res(code === 0));
    p.on('error', () => res(false));
  });
  if (!ok) {
    console.error('\n[启动] 构建失败。请确认已执行过 npm install，然后重试。\n');
    process.exit(1);
  }
  return true;
}

/** 防目录穿越，且只允许 dist 内的文件 */
function safePath(urlPath) {
  const clean = decodeURIComponent((urlPath || '/').split('?')[0].split('#')[0]);
  const rel = normalize(clean).replace(/^([/\\])+/, '');
  const full = join(ROOT, rel);
  if (!full.startsWith(ROOT + sep) && full !== ROOT) return null;
  return full;
}

async function serveFile(res, filePath) {
  const type = MIME[extname(filePath).toLowerCase()] ?? 'application/octet-stream';
  const s = await stat(filePath);
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': s.size,
    'Cache-Control': extname(filePath) === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable',
  });
  createReadStream(filePath).pipe(res);
}

async function main() {
  await ensureBuild();
  await mkdir(RUNTIME, { recursive: true });

  const server = createServer(async (req, res) => {
    try {
      const target = safePath(req.url ?? '/');
      if (!target) {
        res.writeHead(403).end('Forbidden');
        return;
      }
      let file = target;
      try {
        const s = await stat(file);
        if (s.isDirectory()) file = join(file, 'index.html');
      } catch {
        // SPA 回退
        file = join(ROOT, 'index.html');
      }
      await serveFile(res, file);
    } catch {
      try {
        await serveFile(res, join(ROOT, 'index.html'));
      } catch {
        res.writeHead(404).end('Not Found');
      }
    }
  });

  // 先用独立 socket 探测空闲端口（避免同一 http server 重复 listen 卡死）
  const portFree = (p) =>
    new Promise((res) => {
      const probe = createNetServer();
      probe.once('error', () => res(false));
      probe.once('listening', () => probe.close(() => res(true)));
      probe.listen(p, '127.0.0.1');
    });

  let port = null;
  for (let i = 0; i < MAX_TRIES; i++) {
    const tryPort = BASE_PORT + i;
    if (await portFree(tryPort)) {
      port = tryPort;
      break;
    }
    console.log(`[启动] 端口 ${tryPort} 被占用，尝试下一个 …`);
  }
  if (port === null) {
    console.error(`[启动] ${BASE_PORT}-${BASE_PORT + MAX_TRIES - 1} 全被占用，请关掉其他实例后重试。`);
    process.exit(1);
  }

  await new Promise((res, rej) => {
    server.once('error', rej);
    server.listen(port, '127.0.0.1', res);
  });

  const url = `http://localhost:${port}/`;
  await writeFile(join(RUNTIME, 'server.pid'), String(process.pid), 'utf8');
  await writeFile(join(RUNTIME, 'server.port'), String(port), 'utf8');

  console.log('');
  console.log('  GameUI Studio 已启动');
  console.log(`  地址：${url}`);
  console.log('  关闭：按 Ctrl+C 或在窗口里按任意键，也可以双击「停止.cmd」');
  console.log('');

  // 延迟开浏览器，等首帧资源就绪
  setTimeout(() => {
    try {
      if (process.platform === 'win32') {
        spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
      } else {
        spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
      }
    } catch {
      console.log(`[启动] 自动打开浏览器失败，请手动访问 ${url}`);
    }
  }, 900);

  const shutdown = async () => {
    console.log('\n[启动] 正在停止 …');
    server.close();
    await rm(join(RUNTIME, 'server.pid'), { force: true });
    await rm(join(RUNTIME, 'server.port'), { force: true });
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  // 保持普通终端输入模式；Ctrl+C 或「停止.cmd」负责关闭，避免 raw-mode 导致 cmd 退出。
}

main().catch((e) => {
  console.error('[启动] 失败：', e instanceof Error ? e.message : e);
  process.exit(1);
});

// 供测试用：读取端口文件
export async function readPort() {
  try {
    return Number(await readFile(join(RUNTIME, 'server.port'), 'utf8'));
  } catch {
    return null;
  }
}
