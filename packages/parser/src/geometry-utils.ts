import type { BoardEdgeRef, BoundingBox2D, Point2D } from './ir.js';

export const MIL_TO_MM = 0.0254;
export const MM_TO_MIL = 1 / MIL_TO_MM;

export function milToMm(mil: number): number {
  return Number((mil * MIL_TO_MM).toFixed(6));
}

export function normalizeAngleDeg(angle: number): number {
  const mod = angle % 360;
  return mod < 0 ? mod + 360 : mod;
}

export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function signedArea(poly: Point2D[]): number {
  let sum = 0;
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum * 0.5;
}

export function cleanPolygon(points: Point2D[], eps = 1e-4): Point2D[] {
  const dedup: Point2D[] = [];
  for (const pt of points) {
    if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
    const prev = dedup[dedup.length - 1];
    if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) > eps) {
      dedup.push({ x: Number(pt.x.toFixed(6)), y: Number(pt.y.toFixed(6)) });
    }
  }
  if (dedup.length > 1) {
    const first = dedup[0];
    const last = dedup[dedup.length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y) <= eps) {
      dedup.pop();
    }
  }
  return dedup;
}

export function ensureCCW(poly: Point2D[]): Point2D[] {
  const cleaned = cleanPolygon(poly);
  if (cleaned.length < 3) return cleaned;
  return signedArea(cleaned) < 0 ? [...cleaned].reverse() : cleaned;
}

export function ensureCW(poly: Point2D[]): Point2D[] {
  const cleaned = cleanPolygon(poly);
  if (cleaned.length < 3) return cleaned;
  return signedArea(cleaned) > 0 ? [...cleaned].reverse() : cleaned;
}

export function computeBounds(points: Point2D[]): BoundingBox2D {
  if (points.length === 0) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return {
    minX: Number(minX.toFixed(4)),
    minY: Number(minY.toFixed(4)),
    maxX: Number(maxX.toFixed(4)),
    maxY: Number(maxY.toFixed(4)),
    width: Number((maxX - minX).toFixed(4)),
    height: Number((maxY - minY).toFixed(4)),
  };
}

function rotatePoint(pt: Point2D, origin: Point2D, angleDeg: number): Point2D {
  if (!angleDeg) return pt;
  const rad = degToRad(angleDeg);
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = pt.x - origin.x;
  const dy = pt.y - origin.y;
  return {
    x: origin.x + dx * cos - dy * sin,
    y: origin.y + dx * sin + dy * cos,
  };
}

/**
 * Tessellates a two-point circular arc from start to end with sweep angleDeg (CCW positive).
 */
export function tessellateArc(
  start: Point2D,
  end: Point2D,
  angleDeg: number,
  segmentsPerQuarter = 8,
): Point2D[] {
  const absDeg = Math.abs(angleDeg);
  if (!Number.isFinite(angleDeg) || absDeg < 0.01 || absDeg > 359.99) {
    return [end];
  }
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const chord = Math.hypot(dx, dy);
  if (chord < 1e-6) return [end];

  const angleRad = degToRad(angleDeg);
  const halfAngle = angleRad / 2;
  const sinHalf = Math.sin(halfAngle);
  if (Math.abs(sinHalf) < 1e-6) return [end];

  const tanHalf = Math.tan(halfAngle);
  const midX = (start.x + end.x) / 2;
  const midY = (start.y + end.y) / 2;
  // Left normal to chord (start -> end)
  const nx = -dy / chord;
  const ny = dx / chord;
  const h = chord / (2 * tanHalf);

  const cx = midX + nx * h;
  const cy = midY + ny * h;
  const radius = Math.hypot(start.x - cx, start.y - cy);
  const startAngle = Math.atan2(start.y - cy, start.x - cx);

  const steps = Math.max(2, Math.ceil((absDeg / 90) * segmentsPerQuarter));
  const pts: Point2D[] = [];
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const a = startAngle + angleRad * t;
    pts.push({
      x: cx + Math.cos(a) * radius,
      y: cy + Math.sin(a) * radius,
    });
  }
  pts[pts.length - 1] = end;
  return pts;
}

