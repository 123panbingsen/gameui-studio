/**
 * 游戏运行时 World — 纯函数状态机地基（1.4.0 首块）
 * 延续 1.0 试玩预览同一条路：不可变世界 + 系统顺序折叠，可单测、可回放、可时间旅行。
 *
 * 事件双缓冲（决策 3）：inbox 只读上一帧完整事件，outbox 收本帧产生的事件，
 * 帧尾由下一次 stepWorld 翻转为 inbox。保住「不跨帧残留、每帧状态确定」，且触发器
 * 行为与系统顺序无关（script-vm 在流水线中的位置不再影响事件可见性）。
 * 统一 1 帧延迟（60fps ≈ 16ms）；唯一注意场景：spawn 后立刻碰撞在下一帧判定（标准做法）。
 *
 * 架构铁律（与 core 全线一致）：系统只整体替换，绝不原地改 World / Entity / 组件。
 */
import type { Entity, Scene } from '../core/types';

export interface InputState {
  pointer: { x: number; y: number; down: boolean };
  /** 本帧按下的键（数组承载：可序列化、每帧整体替换，不引入可变别名） */
  keys: readonly string[];
}

/** 游戏事件：碰撞/点击/自定义等 */
export interface GameEvent {
  type: string;
  entityId?: string;
  payload?: Record<string, unknown>;
}

export interface World {
  entities: Entity[];
  /** 累计运行秒数 */
  time: number;
  input: InputState;
  /** 上一帧完整事件，本帧只读（帧首由上帧 outbox 翻转而来） */
  inbox: readonly GameEvent[];
  /** 本帧产生的事件，帧尾翻转为下一帧 inbox */
  outbox: GameEvent[];
  /** 存档可见状态（跨帧持久，1.6.0 接存档序列化） */
  save: Record<string, unknown>;
}

/** 系统：World → World 纯函数，按注册顺序执行（顺序只影响同帧状态可见性，不影响触发器语义） */
export type System = (world: World, dt: number) => World;

/** 从编辑态场景构建初始世界：实体/组件袋/transform 逐层拷贝，编辑区后续修改不渗入运行时。
 *  更深对象（anchor.margin、nineSlice 等）按「系统只整体替换」约定共享。 */
export function createWorld(scene: Scene): World {
  return {
    entities: scene.entities.map((e) => ({
      ...e,
      components: { ...e.components, transform: { ...e.components.transform } },
    })),
    time: 0,
    input: { pointer: { x: 0, y: 0, down: false }, keys: [] },
    inbox: [],
    outbox: [],
    save: {},
  };
}

/** 整体替换输入状态（输入系统在帧首调用一次） */
export function withInput(world: World, input: InputState): World {
  return { ...world, input };
}

/** 按键查询辅助（避免 .includes 散落到各系统） */
export function isKeyDown(input: InputState, key: string): boolean {
  return input.keys.includes(key);
}

/** 向 outbox 追加本帧事件（不可变） */
export function pushEvent(world: World, event: GameEvent): World {
  return { ...world, outbox: [...world.outbox, event] };
}

/** 推进一帧：时间累加 → inbox 翻转为上帧 outbox、outbox 清空 → 系统按顺序折叠 */
export function stepWorld(world: World, dt: number, systems: readonly System[] = []): World {
  let w: World = { ...world, time: world.time + dt, inbox: world.outbox, outbox: [] };
  for (const system of systems) w = system(w, dt);
  return w;
}
