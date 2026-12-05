/**
 * 实体页预览运行时测试（1.4.0 PR6）：分辨率切换 + 锚点在实体页仍生效
 */
import { describe, it, expect } from 'vitest';
import { createEntityPreviewWorld } from '../src/scene/preview-runtime';
import { transformSystem } from '../src/runtime/systems';
import type { EntityPage, NativeEntity, TransformComponent } from '../src/core/types';

type TPatch = Partial<TransformComponent>;

const native = (id: string, transform: TPatch = {}, over: Partial<NativeEntity> = {}): NativeEntity => ({
  id,
  name: id,
  components: {
    transform: { x: 0, y: 0, w: 10, h: 10, rotation: 0, scaleX: 1, scaleY: 1, ...transform },
  },
  ...over,
});

const page = (entities: NativeEntity[]): EntityPage => ({
  id: 'p',
  name: 'P',
  w: 200,
  h: 100,
  bg: '#000',
  model: 'entities',
  entities,
});

describe('createEntityPreviewWorld：设计稿 / 运行时尺寸分家', () => {
  it('分辨率切换后根 stretch 与嵌套子 stretch 都按新运行时尺寸布局', () => {
    const p = page([
      native('root', {
        x: 0, y: 0, w: 200, h: 100,
        anchor: { preset: 'stretch-all', margin: { left: 0, top: 0, right: 0, bottom: 0 } },
      }),
      native(
        'child',
        { x: 0, y: 0, w: 20, h: 20, anchor: { preset: 'stretch-all', margin: { left: 10, top: 10, right: 10, bottom: 10 } } },
        { parentId: 'root' },
      ),
    ]);

    const design = transformSystem(createEntityPreviewWorld(p, { w: 200, h: 100 }));
    expect(design.transforms.get('root')).toMatchObject({ x: 0, y: 0, w: 200, h: 100 });
    expect(design.transforms.get('child')).toMatchObject({ x: 10, y: 10, w: 180, h: 80 });

    // 切到 9:16 之类的更高分辨率：根与子都随运行时尺寸重排，锚点仍然生效
    const tall = transformSystem(createEntityPreviewWorld(p, { w: 300, h: 600 }));
    expect(tall.transforms.get('root')).toMatchObject({ x: 0, y: 0, w: 300, h: 600 });
    expect(tall.transforms.get('child')).toMatchObject({ x: 10, y: 10, w: 280, h: 580 });
  });

  it('运行时世界与编辑态实体隔离；动画定义从 doc.animations 拷入', () => {
    const p = page([native('a', { x: 10, y: 10 })]);
    const world = createEntityPreviewWorld(p, { w: 200, h: 100 }, [
      { id: 'walk', name: 'walk', frames: ['f0'], fps: 8, loop: true },
    ]);
    expect(world.animations).toHaveLength(1);
    expect(world.entities).not.toBe(p.entities);
    expect(world.viewport).toEqual({ designW: 200, designH: 100, w: 200, h: 100 });
  });
});