/**
 * Decodes an EasyEDA Pro TPcbSinglePolygon array (in mil) into mm vertices.
 * Supports:
 * - ["R", x, y, width, height, rotDeg, cornerRadius] (x,y is top-left in Y-up coordinate space)
 * - ["CIRCLE", cx, cy, radius]
 * - [x0, y0, "L", x1, y1, ..., "ARC", angle, ex, ey, "CARC", angle, ex, ey]
 */
export function decodeSinglePolygonMil(rawPath: unknown, scaleToMm = MIL_TO_MM): Point2D[] {
  if (!Array.isArray(rawPath) || rawPath.length < 3) return [];

  if (rawPath[0] === 'R' && rawPath.length >= 5) {
    const x = Number(rawPath[1]) * scaleToMm;
    const y = Number(rawPath[2]) * scaleToMm;
    const w = Math.abs(Number(rawPath[3]) * scaleToMm);
    const h = Math.abs(Number(rawPath[4]) * scaleToMm);
    const rot = Number(rawPath[5] ?? 0);
    const r = Math.min(Math.max(0, Number(rawPath[6] ?? 0) * scaleToMm), w / 2, h / 2);

    const left = x;
    const right = x + w;
    const top = y;
    const bottom = y - h;
    const origin = { x, y };

    let pts: Point2D[];
    if (r <= 1e-4) {
      pts = [
        { x: left, y: bottom },
        { x: right, y: bottom },
        { x: right, y: top },
        { x: left, y: top },
      ];
    } else {
      const segs = 6;
      pts = [];
      const corners: Array<{ cx: number; cy: number; startDeg: number }> = [
        { cx: left + r, cy: bottom + r, startDeg: 180 },
        { cx: right - r, cy: bottom + r, startDeg: 270 },
        { cx: right - r, cy: top - r, startDeg: 0 },
        { cx: left + r, cy: top - r, startDeg: 90 },
      ];
      for (const c of corners) {
        for (let i = 0; i <= segs; i++) {
          const rad = degToRad(c.startDeg + (90 * i) / segs);
          pts.push({ x: c.cx + Math.cos(rad) * r, y: c.cy + Math.sin(rad) * r });
        }
      }
    }
    return cleanPolygon(pts.map((p) => rotatePoint(p, origin, rot)));
  }

  if (rawPath[0] === 'CIRCLE' && rawPath.length >= 4) {
    const cx = Number(rawPath[1]) * scaleToMm;
    const cy = Number(rawPath[2]) * scaleToMm;
    const r = Math.abs(Number(rawPath[3]) * scaleToMm);
    const segs = 48;
    const pts: Point2D[] = [];
    for (let i = 0; i < segs; i++) {
      const rad = (2 * Math.PI * i) / segs;
      pts.push({ x: cx + Math.cos(rad) * r, y: cy + Math.sin(rad) * r });
    }
    return cleanPolygon(pts);
  }

  if (typeof rawPath[0] === 'number' && typeof rawPath[1] === 'number') {
    const pts: Point2D[] = [{ x: rawPath[0] * scaleToMm, y: rawPath[1] * scaleToMm }];
    let i = 2;
    while (i < rawPath.length) {
      const token = rawPath[i];
      if (token === 'L') {
        i++;
        while (i + 1 < rawPath.length && typeof rawPath[i] === 'number' && typeof rawPath[i + 1] === 'number') {
          pts.push({
            x: (rawPath[i] as number) * scaleToMm,
            y: (rawPath[i + 1] as number) * scaleToMm,
          });
          i += 2;
        }
      } else if (token === 'ARC' || token === 'CARC') {
        if (i + 3 < rawPath.length) {
          const angle = Number(rawPath[i + 1]);
          const end: Point2D = {
            x: Number(rawPath[i + 2]) * scaleToMm,
            y: Number(rawPath[i + 3]) * scaleToMm,
          };
          const start = pts[pts.length - 1];
          pts.push(...tessellateArc(start, end, angle));
          i += 4;
        } else {
          break;
        }
      } else if (token === 'C') {
        i++;
        while (i + 5 < rawPath.length && typeof rawPath[i] === 'number') {
          const p0 = pts[pts.length - 1];
          const p1 = { x: Number(rawPath[i]) * scaleToMm, y: Number(rawPath[i + 1]) * scaleToMm };
          const p2 = { x: Number(rawPath[i + 2]) * scaleToMm, y: Number(rawPath[i + 3]) * scaleToMm };
          const p3 = { x: Number(rawPath[i + 4]) * scaleToMm, y: Number(rawPath[i + 5]) * scaleToMm };
          const steps = 10;
          for (let s = 1; s <= steps; s++) {
            const t = s / steps;
            const mt = 1 - t;
            pts.push({
              x: mt ** 3 * p0.x + 3 * mt ** 2 * t * p1.x + 3 * mt * t ** 2 * p2.x + t ** 3 * p3.x,
              y: mt ** 3 * p0.y + 3 * mt ** 2 * t * p1.y + 3 * mt * t ** 2 * p2.y + t ** 3 * p3.y,
            });
          }
          i += 6;
        }
      } else {
        i++;
      }
    }
    return cleanPolygon(pts);
  }

  return [];
}

