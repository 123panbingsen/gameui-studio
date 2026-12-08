/**
 * 性能基线（评审补充发现 #3）：10k 实体 × 600 帧，记录 ms/frame 与峰值堆。
 * 「每帧不可变更新的 GC 压力」是运行时头号风险——1.3.0 先埋基线，1.4.0 系统进来后
 * 回归才有对照。CI 作为非阻塞指标输出（continue-on-error）。
 *
 * 运行：npm run perf（经 esbuild 打包到 .runtime/ 后执行，产物不入库）
 */
import { createWorld, stepWorld, pushEvent, isKeyDown, type System, type World } from '../src/runtime/world';
import { elementsToEntities, query } from '../src/core/scene-graph';
import { transformSystem, collisionSystem } from '../src/runtime/systems';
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

/** 帧系统 2：按组件查询（query 每帧全量 filter 的分配路径纳入基线） */
const broadphase: System = (world) => ({
  ...world,
  save: { candidates: query(world.entities, 'collider', 'sprite').length },
});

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

/** 单轮：重建世界后跑 FRAMES 帧，返回本轮统计 */
function runRound(): { avg: number; p50: number; p95: number; peakHeapMB: number } {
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
  return {
    avg,
    p50: durations[Math.floor(durations.length * 0.5)]!,
    p95: durations[Math.floor(durations.length * 0.95)]!,
    peakHeapMB: Math.round((peakHeap / 1024 / 1024) * 10) / 10,
  };
}

/** 3 轮取中位数：单次运行的噪声可达 ±20%，基线必须自证分辨力 */
const ROUNDS = 3;
const rounds = Array.from({ length: ROUNDS }, () => runRound());

function median(xs: number[]): number {
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

function stddev(xs: number[]): number {
  const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
  return Math.sqrt(xs.reduce((s, x) => s + (x - mean) ** 2, 0) / xs.length);
}

const round1 = (n: number): number => Math.round(n * 1000) / 1000;
const avgValues = rounds.map((r) => r.avg);
const p95Values = rounds.map((r) => r.p95);

/** transformSystem 单项耗时（10k 实体逐帧重建 transforms；1.5.0 加空间索引时的对照） */
function measureTransform(): number {
  let w = createWorld(scene);
  for (let i = 0; i < 10; i++) w = transformSystem(w);
  const durations: number[] = [];
  for (let i = 0; i < FRAMES; i++) {
    const t0 = performance.now();
    w = transformSystem(w);
    durations.push(performance.now() - t0);
  }
  durations.sort((a, b) => a - b);
  return durations[Math.floor(durations.length * 0.5)]!;
}
const transformMs = median([measureTransform(), measureTransform(), measureTransform()]);

/** collisionSystem 规模曲线（O(n²)，1.5.0 均匀网格前的对照；实体网格摆放，无重叠事件噪声） */
function measureCollision(n: number): number {
  const entities: Entity[] = [];
  for (let i = 0; i < n; i += 1) {
    const col = i % 64;
    const row = Math.floor(i / 64);
    entities.push({
      id: `c${i}`,
      name: `c${i}`,
      components: {
        transform: { x: col * 64, y: row * 64, w: 32, h: 32, rotation: 0, scaleX: 1, scaleY: 1 },
        collider: { shape: 'box', offsetX: 0, offsetY: 0, isTrigger: false },
      },
    });
  }
  let w = createWorld({ id: 'col', name: 'Collision', entities, w: 4096, h: 4096 });
  w = transformSystem(w);
  collisionSystem(w); // 预热
  const t0 = performance.now();
  collisionSystem(w);
  return performance.now() - t0;
}
const collisionScale = [100, 500, 1000, 2000].map((n) => ({ n, ms: round1(measureCollision(n)) }));

const report = {
  suite: 'world-step-baseline',
  entities: ENTITY_COUNT,
  frames: FRAMES,
  systems: systems.length,
  rounds: ROUNDS,
  avgMsPerFrame: round1(median(avgValues)),
  avgStdDev: round1(stddev(avgValues)),
  p50MsPerFrame: round1(median(rounds.map((r) => r.p50))),
  p95MsPerFrame: round1(median(p95Values)),
  p95StdDev: round1(stddev(p95Values)),
  transformMsPerFrame: round1(transformMs),
  collisionScale,
  peakHeapMB: Math.max(...rounds.map((r) => r.peakHeapMB)),
  perRoundAvg: avgValues.map(round1),
  node: process.version,
};

console.log(JSON.stringify(report));
// 非阻塞指标：只输出不设门限；1.4.0 起与本次数值对照判断回归归属
// 分辨力：三轮 avg 标准差 <5% 时，5% 以上回归可归因；标准差过大时先查机器负载再谈归属
