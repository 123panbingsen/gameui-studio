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
import type { AnimationClip, Entity, Scene } from '../core/types';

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

/**
 * 世界变换（每帧派生，transformSystem 重建，不写回组件、不进存档）：
 * - transformSystem 之前的系统读到的是**上一帧**的值；脚本要读当前位置请读 transform 局部值
 * - collision / 命中测试 / 渲染（实体路径）只读本表
 *
 * 尺寸契约（类型本身可验证，不要靠注释猜）：
 * - w/h 已乘入父链全部累积 scale，**恒为正**；消费端不得再乘任何缩放
 * - sx/sy 只有 1 | -1，仅表示镜像符号，**不得**用于缩放 w/h；
 *   真正的累积缩放值只存在于 transformSystem 内部递归，不进这张表
 * - x/y 是镜像对翻后的世界左上角
 */
export interface WorldTransform {
  x: number;
  y: number;
  w: number;
  h: number;
  /** 累积旋转角（度，与 TransformComponent.rotation 同单位） */
  rotation: number;
  /** X 镜像符号：-1 表示沿父链净翻转 */
  sx: 1 | -1;
  sy: 1 | -1;
}

/**
 * 动画运行态（住 World，不进文档、不写组件）：
 * 定义（clipIds/speed/autoPlay）在 AnimatorComponent；t/frame/playing 只在这里。
 */
export interface AnimatorState {
  clipId: string;
  /** 剪辑内累计秒数 */
  t: number;
  /** 当前帧下标（frames[]） */
  frame: number;
  playing: boolean;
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
  /** 世界视口：设计稿尺寸（根锚点 design 基准）与运行时尺寸（预览分辨率 / stretch 基准）。
   *  优先级：createWorld 用 Scene.w/h 初始化 design；调用方（如预览）显式覆写 viewport 时以覆写为准，
   *  Scene.w/h 缺失时回落 0（无锚点实体不受影响）。 */
  viewport: { designW: number; designH: number; w: number; h: number };
  /** 本帧派生世界变换（transformSystem 重建；1.6.0 存档跳过此表） */
  transforms: ReadonlyMap<string, WorldTransform>;
  /** 动画剪辑定义库（从 doc.animations 拷入，运行时只读） */
  animations: readonly AnimationClip[];
  /** 动画运行态（animatorSystem 维护；1.6.0 存档跳过） */
  animators: ReadonlyMap<string, AnimatorState>;
}

/** 系统：World → World 纯函数，按注册顺序执行（顺序只影响同帧状态可见性，不影响触发器语义） */
export type System = (world: World, dt: number) => World;

/** 从编辑态场景构建初始世界：实体/组件袋/transform 逐层拷贝，编辑区后续修改不渗入运行时。
 *  更深对象（anchor.margin、nineSlice 等）按「系统只整体替换」约定共享。 */
export function createWorld(scene: Scene, animations: readonly AnimationClip[] = []): World {
  const designW = scene.w ?? 0;
  const designH = scene.h ?? 0;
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
    viewport: { designW, designH, w: designW, h: designH },
    transforms: new Map(),
    animations,
    animators: new Map(),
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

/* ── 帧循环入口：dt 钳制 + 固定步长（1.4.0）── */

/** 单帧 dt 上限：切标签页回来一次 dt 可能是数秒，animator 跳帧 / collision 穿透 / everyFrame 堆积；
 *  统一钳到 0.1s（最低 10fps 等效步长），钳掉的时间直接丢弃、不补帧 */
export const MAX_FRAME_DT = 0.1;

/** 固定步长累加器（物理/碰撞以 1/60 推进，渲染用可变 dt 插值） */
export interface FixedStepClock {
  accumulator: number;
}

export function createFixedStepClock(): FixedStepClock {
  return { accumulator: 0 };
}

/**
 * 可变显示帧 → 固定步长推进（**调用方**使用；stepWorld 保持纯函数，内建钳制会破坏可回放性）：
 * - rawDt 先钳到 MAX_FRAME_DT
 * - 以 fixedDt（缺省 1/60）为步长反复 stepWorld
 * - 返回新的 clock（**绝不原地改入参**）：回放只重放 steps 整数序列即可逐帧一致，
 *   不要存 rawDt——浮点累加误差会进回放
 * - alpha 预留给渲染插值；1.4.0 渲染器直读 transforms，暂不消费
 */
export function advanceFixedStep(
  world: World,
  clock: FixedStepClock,
  rawDt: number,
  systems: readonly System[],
  fixedDt = 1 / 60,
): { world: World; clock: FixedStepClock; steps: number; alpha: number } {
  const clamped = Math.max(0, Math.min(rawDt, MAX_FRAME_DT));
  let accumulator = clock.accumulator + clamped;
  let next = world;
  let steps = 0;
  while (accumulator >= fixedDt) {
    next = stepWorld(next, fixedDt, systems);
    accumulator -= fixedDt;
    steps += 1;
  }
  return { world: next, clock: { accumulator }, steps, alpha: accumulator / fixedDt };
}
