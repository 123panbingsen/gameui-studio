/**
 * 管线自检 — 画布 → IR → 校验 → 四目标代码
 * 用途：集成验证与手工排障；不参与构建。
 *
 *   npx esbuild scripts/pipeline-check.ts --bundle --platform=node --format=esm --outfile=C:/tmp/pc.mjs
 *   node C:/tmp/pc.mjs
 */
import { createDemoDoc } from '../src/core/doc';
import { resolveElements } from '../src/core/scene-graph';
import { IdGen } from '../src/core/id';
import { pageToIr } from '../src/ir/from-canvas';
import { irToPage } from '../src/ir/to-canvas';
import { validateIr } from '../src/ir/validate';
import { emitCode, SUPPORTED_TARGETS } from '../src/ir/emit';

const ids = new IdGen(() => 0.42);
const doc = createDemoDoc(ids, 750, 1334);
const page = doc.pages[0]!;

console.log(`画布页面：${page.name} · ${resolveElements(page).length} 元素`);

// 1) 画布 → IR
const ir = pageToIr(page, ids);
console.log(`IR：${ir.task_type} · layers=${ir.layers.length} · actions=${ir.actions.length}`);

// 2) 校验
const v = validateIr(ir);
console.log(`校验：ok=${v.ok} issues=${v.issues.length}`);
if (!v.ok) {
  for (const i of v.issues.slice(0, 10)) console.log(`  [${i.code}] ${i.path} ${i.message}`);
  process.exit(1);
}

// 3) 四目标代码生成
for (const target of SUPPORTED_TARGETS) {
  const r = emitCode(ir, target);
  const first = r.files[0];
  console.log(
    `${target.padEnd(16)} files=${String(r.files.length).padStart(3)} todos=${String(r.todos.length).padStart(2)} 首个=${first ? first.path : '-'} (${first ? first.content.length : 0}B)`,
  );
}

// 4) 选区过滤：只选一个元素
const one = ir.layers.find((l) => l.type === 'button');
if (one) {
  const r = emitCode(ir, 'unity_ugui', [one.id]);
  console.log(`选区过滤（${one.asset_name}）：files=${r.files.length} todos=${r.todos.length}`);
  console.log(`  todo 示例：${r.todos[0] ?? '-'}`);
}

// 5) IR → 画布 往返
const back = irToPage(ir, new IdGen(() => 0.9));
console.log(`往返：${back.w}×${back.h} · ${back.elements.length} 元素`);

// 6) 不支持的目标
const unsupported = emitCode(ir, 'web_react');
console.log(`未实现目标：files=${unsupported.files.length} todo="${unsupported.todos[0]}"`);
