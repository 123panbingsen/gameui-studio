/**
 * 性能基线（评审补充发现 #3）：10k 实体 × 600 帧，记录 ms/frame 与峰值堆。
 * 「每帧不可变更新的 GC 压力」是运行时头号风险——1.3.0 先埋基线，1.4.0 系统进来后
 * 回归才有对照。CI 作为非阻塞指标输出（continue-on-error）。
 *
 * 运行：npm run perf（经 esbuild 打包到 .runtime/ 后执行，产物不入库）
 */
import { createWorld, stepWorld, pushEvent, isKeyDown, type System, type World } from '../src/runtime/world';
import { elementsToEntities } from '../src/core/scene-graph';
import type { Entity, Scene } from '../src/core/types';

const ENTITY_COUNT = 10_000;
const FRAMES = 600;
const DT = 1 / 60;

function buildEntities(n: number): Entity[] {
  const els = [];
  for (let i = 0; i < n; i++) {
    const kind = i % 4;
    els.push({
      id: `e${i}`,
      name: `box${i}`,
      x: (i * 37) % 800,
      y: (i * 53) % 600,
      w: 32,
      h: 32,
      fill: '#22c55e',
      radius: kind === 1 ? 16 : 0,
      stroke: undefined,
      type: kind === 1 ? 'ellipse' : 'rect',
      opacity: 1,
      visible: true,
    });
  }
  return elementsToEntities(els);
}

/** 帧系统 1：全实体 transform 积分（最大头的不可变 map） */
const integrate: System = (world, dt) => ({
  ...world,
  entities: world.entities.map((e) => ({
    ...e,
    components: { ...e.components, transform: { ...e.components.transform, x: e.components.transform.x + dt * 10 } },
  })),
});

/** 帧系统 2：按组件查询（模拟碰撞宽相遍历） */
const broadphase: System = (world) => {
  let candidates = 0;
  for (const e of world.entities) {
    if (e.components.collider !== undefined || e.components.sprite !== undefined) candidates++;
  }
  return { ...world, save: { candidates } };
};

/** 帧系统 3：读 inbox + 产 outbox 事件（双缓冲路径） */
const events: System = (world) => {
  const w: World = world.inbox.length > 0 ? world : pushEvent(world, { type: 'tick', entityId: 'e0' });
  return isKeyDown(w.input, 'Space') ? w : w;
};

const scene: Scene = { id: 'perf', name: 'Perf', entities: buildEntities(ENTITY_COUNT) };
const systems = [integrate, broadphase, events];

// 预热（JIT + 模块缓存），不计入统计
let world = createWorld(scene);
for (let i = 0; i < 30; i++) world = stepWorld(world, DT, systems);

world = createWorld(scene);
const durations: number[] = [];
let peakHeap = process.memoryUsage().heapUsed;
for (let i = 0; i < FRAMES; i++) {
  const t0 = performance.now();
  world = stepWorld(world, DT, systems);
  durations.push(performance.now() - t0);
  const heap = process.memoryUsage().heapUsed;
  if (heap > peakHeap) peakHeap = heap;
}

durations.sort((a, b) => a - b);
const avg = durations.reduce((s, d) => s + d, 0) / durations.length;
const p50 = durations[Math.floor(durations.length * 0.5)]!;
const p95 = durations[Math.floor(durations.length * 0.95)]!;

const report = {
  suite: 'world-step-baseline',
  entities: ENTITY_COUNT,
  frames: FRAMES,
  systems: systems.length,
  avgMsPerFrame: Math.round(avg * 1000) / 1000,
  p50MsPerFrame: Math.round(p50 * 1000) / 1000,
  p95MsPerFrame: Math.round(p95 * 1000) / 1000,
  peakHeapMB: Math.round((peakHeap / 1024 / 1024) * 10) / 10,
  node: process.version,
};

console.log(JSON.stringify(report));
// 非阻塞指标：只输出不设门限；1.4.0 起与本次数值对照判断回归归属
