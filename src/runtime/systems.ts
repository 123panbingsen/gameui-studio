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
import type { AnimatorState, GameEvent, System, World, WorldTransform } from './world';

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

/* ── 碰撞（固定步长内运行；只写 outbox，不写 transform）── */

interface ColliderShape {
  kind: 'box' | 'circle';
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
  r: number;
}

/**
 * 世界坐标下的碰撞形状（box 用 x/y/w/h，circle 用 cx/cy/r）。
 * 契约：
 * - 缩放幅度 = |世界尺寸 / 局部尺寸|（WorldTransform 只暴露镜像符号，不暴露放大器）
 * - 镜像（sx/sy === -1）时 offset 随矩形翻到另一侧：世界 x = wt.x + wt.w - (offset + 宽) * 幅度
 * - circle 的非均匀缩放按**内切圆**（min(幅度)）处理：判定偏小、可能漏判，方向明确；
 *   rotation 不参与判定（AABB 取舍），需要 OBB 时 1.5.0 另开
 */
function colliderShape(entity: Entity, wt: WorldTransform): ColliderShape | null {
  const col = entity.components.collider;
  if (!col) return null;
  const t = entity.components.transform;
  const magX = t.w !== 0 ? Math.abs(wt.w / t.w) : 1;
  const magY = t.h !== 0 ? Math.abs(wt.h / t.h) : 1;

  if (col.shape === 'circle') {
    const rLocal = col.radius ?? Math.min(t.w, t.h) / 2;
    const r = rLocal * Math.min(magX, magY);
    const offsetX = wt.sx === -1 ? -col.offsetX : col.offsetX;
    const cx = wt.x + wt.w / 2 + offsetX * magX;
    const cy = wt.y + wt.h / 2 + col.offsetY * magY;
    return { kind: 'circle', x: cx - r, y: cy - r, w: r * 2, h: r * 2, cx, cy, r };
  }

  const lw = col.w ?? t.w;
  const lh = col.h ?? t.h;
  const w = lw * magX;
  const h = lh * magY;
  const x = wt.sx === -1 ? wt.x + wt.w - (col.offsetX + lw) * magX : wt.x + col.offsetX * magX;
  const y = wt.sy === -1 ? wt.y + wt.h - (col.offsetY + lh) * magY : wt.y + col.offsetY * magY;
  return { kind: 'box', x, y, w, h, cx: x + w / 2, cy: y + h / 2, r: Math.min(w, h) / 2 };
}

/** 相交判定全程用平方距离：绝不 sqrt/hypot——跨引擎/跨版本浮点不保证逐位一致，回放会漂移 */
function intersects(a: ColliderShape, b: ColliderShape): boolean {
  if (a.kind === 'circle' && b.kind === 'circle') {
    const dx = a.cx - b.cx;
    const dy = a.cy - b.cy;
    const rr = a.r + b.r;
    return dx * dx + dy * dy <= rr * rr;
  }
  if (a.kind === 'circle' || b.kind === 'circle') {
    const circle = a.kind === 'circle' ? a : b;
    const box = a.kind === 'circle' ? b : a;
    const nx = Math.max(box.x, Math.min(circle.cx, box.x + box.w));
    const ny = Math.max(box.y, Math.min(circle.cy, box.y + box.h));
    const dx = circle.cx - nx;
    const dy = circle.cy - ny;
    return dx * dx + dy * dy <= circle.r * circle.r;
  }
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/**
 * 碰撞保真清单（TODO 风格，供 1.5.0 转换/诊断消费，不让限制只活在注释里）：
 * - rotation：非零旋转不参与判定（AABB 取舍）
 * - nonUniformCircle：非均匀缩放下圆按内切圆近似（判定偏小）
 */
export function collisionNotes(entity: Entity): string[] {
  const notes: string[] = [];
  const col = entity.components.collider;
  if (!col) return notes;
  const t = entity.components.transform;
  if (t.rotation % 360 !== 0) notes.push('rotation');
  if (col.shape === 'circle' && t.scaleX !== t.scaleY) notes.push('nonUniformCircle');
  return notes;
}

/**
 * 碰撞系统：数组序配对（i < j，不依赖 Map/Set 迭代序或空间索引桶序），
 * 读 World.transforms 做相交判定，只向 outbox 写 collision 事件，不写 transform
 * （所以它必须排在 transform 之后，且后面不需要再跑一次 transform）。
 * 每个相交对**对称发两条**（a→b、b→a）：1.5.0 script-vm 按 entityId 派发时两侧都能收到。
 * trigger = a.isTrigger || b.isTrigger（任一为触发器则整对不产生物理响应）。
 * O(n²) 配对：1.5.0 上均匀网格时必须按数组下标排序后再配对，否则桶序依赖坐标，确定性会丢。
 * 实测（Node v26.12.1，网格摆放无重叠，安静机器）：N=100/500/1000/2000 → 0.2–0.4 / 0.8–1.4 / 2.7–2.9 / 10.4–11.3 ms；
 * 16ms 帧预算对应 N≈2500–3000（带负载的机器会明显更差，测量请先排空后台任务）。
 */
export function collisionSystem(world: World): World {
  const colliders: Array<{ entity: Entity; shape: ColliderShape }> = [];
  for (const entity of world.entities) {
    if (entity.visible === false) continue;
    const wt = world.transforms.get(entity.id);
    if (!wt) continue;
    const shape = colliderShape(entity, wt);
    if (shape) colliders.push({ entity, shape });
  }
  if (colliders.length < 2) return world;

  const events: GameEvent[] = [];
  for (let i = 0; i < colliders.length; i += 1) {
    const a = colliders[i]!;
    for (let j = i + 1; j < colliders.length; j += 1) {
      const b = colliders[j]!;
      if (!intersects(a.shape, b.shape)) continue;
      const trigger = Boolean(a.entity.components.collider?.isTrigger || b.entity.components.collider?.isTrigger);
      events.push({ type: 'collision', entityId: a.entity.id, payload: { otherId: b.entity.id, trigger } });
      events.push({ type: 'collision', entityId: b.entity.id, payload: { otherId: a.entity.id, trigger } });
    }
  }
  if (events.length === 0) return world;
  return { ...world, outbox: [...world.outbox, ...events] };
}

/**
 * 默认系统流水线：input → script（1.5.0 留空）→ animator → transform → collision。
 * 顺序即语义：transform 是空间查询前置，collision 看本帧全部位移落定后的结果；
 * 双缓冲只影响同帧状态可见性，不影响触发器语义。
 */
export function defaultSystems(): readonly System[] {
  return [inputSystem, animatorSystem, transformSystem, collisionSystem];
}
