import { ensureCCW, type Point2D } from '@eprj-mcad/parser';

/**
 * Removes nearly collinear redundant vertices from a CCW polygon so miter offsets stay crisp.
 */
export function simplifyCollinearCCW(poly: Point2D[], epsArea = 1e-4): Point2D[] {
  const ccw = ensureCCW(poly);
  if (ccw.length <= 3) return ccw;
  const out: Point2D[] = [];
  const n = ccw.length;
  for (let i = 0; i < n; i++) {
    const prev = ccw[(i - 1 + n) % n];
    const curr = ccw[i];
    const next = ccw[(i + 1) % n];
    const e1x = curr.x - prev.x;
    const e1y = curr.y - prev.y;
    const e2x = next.x - curr.x;
    const e2y = next.y - curr.y;
    const len1 = Math.hypot(e1x, e1y);
    const len2 = Math.hypot(e2x, e2y);
    if (len1 < 1e-5 || len2 < 1e-5) continue;
    const cross = Math.abs((e1x * e2y - e1y * e2x) / (len1 * len2));
    if (cross > epsArea) {
      out.push(curr);
    }
  }
  return out.length >= 3 ? out : ccw;
}

/**
 * Exact outward miter offset of a simple CCW polygon (handles both convex and concave/L-shape corners)
 * while strictly preserving 1-to-1 edge correspondence with the input polygon.
 */
export function offsetPolygonCCW(polyCCW: Point2D[], offsetMm: number): Point2D[] {
  const n = polyCCW.length;
  if (n < 3) return polyCCW;

  const normals: Point2D[] = [];
  for (let i = 0; i < n; i++) {
    const a = polyCCW[i];
    const b = polyCCW[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-9) {
      normals.push({ x: 0, y: -1 });
    } else {
      // Outward normal for CCW polygon is right-hand normal (dy/len, -dx/len)
      normals.push({ x: dy / len, y: -dx / len });
    }
  }

  const result: Point2D[] = [];
  for (let i = 0; i < n; i++) {
    const nPrev = normals[(i - 1 + n) % n];
    const nCurr = normals[i];
    const dot = nPrev.x * nCurr.x + nPrev.y * nCurr.y;
    const denom = 1 + dot;

    let mx: number;
    let my: number;
    if (denom > 0.15) {
      mx = (nPrev.x + nCurr.x) / denom;
      my = (nPrev.y + nCurr.y) / denom;
      // Clamp extreme acute miter spikes gracefully
      const miterLen = Math.hypot(mx, my);
      if (miterLen > 3.0) {
        const scale = 3.0 / miterLen;
        mx *= scale;
        my *= scale;
      }
    } else {
      mx = nCurr.x;
      my = nCurr.y;
    }

    result.push({
      x: Number((polyCCW[i].x + mx * offsetMm).toFixed(6)),
      y: Number((polyCCW[i].y + my * offsetMm).toFixed(6)),
    });
  }

  return result;
}

export function distancePointToPolygonEdges(pt: Point2D, poly: Point2D[]): number {
  let minDist = Infinity;
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq < 1e-12 ? 0 : Math.max(0, Math.min(1, ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / lenSq));
    const d = Math.hypot(pt.x - (a.x + t * dx), pt.y - (a.y + t * dy));
    if (d < minDist) minDist = d;
  }
  return minDist;
}

export function isPointStrictlyInside(pt: Point2D, poly: Point2D[]): boolean {
  let inside = false;
  const n = poly.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const hit = yi > pt.y !== yj > pt.y && pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-15) + xi;
    if (hit) inside = !inside;
  }
  return inside;
}
