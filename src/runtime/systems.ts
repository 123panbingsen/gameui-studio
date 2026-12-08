/**
 * 内置运行时系统（1.4.0）
 *
 * 系统固定顺序：input → script → animator → transform → collision
 * - transform 是全部空间查询的前置：任何读世界坐标的系统必须排在它后面
 * - collision 排最后，保证看到的是本帧全部位移（输入、脚本、动画）落定后的结果
 * - collision 只写 outbox、不写 transform，所以它后面不需要再跑一次 transform
 * - script 位置在 1.4.0 留空：script-vm 与 core/events.ts 定为 1.5.0 同版交付，
 *   本版不放空壳（拒绝「为演示而写的假系统」）
 * - 双缓冲只影响同帧状态可见性（inbox/outbox 统一 1 帧延迟），不影响触发器语义
 * - 1.5.0 script-vm 契约：World.transforms 是只读派生表，脚本改位置必须改**组件局部 transform**，
 *   不得写 transforms；script 排在 transform 之前，所以同帧位移会在本帧 transform 中生效
 */
import { anchoredBox } from '../core/geometry';
import { entitiesInTreeOrder } from '../core/scene-graph';
import type { Entity } from '../core/types';
import type { AnimatorState, GameEvent, World, WorldTransform } from './world';

/**
 * 世界变换系统：每帧重建 World.transforms（派生数据，不写组件、不进存档）。
 * 自顶向下累积：
 * - 根实体：锚点基准 = 页面设计视口（design）→ 运行时视口（w/h）
 * - 子实体：锚点在**父的局部空间**解析（基准 = 父锚点解析后的局部矩形；margin 与父局部同单位），
 *   再整体乘父链累积 scale —— 这样父 scaleX=2 时 margin 10 会变成 20 世界像素，与 uGUI
 *   offsetMin/offsetMax 在父局部空间、随 localScale 放大的行为一致
 * - w/h 恒为正（取 abs），镜像只进 sx/sy；父链镜像时子矩形向左/上展开，左上角跟随对翻
 * - 累积缩放值只在本函数内部递归持有，不暴露到 WorldTransform
 * - 遍历序 = rootsOf → childrenOf DFS（父先于子）；孤儿按根处理
 */
export function transformSystem(world: World): World {
  const byId = new Map<string, Entity>(world.entities.map((e) => [e.id, e]));
  const transforms = new Map<string, WorldTransform>();
  /** 实体的局部尺寸（锚点解析后、未乘 scale），作子实体锚点的 design/runtime 基准 */
  const localSizes = new Map<string, { w: number; h: number }>();
  /** 内部累积 scale（带符号），只用于递归推导；不进 WorldTransform */
  const accScales = new Map<string, { x: number; y: number }>();

  const pageDesign = { w: world.viewport.designW, h: world.viewport.designH };
  const pageRuntime = { w: world.viewport.w, h: world.viewport.h };

  for (const entity of entitiesInTreeOrder(world.entities)) {
    const t = entity.components.transform;
    const parent = entity.parentId ? byId.get(entity.parentId) : undefined;
    const parentWorld = parent ? transforms.get(parent.id) : undefined;
    const parentLocal = parent ? localSizes.get(parent.id) : undefined;
    const parentAcc = parent ? accScales.get(parent.id) : undefined;
    const parentScaleX = parentAcc?.x ?? 1;
    const parentScaleY = parentAcc?.y ?? 1;

    // 锚点基准：根 = 页面视口；子 = 父锚点解析后的局部矩形（同一局部空间，margin 单位一致）
    const design = parent ? (parentLocal ?? { w: parent.components.transform.w, h: parent.components.transform.h }) : pageDesign;
    const runtime = parent ? design : pageRuntime;

    const box =
      t.anchor && t.anchor.preset !== 'top-left'
        ? anchoredBox({ x: t.x, y: t.y, w: t.w, h: t.h, anchor: t.anchor }, design, runtime)
        : { x: t.x, y: t.y, w: t.w, h: t.h };

    const accX = parentScaleX * t.scaleX;
    const accY = parentScaleY * t.scaleY;
    const worldW = Math.abs(box.w * accX);
    const worldH = Math.abs(box.h * accY);

    // 父局部坐标 → 世界：位置乘父累积 scale；父链镜像时子矩形反向展开，左上角对翻
    const originX = (parentWorld?.x ?? 0) + box.x * parentScaleX;
    const originY = (parentWorld?.y ?? 0) + box.y * parentScaleY;
    const x = parentScaleX < 0 ? originX - worldW : originX;
    const y = parentScaleY < 0 ? originY - worldH : originY;

    transforms.set(entity.id, {
      x,
      y,
      w: worldW,
      h: worldH,
      rotation: (parentWorld?.rotation ?? 0) + t.rotation,
      sx: accX < 0 ? -1 : 1,
      sy: accY < 0 ? -1 : 1,
    });
    localSizes.set(entity.id, { w: box.w, h: box.h });
    accScales.set(entity.id, { x: accX, y: accY });
  }

  return { ...world, transforms };
}

/**
 * 输入系统：把本帧 InputState 翻译成 outbox 事件（key / pointerdown），供 script（1.5.0）消费。
 * - 按住键每帧都产 key 事件（everyFrame 语义；事件本身有 1 帧双缓冲延迟）
 * - 指针只在 down 时产事件（抬起由调用方把 down 置 false）
 * - 无输入时返回原对象，避免每帧无意义换壳
 */
export function inputSystem(world: World): World {
  const events: GameEvent[] = [];
  for (const key of world.input.keys) events.push({ type: 'key', payload: { key } });
  if (world.input.pointer.down) {
    events.push({
      type: 'pointerdown',
      payload: { x: world.input.pointer.x, y: world.input.pointer.y },
    });
  }
  if (events.length === 0) return world;
  return { ...world, outbox: [...world.outbox, ...events] };
}

/**
 * 动画系统：只维护 World.animators（运行态），绝不写组件或实体（定义/运行态分家）。
 * - 剪辑定义从 world.animations（doc.animations 拷入）按 id 查；定义缺失时不产状态、不猜
 * - frame = floor(t * fps)，loop 取模、非 loop 钳末帧；帧名即图集帧名（clip.frames[frame]）
 * - playing 缺省取 autoPlay ?? true；无状态时按 defaultClipId ?? clipIds[0] 起步
 */
export function animatorSystem(world: World, dt: number): World {
  const actors = world.entities.filter((e) => e.components.animator !== undefined);
  if (actors.length === 0 && world.animators.size === 0) return world;

  const clips = new Map(world.animations.map((clip) => [clip.id, clip]));
  const animators = new Map<string, AnimatorState>();

  for (const entity of actors) {
    const animator = entity.components.animator;
    if (!animator) continue;
    const prev = world.animators.get(entity.id);
    const clipId = prev?.clipId ?? animator.defaultClipId ?? animator.clipIds[0];
    const clip = clipId !== undefined ? clips.get(clipId) : undefined;
    if (!clip) continue;

    const playing = prev?.playing ?? animator.autoPlay ?? true;
    if (!playing) {
      animators.set(entity.id, prev ?? { clipId: clip.id, t: 0, frame: 0, playing: false });
      continue;
    }

    const t = (prev?.t ?? 0) + dt * (animator.speed ?? 1);
    const count = clip.frames.length;
    let frame = count > 0 ? Math.floor(t * clip.fps) : 0;
    if (count > 0) {
      if (clip.loop) frame %= count;
      else if (frame >= count) frame = count - 1;
    }
    animators.set(entity.id, { clipId: clip.id, t, frame, playing: true });
  }

  return { ...world, animators };
}
