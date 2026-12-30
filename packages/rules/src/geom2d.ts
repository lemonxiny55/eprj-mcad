import { degToRad, type Point2D } from '@eprj-mcad/parser';

export interface Obb2D {
  cx: number;
  cy: number;
  width: number;
  depth: number;
  angleDeg: number;
}

export interface CircleObbCollision {
  collides: boolean;
  /** Shortest distance from circle center to OBB boundary (0 when center is inside OBB). */
  distanceToObbMm: number;
  /** Positive penetration depth into circle radius. */
  overlapMm: number;
  /** Minimum displacement vector to move the OBB AWAY from the circle to clear radius + extraClearanceMm. */
  escapeVectorMm: Point2D;
  /** Distance scalar of escapeVectorMm. */
  minMoveMm: number;
}

/**
 * Exact 2D Circle vs Oriented Bounding Box (OBB) distance and minimum translation vector (MTV).
 */
export function testCircleVsObb(
  circleCenter: Point2D,
  radiusMm: number,
  obb: Obb2D,
  extraClearanceMm = 0.1,
): CircleObbCollision {
  const rad = degToRad(obb.angleDeg);
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  // Vector from OBB center to circle center in world coordinates
  const dx = circleCenter.x - obb.cx;
  const dy = circleCenter.y - obb.cy;

  // Transform circle center into OBB local frame (rotate by -angleDeg)
  const lx = dx * cos + dy * sin;
  const ly = -dx * sin + dy * cos;

  const halfW = obb.width * 0.5;
  const halfD = obb.depth * 0.5;

  // Closest point on local AABB to (lx, ly)
  const qx = Math.max(-halfW, Math.min(halfW, lx));
  const qy = Math.max(-halfD, Math.min(halfD, ly));

  const diffX = lx - qx;
  const diffY = ly - qy;
  const dist = Math.hypot(diffX, diffY);

  if (dist >= radiusMm - 1e-6) {
    return {
      collides: false,
      distanceToObbMm: Number(dist.toFixed(4)),
      overlapMm: 0,
      escapeVectorMm: { x: 0, y: 0 },
      minMoveMm: 0,
    };
  }

  let localPushX = 0;
  let localPushY = 0;

  if (dist > 1e-6) {
    // Move OBB opposite to (circle - closestPointOnObb)
    const needed = radiusMm - dist + extraClearanceMm;
    localPushX = -(diffX / dist) * needed;
    localPushY = -(diffY / dist) * needed;
  } else {
    // Circle center lies inside the OBB: push out along nearest OBB axis
    const penLeft = halfW + lx;
    const penRight = halfW - lx;
    const penBottom = halfD + ly;
    const penTop = halfD - ly;
    const minPen = Math.min(penLeft, penRight, penBottom, penTop);
    const needed = minPen + radiusMm + extraClearanceMm;

    if (minPen === penLeft) {
      localPushX = needed;
    } else if (minPen === penRight) {
      localPushX = -needed;
    } else if (minPen === penBottom) {
      localPushY = needed;
    } else {
      localPushY = -needed;
    }
  }

  // Rotate local push vector back to world frame (+angleDeg)
  const worldPushX = localPushX * cos - localPushY * sin;
  const worldPushY = localPushX * sin + localPushY * cos;
  const minMoveMm = Math.hypot(worldPushX, worldPushY);

  return {
    collides: true,
    distanceToObbMm: Number(dist.toFixed(4)),
    overlapMm: Number((radiusMm - dist).toFixed(3)),
    escapeVectorMm: {
      x: Number(worldPushX.toFixed(3)),
      y: Number(worldPushY.toFixed(3)),
    },
    minMoveMm: Number(minMoveMm.toFixed(3)),
  };
}

export function getObbCorners(obb: Obb2D): Point2D[] {
  const rad = degToRad(obb.angleDeg);
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const hw = obb.width * 0.5;
  const hd = obb.depth * 0.5;
  const local: Point2D[] = [
    { x: -hw, y: -hd },
    { x: hw, y: -hd },
    { x: hw, y: hd },
    { x: -hw, y: hd },
  ];
  return local.map((p) => ({
    x: obb.cx + p.x * cos - p.y * sin,
    y: obb.cy + p.x * sin + p.y * cos,
  }));
}

export function distancePointToSegment(pt: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-12) return Math.hypot(pt.x - a.x, pt.y - a.y);
  const t = Math.max(0, Math.min(1, ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / lenSq));
  return Math.hypot(pt.x - (a.x + t * dx), pt.y - (a.y + t * dy));
}

/**
 * Ray-casting point-in-polygon with boundary tolerance (mm).
 */
export function isPointInsideOrOnPolygon(pt: Point2D, polygon: Point2D[], boundaryTolMm = 0.15): boolean {
  const n = polygon.length;
  if (n < 3) return false;

  for (let i = 0; i < n; i++) {
    if (distancePointToSegment(pt, polygon[i], polygon[(i + 1) % n]) <= boundaryTolMm) {
      return true;
    }
  }

  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;

    const intersects =
      yi > pt.y !== yj > pt.y &&
      pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-15) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}
