/**
 * 实体绘制路径（1.4.0）— 直读 World.transforms，不经过元素投影。
 * 绘制顺序固定 shape → sprite → text；scale / tint / flip / 九宫格都在这里消费，
 * 不再依赖元素模型的字段（投影会吃掉 scale/tint/flip）。
 *
 * 坐标约定：调用方已把实体 transform 应用于 ctx（平移/旋转/缩放），本模块在
 * 「实体中心为原点」的局部坐标里绘制。
 */
import type { Box } from '../core/geometry';
import { entitiesInTreeOrder } from '../core/scene-graph';
import type { Entity, NineSlice, ShapeComponent, SpriteComponent, TextComponent } from '../core/types';
import type { World, WorldTransform } from '../runtime/world';

/** 图片来源：浏览器给 Image 缓存，测试可注入 null */
export type ImageResolver = (src: string) => HTMLImageElement | null;

const DEFAULT_TEXT_COLOR = '#e8ece8';

/** 按树序绘制世界的全部实体（父先于子；opacity 沿树乘法继承） */
export function drawWorldEntities(
  ctx: CanvasRenderingContext2D,
  world: World,
  resolveImage: ImageResolver,
): void {
  const opacityOf = new Map<string, number>();

  for (const entity of entitiesInTreeOrder(world.entities)) {
    if (entity.visible === false) continue;
    const wt = world.transforms.get(entity.id);
    if (!wt) continue;
    const parentOpacity = entity.parentId ? (opacityOf.get(entity.parentId) ?? 1) : 1;
    const opacity = parentOpacity * (entity.opacity ?? 1);
    opacityOf.set(entity.id, opacity);
    drawEntity(ctx, entity, wt, opacity, resolveImage);
  }
}

/** 单个实体：应用世界变换后按 shape → sprite → text 绘制 */
export function drawEntity(
  ctx: CanvasRenderingContext2D,
  entity: Entity,
  wt: WorldTransform,
  opacity: number,
  resolveImage: ImageResolver,
): void {
  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.translate(wt.x + wt.w / 2, wt.y + wt.h / 2);
  if (wt.rotation) ctx.rotate((wt.rotation * Math.PI) / 180);
  const scaleX = wt.scaleX || 1;
  const scaleY = wt.scaleY || 1;
  ctx.scale(scaleX, scaleY);

  // 局部尺寸 = 世界尺寸 / 累积 scale；以实体中心为原点
  const w = Math.abs(wt.w / scaleX);
  const h = Math.abs(wt.h / scaleY);
  const box: Box = { x: -w / 2, y: -h / 2, w, h };

  const { shape, sprite, text } = entity.components;
  if (shape) drawShape(ctx, shape, box);
  if (sprite) drawSprite(ctx, sprite, box, resolveImage);
  if (text) drawText(ctx, text, box);

  ctx.restore();
}

function drawShape(ctx: CanvasRenderingContext2D, shape: ShapeComponent, box: Box): void {
  if (shape.shape === 'ellipse') {
    ctx.beginPath();
    ctx.ellipse(box.x + box.w / 2, box.y + box.h / 2, box.w / 2, box.h / 2, 0, 0, Math.PI * 2);
    ctx.fillStyle = shape.fill;
    ctx.fill();
    if (shape.stroke) {
      ctx.strokeStyle = shape.stroke;
      ctx.lineWidth = shape.strokeWidth ?? 1;
      ctx.stroke();
    }
    return;
  }
  roundRect(ctx, box, shape.radius ?? 0);
  ctx.fillStyle = shape.fill;
  ctx.fill();
  if (shape.stroke) {
    ctx.strokeStyle = shape.stroke;
    ctx.lineWidth = shape.strokeWidth ?? 1;
    ctx.stroke();
  }
}

function drawSprite(
  ctx: CanvasRenderingContext2D,
  sprite: SpriteComponent,
  box: Box,
  resolveImage: ImageResolver,
): void {
  const img = sprite.src ? resolveImage(sprite.src) : null;
  if (!img) {
    drawSpritePlaceholder(ctx, box);
    return;
  }

  ctx.save();
  if (sprite.flipX || sprite.flipY) {
    ctx.scale(sprite.flipX ? -1 : 1, sprite.flipY ? -1 : 1);
  }
  const ns = sprite.nineSlice;
  if (ns && [ns.left, ns.top, ns.right, ns.bottom].every((v) => Number.isFinite(v) && v >= 0)) {
    drawNineSliceBox(ctx, img, box, ns);
  } else {
    drawImageFitBox(ctx, img, box, sprite.fit ?? 'fill');
  }
  ctx.restore();

  if (sprite.tint) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(box.x, box.y, box.w, box.h);
    ctx.clip();
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = sprite.tint;
    ctx.fillRect(box.x, box.y, box.w, box.h);
    ctx.restore();
  }
}

