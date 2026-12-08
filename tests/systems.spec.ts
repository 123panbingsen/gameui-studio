/**
 * 世界变换系统测试（1.4.0 PR2：嵌套坐标 / 锚点相对父 / 固定步长）
 */
import { describe, it, expect } from 'vitest';
import {
  advanceFixedStep,
  createFixedStepClock,
  createWorld,
  MAX_FRAME_DT,
  stepWorld,
  type World,
} from '../src/runtime/world';
import { transformSystem } from '../src/runtime/systems';
import type { Entity, Scene } from '../src/core/types';

type TransformPatch = Partial<Entity['components']['transform']>;

const entity = (id: string, transform: TransformPatch = {}, over: Partial<Entity> = {}): Entity => ({
  id,
  name: id,
  components: {
    transform: { x: 0, y: 0, w: 10, h: 10, rotation: 0, scaleX: 1, scaleY: 1, ...transform },
  },
  ...over,
});

const scene = (entities: Entity[], w = 200, h = 100): Scene => ({ id: 's', name: 'S', entities, w, h });

const run = (entities: Entity[], w = 200, h = 100): World =>
  transformSystem(createWorld(scene(entities, w, h)));

describe('transformSystem：嵌套世界坐标', () => {
  it('自顶向下累积位置（数组序打乱也不影响父子计算）', () => {
    const root = entity('root', { x: 10, y: 20, w: 100, h: 50 });
    const child = entity('child', { x: 5, y: 6, w: 20, h: 10 }, { parentId: 'root' });
    const grand = entity('grand', { x: 1, y: 1, w: 5, h: 5 }, { parentId: 'child' });

    const world = run([grand, child, root]);
    expect(world.transforms.get('root')).toEqual({
      x: 10, y: 20, w: 100, h: 50, rotation: 0, sx: 1, sy: 1,
    });
    expect(world.transforms.get('child')).toMatchObject({ x: 15, y: 26, w: 20, h: 10 });
    expect(world.transforms.get('grand')).toMatchObject({ x: 16, y: 27, w: 5, h: 5 });
  });

  it('scale 沿树累积：w/h 已含累积 scale，sx/sy 只表达镜像', () => {
    const root = entity('root', { w: 100, h: 100, scaleX: 2, scaleY: 2 });
    const child = entity('child', { x: 10, y: 10, w: 5, h: 5 }, { parentId: 'root' });
    const grand = entity('grand', { x: 1, y: 1, w: 4, h: 4, scaleX: 0.5, scaleY: 0.5 }, { parentId: 'child' });

    const world = run([root, child, grand]);
    expect(world.transforms.get('child')).toMatchObject({ x: 20, y: 20, w: 10, h: 10, sx: 1, sy: 1 });
    expect(world.transforms.get('grand')).toMatchObject({ x: 22, y: 22, w: 4, h: 4, sx: 1, sy: 1 });
  });

  it('镜像：世界 w/h 恒正、左上角对翻，sx/sy 只给 -1 符号', () => {
    const mirror = entity('mirror', { x: 0, y: 0, w: 100, h: 50, scaleX: -1, scaleY: -1 });
    const world = run([mirror]);
    expect(world.transforms.get('mirror')).toEqual({
      x: 0, y: 0, w: 100, h: 50, rotation: 0, sx: -1, sy: -1,
    });

    // 父链镜像：子矩形向左展开，AABB 的左上角 = 映射原点 - 世界宽
    const child = entity('child', { x: 10, y: 5, w: 20, h: 10 }, { parentId: 'mirror' });
    const nested = run([mirror, child]);
    expect(nested.transforms.get('child')).toEqual({
      x: -30, y: -15, w: 20, h: 10, rotation: 0, sx: -1, sy: -1,
    });
  });

  it('rotation 沿树累加', () => {
    const root = entity('root', { rotation: 30 });
    const child = entity('child', { rotation: 15 }, { parentId: 'root' });
    const world = run([root, child]);
    expect(world.transforms.get('child')!.rotation).toBe(45);
  });
});