/**
 * Stitches unordered line/arc polyline chains (e.g. LINE/ARC on layer 11) into a closed loop.
 */
export function stitchSegmentsToLoop(chains: Point2D[][], tolMm = 0.05): Point2D[] {
  if (chains.length === 0) return [];
  const unused = chains.filter((c) => c.length >= 2).map((c) => [...c]);
  if (unused.length === 0) return [];

  const result: Point2D[] = [...unused.shift()!];
  let progressed = true;

  while (unused.length > 0 && progressed) {
    progressed = false;
    const tail = result[result.length - 1];
    let bestIdx = -1;
    let bestReverse = false;
    let bestDist = tolMm;

    for (let i = 0; i < unused.length; i++) {
      const seg = unused[i];
      const dStart = Math.hypot(seg[0].x - tail.x, seg[0].y - tail.y);
      if (dStart <= bestDist) {
        bestDist = dStart;
        bestIdx = i;
        bestReverse = false;
      }
      const dEnd = Math.hypot(seg[seg.length - 1].x - tail.x, seg[seg.length - 1].y - tail.y);
      if (dEnd <= bestDist) {
        bestDist = dEnd;
        bestIdx = i;
        bestReverse = true;
      }
    }

    if (bestIdx >= 0) {
      const chosen = unused.splice(bestIdx, 1)[0];
      if (bestReverse) chosen.reverse();
      result.push(...chosen.slice(1));
      progressed = true;
    }
  }

  return ensureCCW(result);
}

/**
 * Finds the nearest edge of a CCW polygon to a given point and returns outward normal and projection.
 */
export function findNearestBoardEdge(pt: Point2D, outlineCCW: Point2D[]): BoardEdgeRef {
  const n = outlineCCW.length;
  let best: BoardEdgeRef = {
    edgeIndex: 0,
    start: outlineCCW[0] ?? { x: 0, y: 0 },
    end: outlineCCW[1] ?? { x: 1, y: 0 },
    outwardNormal: { x: 0, y: -1 },
    edgeLengthMm: 1,
    distanceMm: Infinity,
    paramT: 0,
  };

  for (let i = 0; i < n; i++) {
    const start = outlineCCW[i];
    const end = outlineCCW[(i + 1) % n];
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-10) continue;

    const len = Math.sqrt(lenSq);
    const tRaw = ((pt.x - start.x) * dx + (pt.y - start.y) * dy) / lenSq;
    const t = Math.max(0, Math.min(1, tRaw));
    const projX = start.x + t * dx;
    const projY = start.y + t * dy;
    const dist = Math.hypot(pt.x - projX, pt.y - projY);

    if (dist < best.distanceMm) {
      // For CCW polygon, right-hand normal (dy/len, -dx/len) points strictly OUTWARD
      best = {
        edgeIndex: i,
        start,
        end,
        outwardNormal: { x: dy / len, y: -dx / len },
        edgeLengthMm: len,
        distanceMm: dist,
        paramT: t,
      };
    }
  }

  return best;
}

export function dot2(a: Point2D, b: Point2D): number {
  return a.x * b.x + a.y * b.y;
}
