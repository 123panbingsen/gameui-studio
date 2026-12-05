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
 */
import { anchoredBox } from '../core/geometry';
import { entitiesInTreeOrder } from '../core/scene-graph';
import type { Entity } from '../core/types';
import type { World, WorldTransform } from './world';

/**
 * 世界变换系统：每帧重建 World.transforms（派生数据，不写组件、不进存档）。
 * 自顶向下累积：
 * - 根实体：锚点基准 = 页面设计视口（design）→ 运行时视口（w/h），与旧预览一致
 * - 子实体：锚点基准 = 父实体**锚点解析后的局部矩形**（uGUI/Godot 的 anchor 相对父 RectTransform），
 *   不再按页面矩形算——否则预览与导出器（锚点本就相对父）分叉
 * - 位置按父累积 scale 缩放；尺寸 = 局部尺寸 × 累积 scale；rotation / scale 累积
 * - 遍历序 = rootsOf → childrenOf DFS（父先于子）；孤儿按根处理
 */
export function transformSystem(world: World): World {
  const byId = new Map<string, Entity>(world.entities.map((e) => [e.id, e]));
  const transforms = new Map<string, WorldTransform>();
  /** 父实体锚点解析后的局部尺寸（未乘 scale），作子实体锚点的 design/runtime 基准 */
  const localSizes = new Map<string, { w: number; h: number }>();

  const pageDesign = { w: world.viewport.designW, h: world.viewport.designH };
  const pageRuntime = { w: world.viewport.w, h: world.viewport.h };

  for (const entity of entitiesInTreeOrder(world.entities)) {
    const t = entity.components.transform;
    const parent = entity.parentId ? byId.get(entity.parentId) : undefined;
    const parentWorld = parent ? transforms.get(parent.id) : undefined;
    const parentLocal = parent ? localSizes.get(parent.id) : undefined;

    // 锚点基准：根 = 页面视口；子 = 父锚点解析后的局部矩形
    const design = parent ? (parentLocal ?? { w: parent.components.transform.w, h: parent.components.transform.h }) : pageDesign;
    const runtime = parent ? design : pageRuntime;

    const box =
      t.anchor && t.anchor.preset !== 'top-left'
        ? anchoredBox({ x: t.x, y: t.y, w: t.w, h: t.h, anchor: t.anchor }, design, runtime)
        : { x: t.x, y: t.y, w: t.w, h: t.h };

    const parentScaleX = parentWorld?.scaleX ?? 1;
    const parentScaleY = parentWorld?.scaleY ?? 1;
    const originX = parentWorld?.x ?? 0;
    const originY = parentWorld?.y ?? 0;
    const scaleX = parentScaleX * t.scaleX;
    const scaleY = parentScaleY * t.scaleY;

    transforms.set(entity.id, {
      x: originX + box.x * parentScaleX,
      y: originY + box.y * parentScaleY,
      w: box.w * scaleX,
      h: box.h * scaleY,
      rotation: (parentWorld?.rotation ?? 0) + t.rotation,
      scaleX,
      scaleY,
    });
    localSizes.set(entity.id, { w: box.w, h: box.h });
  }

  return { ...world, transforms };
}