describe('transformSystem：anchor 相对父（与导出器父子语义一致）', () => {
  it('嵌套 + stretch-all：子填充父的局部矩形减边距', () => {
    const parent = entity('panel', { x: 50, y: 60, w: 100, h: 80 });
    const child = entity(
      'content',
      {
        x: 0, y: 0, w: 20, h: 10,
        anchor: { preset: 'stretch-all', margin: { left: 10, top: 10, right: 10, bottom: 10 } },
      },
      { parentId: 'panel' },
    );

    const world = run([parent, child]);
    expect(world.transforms.get('content')).toMatchObject({ x: 60, y: 70, w: 80, h: 60 });
  });

  it('父 scaleX=2：margin 在父局部空间解析后随 scale 放大（10 → 20 世界像素）', () => {
    const parent = entity('panel', { x: 0, y: 0, w: 100, h: 100, scaleX: 2, scaleY: 1 });
    const child = entity(
      'content',
      {
        x: 0, y: 0, w: 20, h: 20,
        anchor: { preset: 'stretch-all', margin: { left: 10, top: 10, right: 10, bottom: 10 } },
      },
      { parentId: 'panel' },
    );
    const world = run([parent, child]);
    // 局部 (10,10,80,80) → 世界 w = (100-20)*2 = 160，x = 10*2 = 20
    expect(world.transforms.get('content')).toMatchObject({ x: 20, y: 10, w: 160, h: 80 });
  });

  it('根实体锚点仍按「设计稿 → 运行时尺寸」映射（旧预览语义）', () => {
    const el = entity('bar', {
      x: 150, y: 70, w: 40, h: 20,
      anchor: { preset: 'bottom-right' },
    });
    const base = createWorld(scene([el], 200, 100));
    const world = transformSystem({ ...base, viewport: { designW: 200, designH: 100, w: 400, h: 200 } });
    // ext.right = 200 - 150 - 40 = 10；runtime 400 → x = 400 - 10 - 40 = 350
    expect(world.transforms.get('bar')).toMatchObject({ x: 350, y: 170, w: 40, h: 20 });
  });
});

describe('transformSystem：派生数据边界', () => {
  it('不写组件、不替换实体数组；transforms 每帧重建', () => {
    const root = entity('root', { x: 10 });
    const base = createWorld(scene([root]));
    const world = transformSystem(base);
    expect(world.entities).toBe(base.entities);
    expect(base.entities[0]!.components.transform.x).toBe(10);
    expect(world.transforms.size).toBe(1);
    expect(world.transforms).not.toBe(base.transforms);
  });

  it('transform 之前的系统读到上一帧 transforms（注释契约）', () => {
    const reader = (world: World): World => ({ ...world, save: { seen: world.transforms.size } });
    const w0 = createWorld(scene([entity('a'), entity('b')]));
    expect(w0.transforms.size).toBe(0);

    const w1 = stepWorld(w0, 1 / 60, [reader, transformSystem]);
    expect(w1.save['seen']).toBe(0); // 本帧 transform 还没跑
    const w2 = stepWorld(w1, 1 / 60, [reader, transformSystem]);
    expect(w2.save['seen']).toBe(2); // 上一帧的值
  });
});

describe('固定步长与 dt 钳制（帧循环入口，stepWorld 保持纯函数）', () => {
  it('可变显示帧按 1/60 累加推进，返回 steps / alpha，且不原地改 clock', () => {
    const w0 = createWorld(scene([]));
    const clock = createFixedStepClock();
    const r = advanceFixedStep(w0, clock, 0.05, []);
    expect(r.steps).toBe(3);
    expect(r.world.time).toBeCloseTo(0.05, 10);
    expect(r.alpha).toBeGreaterThanOrEqual(0);
    expect(r.alpha).toBeLessThan(1);
    expect(clock.accumulator).toBe(0); // 入参 clock 未被 mutate，回放才是纯函数
  });

  it('dt 钳到 MAX_FRAME_DT：切标签页回来不补帧', () => {
    const w0 = createWorld(scene([]));
    const r = advanceFixedStep(w0, createFixedStepClock(), 5, []);
    expect(r.world.time).toBeLessThanOrEqual(MAX_FRAME_DT + 1e-9);
    expect(r.world.time).toBeGreaterThan(MAX_FRAME_DT - 1 / 60);
  });

  it('跨多帧累加不丢时间：每帧 0.02s，三帧后共 6 个固定步', () => {
    let world = createWorld(scene([]));
    let clock = createFixedStepClock();
    for (let i = 0; i < 3; i += 1) {
      const r = advanceFixedStep(world, clock, 0.02, []);
      world = r.world;
      clock = r.clock;
    }
    // 每帧 0.02s：三帧累计 0.06s，固定步 1/60 → 恰好推进 3 步（0.05s），余 0.01s 留在累加器
    expect(world.time).toBeCloseTo(0.05, 10);
    expect(clock.accumulator).toBeCloseTo(0.01, 10);
  });
});
