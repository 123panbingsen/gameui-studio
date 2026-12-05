/**
 * 运行时 World 测试（1.4.0 地基，含评审修订：事件双缓冲 / isKeyDown / 深冻结防御）
 */
import { describe, it, expect } from 'vitest';
import { createWorld, withInput, pushEvent, stepWorld, isKeyDown, type System, type World } from '../src/runtime/world';
import { createElement } from '../src/core/doc';
import { elementToEntity } from '../src/core/scene-graph';
import type { Scene, Entity } from '../src/core/types';
import { IdGen } from '../src/core/id';

const scene = (): Scene => {
  const gen = new IdGen(() => 0.3);
  const el = createElement(gen, 'rect', { x: 0, y: 0, w: 10, h: 10 }, { name: 'box', fill: '#111', radius: 0 });
  const e2: Entity = { ...elementToEntity(el), id: 'e2', name: 'e2' };
  return { id: 'sc1', name: 'S', entities: [elementToEntity(el), e2] };
};

/** 把 e2 的 transform.x 平移 dx 的演示系统（只整体替换，绝不原地改） */
const mover = (dx: number): System => (world) => ({
  ...world,
  entities: world.entities.map((e) =>
    e.id === 'e2'
      ? { ...e, components: { ...e.components, transform: { ...e.components.transform, x: e.components.transform.x + dx } } }
      : e,
  ),
});

describe('createWorld', () => {
  it('初始状态与实体逐层拷贝', () => {
    const s = scene();
    const w = createWorld(s);
    expect(w.time).toBe(0);
    expect(w.inbox).toEqual([]);
    expect(w.outbox).toEqual([]);
    expect(w.save).toEqual({});
    expect(w.input).toEqual({ pointer: { x: 0, y: 0, down: false }, keys: [] });
    expect(w.entities).toHaveLength(2);
    // 拷贝语义：改运行时实体（含 transform 内层）不影响编辑态场景
    w.entities[0]!.components.transform.x = 999;
    expect(s.entities[0]!.components.transform.x).toBe(0);
    expect(w.entities[0]!.components).not.toBe(s.entities[0]!.components);
  });
});

describe('stepWorld（双缓冲）', () => {
  it('时间累加、系统按序执行、dt 透传（新参数序 world, dt, systems）', () => {
    const seen: number[] = [];
    const dtCapture: System = (w, dt) => {
      seen.push(dt);
      return w;
    };
    const log: string[] = [];
    const next = stepWorld(createWorld(scene()), 1 / 60, [dtCapture, (w) => { log.push('run'); return w; }, dtCapture]);
    expect(next.time).toBeCloseTo(1 / 60);
    expect(seen).toEqual([1 / 60, 1 / 60]);
    expect(log).toEqual(['run']);
  });

  it('本帧事件进 outbox，下一帧翻转为 inbox（统一 1 帧延迟）', () => {
    const emitter: System = (world) => pushEvent(world, { type: 'hit', entityId: 'e2' });
    const frame1 = stepWorld(createWorld(scene()), 0.016, [emitter]);
    expect(frame1.outbox).toEqual([{ type: 'hit', entityId: 'e2' }]);
    expect(frame1.inbox).toEqual([]);
    // 下一帧：outbox → inbox，系统在 inbox 只读消费
    let frame2 = stepWorld(frame1, 0.016, []);
    expect(frame2.inbox).toEqual([{ type: 'hit', entityId: 'e2' }]);
    expect(frame2.outbox).toEqual([]);
    // 再下一帧：未再产生事件，inbox 清空（不跨帧残留）
    frame2 = stepWorld(frame2, 0.016, []);
    expect(frame2.inbox).toEqual([]);
  });

  it('系统只读 inbox 不受系统顺序影响（触发器语义与顺序无关）', () => {
    const emitter: System = (world) => pushEvent(world, { type: 'spawn-collision' });
    const reader: System = (world) => ({ ...world, save: { seen: world.inbox.length } });
    const a = stepWorld(createWorld(scene()), 0.016, [emitter, reader]);
    const b = stepWorld(createWorld(scene()), 0.016, [reader, emitter]);
    expect(a.save['seen']).toBe(0);
    expect(b.save['seen']).toBe(0);
    // 两者在下一帧看到同一份 inbox
    expect(stepWorld(a, 0.016, [reader]).save['seen']).toBe(1);
    expect(stepWorld(b, 0.016, [reader]).save['seen']).toBe(1);
  });

  it('save 跨帧持久、原 world 不可变', () => {
    const inc: System = (world) => ({ ...world, save: { n: ((world.save['n'] as number) ?? 0) + 1 } });
    const w = createWorld(scene());
    const next = stepWorld(w, 0.016, [inc, inc]);
    expect(next.save['n']).toBe(2);
    expect(w.time).toBe(0);
    expect(w.save).toEqual({});
    expect(w.entities[1]!.components.transform.x).toBe(0);
  });
});

describe('withInput / isKeyDown / pushEvent', () => {
  it('输入整体替换且不可变', () => {
    const w = createWorld(scene());
    const next = withInput(w, { pointer: { x: 5, y: 6, down: true }, keys: ['ArrowLeft'] });
    expect(next.input.pointer.down).toBe(true);
    expect(w.input.pointer.down).toBe(false);
  });

  it('isKeyDown 辅助查询', () => {
    const input = { pointer: { x: 0, y: 0, down: false }, keys: ['Space', 'ArrowLeft'] };
    expect(isKeyDown(input, 'Space')).toBe(true);
    expect(isKeyDown(input, 'KeyA')).toBe(false);
  });

  it('pushEvent 追加到 outbox 且不可变', () => {
    const w = pushEvent(createWorld(scene()), { type: 'a' });
    const w2 = pushEvent(w, { type: 'b', payload: { n: 1 } });
    expect(w2.outbox.map((e) => e.type)).toEqual(['a', 'b']);
    expect(w.outbox).toHaveLength(1);
  });
});

describe('不可变铁律：深冻结场景连跑 10 帧', () => {
  function deepFreeze<T>(obj: T): T {
    if (obj && typeof obj === 'object') {
      for (const v of Object.values(obj as Record<string, unknown>)) deepFreeze(v);
      Object.freeze(obj);
    }
    return obj;
  }

  it('任何原地写都会在严格模式抛错——系统只整体替换', () => {
    const s = deepFreeze(scene());
    const w = createWorld(s);
    const systems: System[] = [
      mover(2),
      (world) => pushEvent(world, { type: 'tick' }),
      (world) => withInput(world, { pointer: { x: 1, y: 1, down: false }, keys: ['KeyA'] }),
    ];
    let cur: World = w;
    for (let i = 0; i < 10; i++) {
      cur = stepWorld(cur, 1 / 60, systems);
      // 编辑态场景始终未被运行时污染
      expect(s.entities[0]!.components.transform.x).toBe(0);
    }
    expect(cur.entities[1]!.components.transform.x).toBe(20);
  });
});

describe('多帧推进', () => {
  it('移动系统累计位移，只动目标实体', () => {
    let w: World = createWorld(scene());
    for (let i = 0; i < 5; i++) w = stepWorld(w, 0.016, [mover(2)]);
    expect(w.entities[1]!.components.transform.x).toBe(10);
    expect(w.entities[0]!.components.transform.x).toBe(0);
  });
});
