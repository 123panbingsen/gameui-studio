/**
 * 吸附引擎 — 网格吸附 + 兄弟元素边缘/中心智能参考线
 * 纯函数：输入待移动框与候选吸附目标，输出修正后的位置与参考线。
 */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Guide {
  axis: 'x' | 'y';
  /** 参考线在页面坐标系的位置 */
  at: number;
  /** 命中的目标元素 id（null = 画布边缘/中心） */
  targetId: string | null;
}

export interface SnapResult {
  x: number;
  y: number;
  guides: Guide[];
  snappedX: boolean;
  snappedY: boolean;
}

export interface SnapOptions {
  /** 吸附阈值（页面像素，通常 = 8 / zoom） */
  threshold: number;
  /** 网格尺寸，0/undefined 关闭 */
  grid?: number;
  /** 智能参考线开关 */
  guides: boolean;
  /** 画布尺寸（用于边缘/中心参考） */
  page: { w: number; h: number };
}

const EMPTY: SnapResult = { x: 0, y: 0, guides: [], snappedX: false, snappedY: false };

/** 从框里取三条纵向候选（左/中/右）与三条横向候选（上/中/下） */
function edgesX(b: Box): number[] {
  return [b.x, b.x + b.w / 2, b.x + b.w];
}
function edgesY(b: Box): number[] {
  return [b.y, b.y + b.h / 2, b.y + b.h];
}

/**
 * 计算吸附。
 * @param moving 待移动框（已是拖拽后的候选位置）
 * @param others 其它元素（吸附目标）
 */
export function computeSnap(moving: Box, others: readonly (Box & { id: string })[], opts: SnapOptions): SnapResult {
  const { threshold, grid, guides, page } = opts;
  let bestDx: number | null = null;
  let bestGuideX: Guide | null = null;
  let bestDy: number | null = null;
  let bestGuideY: Guide | null = null;

  const mx = edgesX(moving);
  const my = edgesY(moving);

  const consider = (delta: number, guide: Guide): void => {
    if (Math.abs(delta) > threshold) return;
    if (guide.axis === 'x') {
      if (bestDx === null || Math.abs(delta) < Math.abs(bestDx)) {
        bestDx = delta;
        bestGuideX = guide;
      }
    } else if (bestDy === null || Math.abs(delta) < Math.abs(bestDy)) {
      bestDy = delta;
      bestGuideY = guide;
    }
  };

  if (guides) {
    // 页面边缘与中心
    for (const px of [0, page.w / 2, page.w]) {
      for (const m of mx) consider(px - m, { axis: 'x', at: px, targetId: null });
    }
    for (const py of [0, page.h / 2, page.h]) {
      for (const m of my) consider(py - m, { axis: 'y', at: py, targetId: null });
    }
    // 兄弟元素
    for (const o of others) {
      for (const ox of edgesX(o)) {
        for (const m of mx) consider(ox - m, { axis: 'x', at: ox, targetId: o.id });
      }
      for (const oy of edgesY(o)) {
        for (const m of my) consider(oy - m, { axis: 'y', at: oy, targetId: o.id });
      }
    }
  }

  let x = moving.x;
  let y = moving.y;
  const outGuides: Guide[] = [];

  if (bestDx !== null && bestGuideX !== null) {
    x += bestDx;
    outGuides.push(bestGuideX);
  } else if (grid && grid > 1) {
    x = Math.round(x / grid) * grid;
  }

  if (bestDy !== null && bestGuideY !== null) {
    y += bestDy;
    outGuides.push(bestGuideY);
  } else if (grid && grid > 1) {
    y = Math.round(y / grid) * grid;
  }

  if (outGuides.length === 0) return { ...EMPTY, x, y };
  return { x, y, guides: outGuides, snappedX: bestDx !== null, snappedY: bestDy !== null };
}