function drawText(ctx: CanvasRenderingContext2D, text: TextComponent, box: Box): void {
  ctx.fillStyle = text.color ?? DEFAULT_TEXT_COLOR;
  ctx.font = `${text.bold ? 'bold ' : ''}${text.fontSize}px system-ui, sans-serif`;
  ctx.textAlign = text.align === 'left' ? 'left' : text.align === 'right' ? 'right' : 'center';
  ctx.textBaseline = 'middle';
  const lines = text.content.split('\n');
  const lh = text.fontSize * 1.4;
  const startY = box.y + box.h / 2 - ((lines.length - 1) * lh) / 2;
  const cx = text.align === 'left' ? box.x : text.align === 'right' ? box.x + box.w : box.x + box.w / 2;
  lines.forEach((line, i) => ctx.fillText(line, cx, startY + i * lh));
}

/** 适配模式绘制（与元素路径的 drawImageFit 同算法，盒子化以便实体复用） */
function drawImageFitBox(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  box: Box,
  fit: 'fill' | 'cover' | 'contain',
): void {
  const iw = img.naturalWidth || 1;
  const ih = img.naturalHeight || 1;
  if (fit === 'fill') {
    ctx.drawImage(img, box.x, box.y, box.w, box.h);
    return;
  }
  if (fit === 'cover') {
    const s = Math.max(box.w / iw, box.h / ih);
    const sw = box.w / s;
    const sh = box.h / s;
    ctx.drawImage(img, (iw - sw) / 2, (ih - sh) / 2, sw, sh, box.x, box.y, box.w, box.h);
    return;
  }
  const s = Math.min(box.w / iw, box.h / ih);
  const dw = iw * s;
  const dh = ih * s;
  ctx.drawImage(img, box.x + (box.w - dw) / 2, box.y + (box.h - dh) / 2, dw, dh);
}

/** 九宫格绘制（与元素路径同算法，盒子化） */
function drawNineSliceBox(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  box: Box,
  ns: NineSlice,
): void {
  const iw = img.naturalWidth || 1;
  const ih = img.naturalHeight || 1;
  const sl = Math.max(0, Math.min(ns.left, iw));
  const st = Math.max(0, Math.min(ns.top, ih));
  const sr = Math.max(0, Math.min(ns.right, iw));
  const sb = Math.max(0, Math.min(ns.bottom, ih));
  const sw0 = iw - sl - sr;
  const sh0 = ih - st - sb;
  if (sw0 <= 0 || sh0 <= 0) {
    drawImageFitBox(ctx, img, box, 'fill');
    return;
  }
  const dl = Math.max(0, Math.min(ns.left, box.w / 2));
  const dt = Math.max(0, Math.min(ns.top, box.h / 2));
  const dr = Math.max(0, Math.min(ns.right, box.w / 2));
  const db = Math.max(0, Math.min(ns.bottom, box.h / 2));
  const cw = box.w - dl - dr;
  const ch = box.h - dt - db;
  if (cw <= 0 || ch <= 0) {
    drawImageFitBox(ctx, img, box, 'fill');
    return;
  }
  const patch = (sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number): void => {
    if (sw <= 0 || sh <= 0 || dw <= 0 || dh <= 0) return;
    ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
  };
  const x = box.x;
  const y = box.y;
  patch(0, 0, sl, st, x, y, dl, dt);
  patch(iw - sr, 0, sr, st, x + box.w - dr, y, dr, dt);
  patch(0, ih - sb, sl, sb, x, y + box.h - db, dl, db);
  patch(iw - sr, ih - sb, sr, sb, x + box.w - dr, y + box.h - db, dr, db);
  patch(sl, 0, sw0, st, x + dl, y, cw, dt);
  patch(sl, ih - sb, sw0, sb, x + dl, y + box.h - db, cw, db);
  patch(0, st, sl, sh0, x, y + dt, dl, ch);
  patch(iw - sr, st, sr, sh0, x + box.w - dr, y + dt, dr, ch);
  patch(sl, st, sw0, sh0, x + dl, y + dt, cw, ch);
}

function drawSpritePlaceholder(ctx: CanvasRenderingContext2D, box: Box): void {
  ctx.fillStyle = '#1a1f1b';
  roundRect(ctx, box, 8);
  ctx.fill();
  ctx.fillStyle = '#5f6a60';
  ctx.font = '20px system-ui';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('🖼', box.x + box.w / 2, box.y + box.h / 2);
}

function roundRect(ctx: CanvasRenderingContext2D, box: Box, radius: number): void {
  const rr = Math.max(0, Math.min(radius, box.w / 2, box.h / 2));
  ctx.beginPath();
  if (rr === 0) {
    ctx.rect(box.x, box.y, box.w, box.h);
  } else {
    ctx.moveTo(box.x + rr, box.y);
    ctx.arcTo(box.x + box.w, box.y, box.x + box.w, box.y + box.h, rr);
    ctx.arcTo(box.x + box.w, box.y + box.h, box.x, box.y + box.h, rr);
    ctx.arcTo(box.x, box.y + box.h, box.x, box.y, rr);
    ctx.arcTo(box.x, box.y, box.x + box.w, box.y, rr);
  }
  ctx.closePath();
}
