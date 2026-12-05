/**
 * 实体页试玩运行时构建（1.4.0 PR6）：
 * - 设计稿尺寸 = Page.w/h（根锚点 design 基准）
 * - 运行时尺寸 = 预览分辨率（stretch 基准，切换比例时只改这里）
 * - 动画定义从 doc.animations 拷入；系统流水线由调用方 advanceFixedStep 驱动
 */
import { createWorld } from '../runtime/world';
import type { World } from '../runtime/world';
import type { AnimationClip, EntityPage } from '../core/types';

export function createEntityPreviewWorld(
  page: EntityPage,
  runtime: { w: number; h: number },
  animations: readonly AnimationClip[] = [],
): World {
  const world = createWorld(
    { id: page.id, name: page.name, entities: page.entities, w: page.w, h: page.h },
    animations,
  );
  return {
    ...world,
    viewport: { designW: page.w, designH: page.h, w: runtime.w, h: runtime.h },
  };
}
