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
  withInput,
  type System,
  type World,
} from '../src/runtime/world';
import { animatorSystem, collisionNotes, collisionSystem, defaultSystems, inputSystem, transformSystem } from '../src/runtime/systems';
import type { AnimationClip, Entity, Scene } from '../src/core/types';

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

  it('跨多帧累加不丢时间：每帧 0.02s，三帧推进 3 个固定步', () => {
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

describe('inputSystem：输入翻译为 outbox 事件', () => {
  it('按键与指针按下产 key / pointerdown，下一帧才进 inbox（双缓冲）', () => {
    const w0 = withInput(createWorld(scene([])), {
      pointer: { x: 3, y: 4, down: true },
      keys: ['Space'],
    });
    const w1 = stepWorld(w0, 1 / 60, [inputSystem]);
    expect(w1.outbox.map((e) => e.type)).toEqual(['key', 'pointerdown']);
    expect(w1.outbox[1]?.payload).toEqual({ x: 3, y: 4 });
    expect(w1.inbox).toEqual([]);

    const w2 = stepWorld(w1, 1 / 60, []);
    expect(w2.inbox.map((e) => e.type)).toEqual(['key', 'pointerdown']);
    expect(w2.outbox).toEqual([]);
  });

  it('无输入返回原对象（不换壳）', () => {
    const w = createWorld(scene([]));
    expect(inputSystem(w)).toBe(w);
  });
});

describe('animatorSystem：运行态住 World，定义不落组件', () => {
  const clip: AnimationClip = { id: 'walk', name: 'walk', frames: ['f0', 'f1', 'f2', 'f3'], fps: 4, loop: true };

  const actor = (animator: NonNullable<Entity['components']['animator']>): Entity => {
    const base = entity('hero', { w: 10, h: 10 });
    return { ...base, components: { ...base.components, animator } };
  };

  it('按 fps 推进 frame，loop 取模；实体与组件引用不变', () => {
    const hero = actor({ clipIds: ['walk'], autoPlay: true });
    let w = createWorld(scene([hero]), [clip]);
    const entitiesBefore = w.entities;
    const animatorBefore = w.entities[0]!.components.animator;

    w = stepWorld(w, 0.25, [animatorSystem]);
    expect(w.animators.get('hero')).toMatchObject({ clipId: 'walk', t: 0.25, frame: 1, playing: true });

    w = stepWorld(w, 0.25, [animatorSystem]);
    expect(w.animators.get('hero')!.frame).toBe(2);

    w = stepWorld(w, 0.5, [animatorSystem]); // t = 1.0 → frame 4 % 4 = 0
    expect(w.animators.get('hero')!.frame).toBe(0);

    expect(w.entities).toBe(entitiesBefore);
    expect(w.entities[0]!.components.animator).toBe(animatorBefore);
  });

  it('speed 缩放时间；非 loop 钳末帧；defaultClipId 优先', () => {
    const fast = actor({ clipIds: ['idle', 'walk'], defaultClipId: 'walk', autoPlay: true, speed: 2 });
    let w = createWorld(scene([fast]), [clip]);
    w = stepWorld(w, 0.25, [animatorSystem]);
    expect(w.animators.get('hero')).toMatchObject({ clipId: 'walk', t: 0.5, frame: 2 });

    const once: AnimationClip = { ...clip, id: 'once', loop: false };
    const playing = actor({ clipIds: ['once'], autoPlay: true });
    let w2 = createWorld(scene([playing]), [once]);
    w2 = stepWorld(w2, 2, [animatorSystem]);
    expect(w2.animators.get('hero')!.frame).toBe(3);
  });

  it('autoPlay=false 保持静止；剪辑定义缺失不产状态', () => {
    const paused = actor({ clipIds: ['walk'], autoPlay: false });
    let w = stepWorld(createWorld(scene([paused]), [clip]), 0.5, [animatorSystem]);
    expect(w.animators.get('hero')).toMatchObject({ t: 0, frame: 0, playing: false });

    const missing = actor({ clipIds: ['nope'], autoPlay: true });
    w = stepWorld(createWorld(scene([missing]), []), 0.5, [animatorSystem]);
    expect(w.animators.size).toBe(0);
  });
});

describe('流水线顺序：input → animator → transform', () => {
  it('同一帧内输入先产事件、动画推时间、变换最后重建世界坐标', () => {
    const base = entity('hero', { x: 1, y: 2, w: 10, h: 10 });
    const hero: Entity = {
      ...base,
      components: {
        ...base.components,
        animator: { clipIds: ['walk'], autoPlay: true },
      },
    };
    const clip: AnimationClip = { id: 'walk', name: 'walk', frames: ['f0', 'f1'], fps: 4, loop: true };
    const w0 = withInput(createWorld(scene([hero], 100, 100), [clip]), {
      pointer: { x: 0, y: 0, down: true },
      keys: [],
    });

    const w1 = stepWorld(w0, 0.25, [inputSystem, animatorSystem, transformSystem]);
    expect(w1.outbox.map((e) => e.type)).toEqual(['pointerdown']);
    expect(w1.animators.get('hero')!.frame).toBe(1);
    expect(w1.transforms.get('hero')).toMatchObject({ x: 1, y: 2, w: 10, h: 10 });
  });
});

describe('collisionSystem：数组序配对、只写 outbox', () => {
  const solid = (
    id: string,
    x: number,
    y: number,
    size: { w?: number; h?: number } = {},
    over: Partial<Entity> = {},
    circle = false,
  ): Entity => {
    const w = size.w ?? 10;
    const h = size.h ?? 10;
    const base = entity(id, { x, y, w, h });
    return {
      ...base,
      components: {
        ...base.components,
        collider: circle
          ? { shape: 'circle', offsetX: 0, offsetY: 0, isTrigger: false, radius: w / 2 }
          : { shape: 'box', offsetX: 0, offsetY: 0, isTrigger: false },
      },
      ...over,
    };
  };

  const collide = (entities: Entity[]): World =>
    stepWorld(createWorld(scene(entities)), 1 / 60, [transformSystem, collisionSystem]);

  it('相交对按数组序对称发两条；不相交不产', () => {
    const a = solid('a', 0, 0);
    const b = solid('b', 5, 5);
    const c = solid('c', 100, 100);
    const w = collide([a, b, c]);
    expect(w.outbox).toEqual([
      { type: 'collision', entityId: 'a', payload: { otherId: 'b', trigger: false } },
      { type: 'collision', entityId: 'b', payload: { otherId: 'a', trigger: false } },
    ]);
  });

  it('配对顺序跟 entities 数组一致，不按 id 排序', () => {
    const w = collide([solid('b', 5, 5), solid('a', 0, 0)]);
    expect(w.outbox.map((e) => e.entityId)).toEqual(['b', 'a']);
    expect(w.outbox[0]).toMatchObject({ entityId: 'b', payload: { otherId: 'a' } });
    expect(w.outbox[1]).toMatchObject({ entityId: 'a', payload: { otherId: 'b' } });
  });

  it('圆 / 圆、圆 / 盒相交；隐藏实体跳过', () => {
    const c1 = solid('c1', 0, 0, { w: 10, h: 10 }, {}, true);
    const c2 = solid('c2', 8, 0, { w: 10, h: 10 }, {}, true);
    expect(collide([c1, c2]).outbox).toHaveLength(2);

    const box = solid('box', 8, 0);
    expect(collide([solid('c3', 0, 0, { w: 10, h: 10 }, {}, true), box]).outbox).toHaveLength(2);

    const hidden = solid('hidden', 5, 5, {}, { visible: false });
    expect(collide([solid('a', 0, 0), hidden]).outbox).toHaveLength(0);
  });

  it('镜像：collider offset 翻号，与镜像位置的非镜像实体结果一致', () => {
    const make = (id: string, scaleX: 1 | -1, offsetX: number): Entity => {
      const base = entity(id, { x: 0, y: 0, w: 40, h: 10, scaleX, scaleY: 1 });
      return {
        ...base,
        components: { ...base.components, collider: { shape: 'box', offsetX, offsetY: 0, isTrigger: false } },
      };
    };
    // 镜像：local [10,20] → 世界 [40-20, 40-10] = [20,30]；非镜像 offset 20 → 同一区间
    const mirrored = make('m', -1, 10);
    const normal = make('n', 1, 20);
    const probe = solid('probe', 25, 0, { w: 10, h: 10 });

    const wm = collide([mirrored, probe]);
    const wn = collide([normal, probe]);
    expect(wm.outbox.map((e) => e.entityId)).toEqual(['m', 'probe']);
    expect(wn.outbox.map((e) => e.entityId)).toEqual(['n', 'probe']);
  });

  it('触发器标记进 payload；不写 transform / 实体', () => {
    const a: Entity = {
      ...solid('a', 0, 0),
      components: {
        ...solid('a', 0, 0).components,
        collider: { shape: 'box', offsetX: 0, offsetY: 0, isTrigger: true },
      },
    };
    const b = solid('b', 5, 5);
    const before = createWorld(scene([a, b]));
    const world = stepWorld(before, 1 / 60, [transformSystem, collisionSystem]);
    expect(world.outbox[0]?.payload?.['trigger']).toBe(true);
    expect(world.entities).toBe(before.entities);
  });

  it('defaultSystems 本版返回四个：input → animator → transform → collision', () => {
    expect(defaultSystems().map((s) => s.name)).toEqual([
      'inputSystem',
      'animatorSystem',
      'transformSystem',
      'collisionSystem',
    ]);
  });

  it('collisionNotes：旋转 / 非均匀圆显式上报，不留只活在注释里的限制', () => {
    const rotatedBase = solid('r', 0, 0);
    const rotated: Entity = {
      ...rotatedBase,
      components: {
        ...rotatedBase.components,
        transform: { ...rotatedBase.components.transform, rotation: 45 },
      },
    };
    expect(collisionNotes(rotated)).toEqual(['rotation']);

    const circleBase = entity('c', { x: 0, y: 0, w: 20, h: 20, scaleX: 2, scaleY: 1 });
    const circle: Entity = {
      ...circleBase,
      components: {
        ...circleBase.components,
        collider: { shape: 'circle', offsetX: 0, offsetY: 0, isTrigger: false },
      },
    };
    expect(collisionNotes(circle)).toEqual(['nonUniformCircle']);
    expect(collisionNotes(entity('plain'))).toEqual([]);
  });
});

describe('确定性：同一输入序列 600 帧逐帧一致', () => {
  const clip: AnimationClip = { id: 'walk', name: 'walk', frames: ['f0', 'f1'], fps: 4, loop: true };

  const buildScene = (): Scene => {
    const mover: Entity = {
      ...entity('mover', { x: 0, y: 0, w: 10, h: 10 }),
      components: {
        ...entity('mover').components,
        animator: { clipIds: ['walk'], autoPlay: true },
        collider: { shape: 'box', offsetX: 0, offsetY: 0, isTrigger: false },
      },
    };
    const wall = entity('wall', { x: 40, y: 0, w: 10, h: 10 });
    const wallSolid: Entity = {
      ...wall,
      components: {
        ...wall.components,
        collider: { shape: 'box', offsetX: 0, offsetY: 0, isTrigger: true },
      },
    };
    return { id: 's', name: 'S', entities: [mover, wallSolid], w: 200, h: 100 };
  };

  const moverSystem: System = (world, dt) => ({
    ...world,
    entities: world.entities.map((e) =>
      e.id === 'mover'
        ? { ...e, components: { ...e.components, transform: { ...e.components.transform, x: e.components.transform.x + dt * 30 } } }
        : e,
    ),
  });

  const run = (): string[] => {
    const systems: System[] = [inputSystem, animatorSystem, moverSystem, transformSystem, collisionSystem];
    let world = createWorld(buildScene(), [clip]);
    let clock = createFixedStepClock();
    const snapshots: string[] = [];
    for (let i = 0; i < 600; i += 1) {
      world = withInput(world, {
        pointer: { x: 0, y: 0, down: false },
        keys: i % 3 === 0 ? ['ArrowRight'] : [],
      });
      const r = advanceFixedStep(world, clock, 1 / 60, systems);
      world = r.world;
      clock = r.clock;
      snapshots.push(
        JSON.stringify({
          time: world.time,
          entities: world.entities,
          animators: [...world.animators.entries()],
          transforms: [...world.transforms.entries()],
          outbox: world.outbox,
        }),
      );
    }
    return snapshots;
  };

  /** FNV-1a 32 位：把 600 帧快照固化成期望值，跨机器/跨 Node 的浮点漂移会当场变红 */
  function fnv1a(text: string): number {
    let hash = 0x811c9dc5;
    for (let i = 0; i < text.length; i += 1) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    return hash >>> 0;
  }

  it('两次独立运行逐帧一致，且 600 帧快照哈希固定', () => {
    const a = run();
    const b = run();
    expect(a).toEqual(b);
    expect(a.some((s) => s.includes('"collision"'))).toBe(true);
    expect(fnv1a(a.join('\n'))).toBe(2395081969);
  });
});
