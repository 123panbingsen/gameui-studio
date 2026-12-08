/**
 * 实体绘制路径测试（1.4.0 PR4）：直读 World.transforms，shape → sprite → text，scale/tint/flip 不丢
 */
import { describe, it, expect } from 'vitest';
import { drawWorldEntities } from '../src/render/entity-draw';
import { transformSystem } from '../src/runtime/systems';
import { createWorld } from '../src/runtime/world';
import type { Entity, Scene } from '../src/core/types';

interface Call {
  method: string;
  args: unknown[];
}

function fakeCtx(): { ctx: CanvasRenderingContext2D; calls: Call[] } {
  const calls: Call[] = [];
  const ctx = new Proxy(
    {},
    {
      get: (_target, prop) => {
        if (typeof prop === 'symbol') return undefined;
        return (...args: unknown[]) => {
          calls.push({ method: prop, args });
        };
      },
      set: (_target, prop, value) => {
        calls.push({ method: `set:${String(prop)}`, args: [value] });
        return true;
      },
    },
  ) as unknown as CanvasRenderingContext2D;
  return { ctx, calls };
}

const entity = (id: string, over: Partial<Entity> = {}): Entity => ({
  id,
  name: id,
  components: {
    transform: { x: 0, y: 0, w: 10, h: 10, rotation: 0, scaleX: 1, scaleY: 1 },
  },
  ...over,
});

const scene = (entities: Entity[], w = 100, h = 100): Scene => ({ id: 's', name: 'S', entities, w, h });

const draw = (entities: Entity[], resolveImage: (src: string) => HTMLImageElement | null = () => null) => {
  const world = transformSystem(createWorld(scene(entities)));
  const { ctx, calls } = fakeCtx();
  drawWorldEntities(ctx, world, resolveImage);
  return calls;
};

describe('实体绘制顺序与变换', () => {
  it('shape → sprite → text 固定顺序；文本在形状之后绘制', () => {
    const e = entity('a', {
      components: {
        transform: { x: 10, y: 20, w: 40, h: 20, rotation: 0, scaleX: 1, scaleY: 1 },
        shape: { shape: 'rect', fill: '#123456', radius: 4 },
        text: { content: '进入', fontSize: 14, color: '#fff' },
      },
    });
    const calls = draw([e]);
    const fillIndex = calls.findIndex((c) => c.method === 'fill');
    const textIndex = calls.findIndex((c) => c.method === 'fillText' && c.args[0] === '进入');
    expect(fillIndex).toBeGreaterThanOrEqual(0);
    expect(textIndex).toBeGreaterThan(fillIndex);
  });

  it('世界坐标已含累积 scale：尺寸不再乘 ctx.scale，嵌套子实体按父偏移', () => {
    const root = entity('root', {
      components: {
        transform: { x: 10, y: 20, w: 100, h: 50, rotation: 0, scaleX: 2, scaleY: 2 },
        shape: { shape: 'rect', fill: '#000' },
      },
    });
    const child = entity('child', {
      parentId: 'root',
      components: {
        transform: { x: 5, y: 5, w: 10, h: 10, rotation: 0, scaleX: 1, scaleY: 1 },
        shape: { shape: 'ellipse', fill: '#fff' },
      },
    });
    const calls = draw([root, child]);
    const translates = calls.filter((c) => c.method === 'translate').map((c) => c.args);
    // 父世界矩形 (10,20,200,100)，中心 (110,70)；子世界 (20,30,20,20)，中心 (30,40)
    expect(translates).toContainEqual([110, 70]);
    expect(translates).toContainEqual([30, 40]);
    // 累积 scale 已乘进 w/h，渲染不得再缩放（只会出现 ±1 的镜像调用）
    const scales = calls.filter((c) => c.method === 'scale').map((c) => c.args);
    expect(scales.every(([sx, sy]) => Math.abs(sx as number) === 1 && Math.abs(sy as number) === 1)).toBe(true);
  });

  it('镜像：世界 w 恒正，sx=-1 只翻绘制不改尺寸', () => {
    const mirror = entity('mirror', {
      components: {
        transform: { x: 10, y: 0, w: 40, h: 20, rotation: 0, scaleX: -1, scaleY: 1 },
        shape: { shape: 'rect', fill: '#000' },
      },
    });
    const calls = draw([mirror]);
    const translates = calls.filter((c) => c.method === 'translate').map((c) => c.args);
    expect(translates).toContainEqual([30, 10]); // 世界 w=40 恒正，中心 = 10 + 20
    expect(calls.some((c) => c.method === 'scale' && c.args[0] === -1 && c.args[1] === 1)).toBe(true);
  });

  it('opacity 沿树乘法继承', () => {
    const root = entity('root', {
      opacity: 0.5,
      components: {
        transform: { x: 0, y: 0, w: 10, h: 10, rotation: 0, scaleX: 1, scaleY: 1 },
        shape: { shape: 'rect', fill: '#000' },
      },
    });
    const child = entity('child', {
      parentId: 'root',
      opacity: 0.5,
      components: {
        transform: { x: 0, y: 0, w: 5, h: 5, rotation: 0, scaleX: 1, scaleY: 1 },
        shape: { shape: 'rect', fill: '#111' },
      },
    });
    const calls = draw([root, child]);
    const alphas = calls.filter((c) => c.method === 'set:globalAlpha').map((c) => c.args[0]);
    expect(alphas).toContain(0.5);
    expect(alphas).toContain(0.25);
  });
});

describe('精灵路径：scale/tint/flip 直读组件（不经投影）', () => {
  const image = { naturalWidth: 16, naturalHeight: 16 } as HTMLImageElement;

  it('flip 通过 ctx.scale(-1,1) 应用，图片按九宫格/适配绘制', () => {
    const e = entity('s', {
      components: {
        transform: { x: 0, y: 0, w: 32, h: 32, rotation: 0, scaleX: 1, scaleY: 1 },
        sprite: { src: 'btn.png', fit: 'fill', flipX: true, nineSlice: { left: 4, top: 4, right: 4, bottom: 4 } },
      },
    });
    const calls = draw([e], () => image);
    expect(calls.some((c) => c.method === 'scale' && c.args[0] === -1 && c.args[1] === 1)).toBe(true);
    // 九宫格 9 块
    expect(calls.filter((c) => c.method === 'drawImage').length).toBe(9);
  });

  it('tint 以 multiply 叠乘绘制', () => {
    const e = entity('s', {
      components: {
        transform: { x: 0, y: 0, w: 16, h: 16, rotation: 0, scaleX: 1, scaleY: 1 },
        sprite: { src: 'btn.png', fit: 'fill', tint: '#ff0000' },
      },
    });
    const calls = draw([e], () => image);
    expect(calls.some((c) => c.method === 'set:globalCompositeOperation' && c.args[0] === 'multiply')).toBe(true);
    expect(calls.some((c) => c.method === 'set:fillStyle' && c.args[0] === '#ff0000')).toBe(true);
  });

  it('图片未就绪时画占位，不中断这一帧', () => {
    const e = entity('s', {
      components: {
        transform: { x: 0, y: 0, w: 16, h: 16, rotation: 0, scaleX: 1, scaleY: 1 },
        sprite: { src: 'missing.png', fit: 'fill' },
      },
    });
    const calls = draw([e]);
    expect(calls.some((c) => c.method === 'fillText' && c.args[0] === '🖼')).toBe(true);
  });
});
