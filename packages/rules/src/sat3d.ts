import { degToRad, type MountingHole, type Point2D } from '@eprj-mcad/parser';
import type { Aabb3D, TriangleLike } from './bvh.js';
import { distancePointToSegment, isPointInsideOrOnPolygon } from './geom2d.js';
import type { Point3D } from './types.js';

export interface Obb3D {
  cx: number;
  cy: number;
  cz: number;
  hx: number;
  hy: number;
  hz: number;
  /** Rotation around Z axis in degrees (CCW positive). */
  angleDeg: number;
}

export interface TriObbHit {
  intersects: boolean;
  /** Estimated penetration depth from the closest penetrated OBB face (mm). */
  penetrationMm: number;
  /** World-space centroid of the triangle portion inside the OBB. */
  contactPoint: Point3D;
  /** Suggested shell escape direction (unit vector in world space) to clear this contact. */
  escapeAxisWorld: Point3D;
}

export function obb3dToWorldAabb(obb: Obb3D): Aabb3D {
  const rad = degToRad(obb.angleDeg);
  const c = Math.abs(Math.cos(rad));
  const s = Math.abs(Math.sin(rad));
  const ex = obb.hx * c + obb.hy * s;
  const ey = obb.hx * s + obb.hy * c;
  return {
    minX: obb.cx - ex,
    maxX: obb.cx + ex,
    minY: obb.cy - ey,
    maxY: obb.cy + ey,
    minZ: obb.cz - obb.hz,
    maxZ: obb.cz + obb.hz,
  };
}

function cross(a: Point3D, b: Point3D): Point3D {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function dot(a: Point3D, b: Point3D): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function sub(a: Point3D, b: Point3D): Point3D {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function clipPolygonAgainstPlane(
  poly: Point3D[],
  evalSignedDist: (p: Point3D) => number,
): Point3D[] {
  if (poly.length === 0) return [];
  const out: Point3D[] = [];
  const n = poly.length;

  for (let i = 0; i < n; i++) {
    const curr = poly[i];
    const prev = poly[(i + n - 1) % n];
    const dCurr = evalSignedDist(curr);
    const dPrev = evalSignedDist(prev);
    const currIn = dCurr <= 1e-6;
    const prevIn = dPrev <= 1e-6;

    if (currIn !== prevIn) {
      const denom = dPrev - dCurr;
      const t = Math.abs(denom) > 1e-12 ? dPrev / denom : 0.5;
      out.push({
        x: prev.x + (curr.x - prev.x) * t,
        y: prev.y + (curr.y - prev.y) * t,
        z: prev.z + (curr.z - prev.z) * t,
      });
    }
    if (currIn) {
      out.push(curr);
    }
  }
  return out;
}

function clipTriangleToLocalAabb(v0: Point3D, v1: Point3D, v2: Point3D, hx: number, hy: number, hz: number): Point3D[] {
  let poly: Point3D[] = [v0, v1, v2];
  poly = clipPolygonAgainstPlane(poly, (p) => p.x - hx);
  poly = clipPolygonAgainstPlane(poly, (p) => -p.x - hx);
  poly = clipPolygonAgainstPlane(poly, (p) => p.y - hy);
  poly = clipPolygonAgainstPlane(poly, (p) => -p.y - hy);
  poly = clipPolygonAgainstPlane(poly, (p) => p.z - hz);
  poly = clipPolygonAgainstPlane(poly, (p) => -p.z - hz);
  return poly;
}

/**
 * Exact 13-axis Separating Axis Theorem (SAT) test for 3D Triangle vs 3D OBB
 * (Tomas Akenine-Möller formulation in OBB local frame) + exact Sutherland-Hodgman
 * 3D clipping to measure contact centroid and penetration depth.
 */
export function testTriangleVsObb3D(tri: TriangleLike, obb: Obb3D, eps = 1e-4): TriObbHit | null {
  const rad = degToRad(obb.angleDeg);
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const toLocal = (p: Point3D): Point3D => {
    const dx = p.x - obb.cx;
    const dy = p.y - obb.cy;
    return {
      x: dx * cos + dy * sin,
      y: -dx * sin + dy * cos,
      z: p.z - obb.cz,
    };
  };

  const toWorldVec = (v: Point3D): Point3D => ({
    x: v.x * cos - v.y * sin,
    y: v.x * sin + v.y * cos,
    z: v.z,
  });

  const toWorldPt = (p: Point3D): Point3D => {
    const w = toWorldVec(p);
    return { x: w.x + obb.cx, y: w.y + obb.cy, z: w.z + obb.cz };
  };

  const v0 = toLocal(tri.a);
  const v1 = toLocal(tri.b);
  const v2 = toLocal(tri.c);
  const { hx, hy, hz } = obb;

  // Axes 1..3: Box face normals (X, Y, Z)
  const minX = Math.min(v0.x, v1.x, v2.x);
  const maxX = Math.max(v0.x, v1.x, v2.x);
  if (minX > hx - eps || maxX < -hx + eps) return null;

  const minY = Math.min(v0.y, v1.y, v2.y);
  const maxY = Math.max(v0.y, v1.y, v2.y);
  if (minY > hy - eps || maxY < -hy + eps) return null;

  const minZ = Math.min(v0.z, v1.z, v2.z);
  const maxZ = Math.max(v0.z, v1.z, v2.z);
  if (minZ > hz - eps || maxZ < -hz + eps) return null;

  const e0 = sub(v1, v0);
  const e1 = sub(v2, v1);
  const e2 = sub(v0, v2);

  // Axis 4: Triangle face normal
  const normal = cross(e0, e1);
  const nLen = Math.hypot(normal.x, normal.y, normal.z);
  if (nLen < 1e-10) return null; // Degenerate triangle
  const uNormal = { x: normal.x / nLen, y: normal.y / nLen, z: normal.z / nLen };
  const rPlane = hx * Math.abs(uNormal.x) + hy * Math.abs(uNormal.y) + hz * Math.abs(uNormal.z);
  const dPlane = dot(uNormal, v0);
  if (Math.abs(dPlane) > rPlane - eps) return null;

  // Axes 5..13: 9 cross products of box axes (eX, eY, eZ) with triangle edges (e0, e1, e2)
  const edges = [e0, e1, e2];
  for (const e of edges) {
    // eX x e = (0, -e.z, e.y)
    {
      const ay = -e.z;
      const az = e.y;
      const len = Math.hypot(ay, az);
      if (len > 1e-9) {
        const p0 = v0.y * ay + v0.z * az;
        const p1 = v1.y * ay + v1.z * az;
        const p2 = v2.y * ay + v2.z * az;
        const r = hy * Math.abs(ay) + hz * Math.abs(az);
        if (Math.min(p0, p1, p2) > r - eps * len || Math.max(p0, p1, p2) < -r + eps * len) return null;
      }
    }
    // eY x e = (e.z, 0, -e.x)
    {
      const ax = e.z;
      const az = -e.x;
      const len = Math.hypot(ax, az);
      if (len > 1e-9) {
        const p0 = v0.x * ax + v0.z * az;
        const p1 = v1.x * ax + v1.z * az;
        const p2 = v2.x * ax + v2.z * az;
        const r = hx * Math.abs(ax) + hz * Math.abs(az);
        if (Math.min(p0, p1, p2) > r - eps * len || Math.max(p0, p1, p2) < -r + eps * len) return null;
      }
    }
    // eZ x e = (-e.y, e.x, 0)
    {
      const ax = -e.y;
      const ay = e.x;
      const len = Math.hypot(ax, ay);
      if (len > 1e-9) {
        const p0 = v0.x * ax + v0.y * ay;
        const p1 = v1.x * ax + v1.y * ay;
        const p2 = v2.x * ax + v2.y * ay;
        const r = hx * Math.abs(ax) + hy * Math.abs(ay);
        if (Math.min(p0, p1, p2) > r - eps * len || Math.max(p0, p1, p2) < -r + eps * len) return null;
      }
    }
  }

  // Exact intersection confirmed by all 13 SAT axes! Clip triangle to OBB to measure depth & contact centroid.
  const clipped = clipTriangleToLocalAabb(v0, v1, v2, hx, hy, hz);
  if (clipped.length === 0) return null;

  let cX = 0;
  let cY = 0;
  let cZ = 0;
  let cMinX = Infinity;
  let cMaxX = -Infinity;
  let cMinY = Infinity;
  let cMaxY = -Infinity;
  let cMinZ = Infinity;
  let cMaxZ = -Infinity;

  for (const p of clipped) {
    cX += p.x;
    cY += p.y;
    cZ += p.z;
    if (p.x < cMinX) cMinX = p.x;
    if (p.x > cMaxX) cMaxX = p.x;
    if (p.y < cMinY) cMinY = p.y;
    if (p.y > cMaxY) cMaxY = p.y;
    if (p.z < cMinZ) cMinZ = p.z;
    if (p.z > cMaxZ) cMaxZ = p.z;
  }

  const invN = 1 / clipped.length;
  const localCentroid: Point3D = { x: cX * invN, y: cY * invN, z: cZ * invN };

  // Determine shortest directional clearance needed to push the shell face outside the OBB
  const candidates: Array<{ depth: number; dir: Point3D }> = [
    { depth: hx - cMinX, dir: { x: 1, y: 0, z: 0 } },
    { depth: cMaxX + hx, dir: { x: -1, y: 0, z: 0 } },
    { depth: hy - cMinY, dir: { x: 0, y: 1, z: 0 } },
    { depth: cMaxY + hy, dir: { x: 0, y: -1, z: 0 } },
    { depth: hz - cMinZ, dir: { x: 0, y: 0, z: 1 } },
    { depth: cMaxZ + hz, dir: { x: 0, y: 0, z: -1 } },
  ];

  candidates.sort((a, b) => a.depth - b.depth);
  const best = candidates[0];
  if (best.depth <= eps) return null;

  return {
    intersects: true,
    penetrationMm: Number(best.depth.toFixed(4)),
    contactPoint: toWorldPt(localCentroid),
    escapeAxisWorld: toWorldVec(best.dir),
  };
}

function segmentsIntersect2D(a: Point2D, b: Point2D, c: Point2D, d: Point2D): boolean {
  const ccw = (p1: Point2D, p2: Point2D, p3: Point2D) =>
    (p3.y - p1.y) * (p2.x - p1.x) - (p2.y - p1.y) * (p3.x - p1.x);
  const d1 = ccw(a, b, c);
  const d2 = ccw(a, b, d);
  const d3 = ccw(c, d, a);
  const d4 = ccw(c, d, b);
  return ((d1 > 1e-6 && d2 < -1e-6) || (d1 < -1e-6 && d2 > 1e-6)) &&
    ((d3 > 1e-6 && d4 < -1e-6) || (d3 < -1e-6 && d4 > 1e-6));
}

function isInsideAnyMountingHole(pt: Point2D, holes: MountingHole[]): boolean {
  for (const h of holes) {
    const r = h.drillDiameterMm * 0.5 + 0.08;
    if (Math.hypot(pt.x - h.x, pt.y - h.y) <= r) return true;
  }
  return false;
}

/**
 * Exact intersection test between an external STL triangle and an arbitrary (convex or concave)
 * extruded PCB substrate slab [zMin, zMax], excluding mounting hole drill cutouts.
 */
export function testTriangleVsPcbSlab(
  tri: TriangleLike,
  outlineCCW: Point2D[],
  zMin: number,
  zMax: number,
  mountingHoles: MountingHole[],
): { contactPoint: Point3D; penetrationMm: number } | null {
  const triMinZ = Math.min(tri.a.z, tri.b.z, tri.c.z);
  const triMaxZ = Math.max(tri.a.z, tri.b.z, tri.c.z);
  if (triMaxZ <= zMin + 1e-4 || triMinZ >= zMax - 1e-4) return null;

  let poly: Point3D[] = [tri.a, tri.b, tri.c];
  poly = clipPolygonAgainstPlane(poly, (p) => zMin - p.z);
  poly = clipPolygonAgainstPlane(poly, (p) => p.z - zMax);
  if (poly.length < 2) return null;

  const xyPts: Point2D[] = poly.map((p) => ({ x: p.x, y: p.y }));
  const nOutline = outlineCCW.length;

  // Check if any vertex of the Z-clipped triangle lies strictly inside the PCB polygon (outside drill holes)
  const insidePts: Point3D[] = [];
  for (let i = 0; i < poly.length; i++) {
    const pt2 = xyPts[i];
    if (isInsideAnyMountingHole(pt2, mountingHoles)) continue;
    // Must be strictly inside by > 0.05mm so zero-clearance touching walls don't false-trigger
    if (isPointInsideOrOnPolygon(pt2, outlineCCW, -0.05)) {
      let minEdgeDist = Infinity;
      for (let e = 0; e < nOutline; e++) {
        const d = distancePointToSegment(pt2, outlineCCW[e], outlineCCW[(e + 1) % nOutline]);
        if (d < minEdgeDist) minEdgeDist = d;
      }
      if (minEdgeDist > 0.05) {
        insidePts.push(poly[i]);
      }
    }
  }

  let edgeCrossed = false;
  if (insidePts.length === 0) {
    for (let i = 0; i < xyPts.length && !edgeCrossed; i++) {
      const a = xyPts[i];
      const b = xyPts[(i + 1) % xyPts.length];
      for (let e = 0; e < nOutline; e++) {
        if (segmentsIntersect2D(a, b, outlineCCW[e], outlineCCW[(e + 1) % nOutline])) {
          edgeCrossed = true;
          break;
        }
      }
    }
  }

  if (insidePts.length === 0 && !edgeCrossed) return null;

  const refPts = insidePts.length > 0 ? insidePts : poly;
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (const p of refPts) {
    cx += p.x;
    cy += p.y;
    cz += p.z;
  }
  const centroid: Point3D = {
    x: Number((cx / refPts.length).toFixed(3)),
    y: Number((cy / refPts.length).toFixed(3)),
    z: Number((cz / refPts.length).toFixed(3)),
  };

  let minEdgeDist = Infinity;
  for (let e = 0; e < nOutline; e++) {
    const d = distancePointToSegment(centroid, outlineCCW[e], outlineCCW[(e + 1) % nOutline]);
    if (d < minEdgeDist) minEdgeDist = d;
  }
  const pen = Number(Math.max(0.1, Math.min(minEdgeDist, zMax - zMin)).toFixed(3));
  return { contactPoint: centroid, penetrationMm: pen };
}

// ============================================================================
// Exact 3D Triangle-vs-Triangle SAT + Exact 3D Minimum Distance (Ericson/Möller)
// ============================================================================

export interface TriTriHit {
  intersects: boolean;
  exactCrossing: boolean;
  distanceMm: number;
  penetrationMm: number;
  contactPoint: Point3D;
  escapeAxisWorld: Point3D;
}

function closestPointOnTriangle3D(p: Point3D, a: Point3D, b: Point3D, c: Point3D): Point3D {
  const ab = sub(b, a);
  const ac = sub(c, a);
  const ap = sub(p, a);
  const d1 = dot(ab, ap);
  const d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return a;

  const bp = sub(p, b);
  const d3 = dot(ab, bp);
  const d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return b;

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return { x: a.x + ab.x * v, y: a.y + ab.y * v, z: a.z + ab.z * v };
  }

  const cp = sub(p, c);
  const d5 = dot(ab, cp);
  const d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return c;

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return { x: a.x + ac.x * w, y: a.y + ac.y * w, z: a.z + ac.z * w };
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return { x: b.x + (c.x - b.x) * w, y: b.y + (c.y - b.y) * w, z: b.z + (c.z - b.z) * w };
  }

  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  return {
    x: a.x + ab.x * v + ac.x * w,
    y: a.y + ab.y * v + ac.y * w,
    z: a.z + ab.z * v + ac.z * w,
  };
}

function closestPointsSegmentSegment3D(
  p1: Point3D,
  q1: Point3D,
  p2: Point3D,
  q2: Point3D,
): { c1: Point3D; c2: Point3D; distSq: number } {
  const d1 = sub(q1, p1);
  const d2 = sub(q2, p2);
  const r = sub(p1, p2);
  const a = dot(d1, d1);
  const e = dot(d2, d2);
  const f = dot(d2, r);
  const EPS = 1e-12;

  let s = 0;
  let t = 0;

  if (a <= EPS && e <= EPS) {
    const dx = p1.x - p2.x;
    const dy = p1.y - p2.y;
    const dz = p1.z - p2.z;
    return { c1: p1, c2: p2, distSq: dx * dx + dy * dy + dz * dz };
  }
  if (a <= EPS) {
    t = Math.max(0, Math.min(1, f / e));
  } else {
    const c = dot(d1, r);
    if (e <= EPS) {
      s = Math.max(0, Math.min(1, -c / a));
    } else {
      const b = dot(d1, d2);
      const denom = a * e - b * b;
      s = denom !== 0 ? Math.max(0, Math.min(1, (b * f - c * e) / denom)) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = Math.max(0, Math.min(1, -c / a));
      } else if (t > 1) {
        t = 1;
        s = Math.max(0, Math.min(1, (b - c) / a));
      }
    }
  }

  const c1: Point3D = { x: p1.x + d1.x * s, y: p1.y + d1.y * s, z: p1.z + d1.z * s };
  const c2: Point3D = { x: p2.x + d2.x * t, y: p2.y + d2.y * t, z: p2.z + d2.z * t };
  const dx = c1.x - c2.x;
  const dy = c1.y - c2.y;
  const dz = c1.z - c2.z;
  return { c1, c2, distSq: dx * dx + dy * dy + dz * dz };
}

function pointInTri2D(p: Point2D, a: Point2D, b: Point2D, c: Point2D): boolean {
  const s1 = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
  const s2 = (c.x - b.x) * (p.y - b.y) - (c.y - b.y) * (p.x - b.x);
  const s3 = (a.x - c.x) * (p.y - c.y) - (a.y - c.y) * (p.x - c.x);
  const hasNeg = s1 < -1e-7 || s2 < -1e-7 || s3 < -1e-7;
  const hasPos = s1 > 1e-7 || s2 > 1e-7 || s3 > 1e-7;
  return !(hasNeg && hasPos);
}

function intersectTriangleWithPlane(
  tri: TriangleLike,
  da: number,
  db: number,
  dc: number,
  eps: number,
): [Point3D, Point3D] | null {
  const verts = [tri.a, tri.b, tri.c];
  const dists = [da, db, dc];
  const pts: Point3D[] = [];

  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3;
    const di = dists[i];
    const dj = dists[j];
    const vi = verts[i];
    const vj = verts[j];
    if (Math.abs(di) <= eps) {
      pts.push(vi);
    } else if ((di > 0 && dj < 0) || (di < 0 && dj > 0)) {
      const t = di / (di - dj);
      pts.push({
        x: vi.x + (vj.x - vi.x) * t,
        y: vi.y + (vj.y - vi.y) * t,
        z: vi.z + (vj.z - vi.z) * t,
      });
    }
  }
  if (pts.length === 0) return null;
  if (pts.length === 1) return [pts[0], pts[0]];
  // Pick the two farthest points in case 3 points were collected near a vertex
  let bestI = 0;
  let bestJ = 1;
  let maxD2 = -1;
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      const dx = pts[i].x - pts[j].x;
      const dy = pts[i].y - pts[j].y;
      const dz = pts[i].z - pts[j].z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > maxD2) {
        maxD2 = d2;
        bestI = i;
        bestJ = j;
      }
    }
  }
  return [pts[bestI], pts[bestJ]];
}

/**
 * Exact Möller 3D Triangle-vs-Triangle intersection test (handles coplanar & non-coplanar cases).
 */
export function testTriangleVsTriangle3D(
  t1: TriangleLike,
  t2: TriangleLike,
  eps = 1e-5,
): { contactPoint: Point3D; normal2: Point3D } | null {
  const n2Raw = cross(sub(t2.b, t2.a), sub(t2.c, t2.a));
  const n2Len = Math.hypot(n2Raw.x, n2Raw.y, n2Raw.z);
  if (n2Len < 1e-10) return null;
  const n2: Point3D = { x: n2Raw.x / n2Len, y: n2Raw.y / n2Len, z: n2Raw.z / n2Len };
  const d2Const = dot(n2, t2.a);

  const d1a = dot(n2, t1.a) - d2Const;
  const d1b = dot(n2, t1.b) - d2Const;
  const d1c = dot(n2, t1.c) - d2Const;
  if ((d1a > eps && d1b > eps && d1c > eps) || (d1a < -eps && d1b < -eps && d1c < -eps)) {
    return null;
  }

  const n1Raw = cross(sub(t1.b, t1.a), sub(t1.c, t1.a));
  const n1Len = Math.hypot(n1Raw.x, n1Raw.y, n1Raw.z);
  if (n1Len < 1e-10) return null;
  const n1: Point3D = { x: n1Raw.x / n1Len, y: n1Raw.y / n1Len, z: n1Raw.z / n1Len };
  const d1Const = dot(n1, t1.a);

  const d2a = dot(n1, t2.a) - d1Const;
  const d2b = dot(n1, t2.b) - d1Const;
  const d2c = dot(n1, t2.c) - d1Const;
  if ((d2a > eps && d2b > eps && d2c > eps) || (d2a < -eps && d2b < -eps && d2c < -eps)) {
    return null;
  }

  const lineDir = cross(n1, n2);
  const dirLen = Math.hypot(lineDir.x, lineDir.y, lineDir.z);

  // Coplanar case: project to 2D on dominant axis
  if (dirLen < 1e-7) {
    const ax = Math.abs(n1.x);
    const ay = Math.abs(n1.y);
    const az = Math.abs(n1.z);
    const proj = (p: Point3D): Point2D =>
      ax >= ay && ax >= az ? { x: p.y, y: p.z } : ay >= az ? { x: p.x, y: p.z } : { x: p.x, y: p.y };

    const a1 = proj(t1.a);
    const b1 = proj(t1.b);
    const c1 = proj(t1.c);
    const a2 = proj(t2.a);
    const b2 = proj(t2.b);
    const c2 = proj(t2.c);

    const e1 = [
      [a1, b1],
      [b1, c1],
      [c1, a1],
    ] as const;
    const e2 = [
      [a2, b2],
      [b2, c2],
      [c2, a2],
    ] as const;

    let overlap =
      pointInTri2D(a1, a2, b2, c2) ||
      pointInTri2D(b1, a2, b2, c2) ||
      pointInTri2D(c1, a2, b2, c2) ||
      pointInTri2D(a2, a1, b1, c1) ||
      pointInTri2D(b2, a1, b1, c1) ||
      pointInTri2D(c2, a1, b1, c1);

    if (!overlap) {
      for (const [p, q] of e1) {
        for (const [r, s] of e2) {
          if (segmentsIntersect2D(p, q, r, s)) {
            overlap = true;
            break;
          }
        }
        if (overlap) break;
      }
    }
    if (!overlap) return null;

    return {
      contactPoint: {
        x: (t1.a.x + t1.b.x + t1.c.x + t2.a.x + t2.b.x + t2.c.x) / 6,
        y: (t1.a.y + t1.b.y + t1.c.y + t2.a.y + t2.b.y + t2.c.y) / 6,
        z: (t1.a.z + t1.b.z + t1.c.z + t2.a.z + t2.b.z + t2.c.z) / 6,
      },
      normal2: n2,
    };
  }

  // Non-coplanar Möller intersection line overlap
  const seg1 = intersectTriangleWithPlane(t1, d1a, d1b, d1c, eps);
  const seg2 = intersectTriangleWithPlane(t2, d2a, d2b, d2c, eps);
  if (!seg1 || !seg2) return null;

  const uD: Point3D = { x: lineDir.x / dirLen, y: lineDir.y / dirLen, z: lineDir.z / dirLen };
  const s10 = dot(seg1[0], uD);
  const s11 = dot(seg1[1], uD);
  const s20 = dot(seg2[0], uD);
  const s21 = dot(seg2[1], uD);

  const min1 = Math.min(s10, s11);
  const max1 = Math.max(s10, s11);
  const min2 = Math.min(s20, s21);
  const max2 = Math.max(s20, s21);

  const overlapStart = Math.max(min1, min2);
  const overlapEnd = Math.min(max1, max2);
  if (overlapStart > overlapEnd + eps) return null;

  const midScalar = 0.5 * (overlapStart + overlapEnd);
  const span1 = s11 - s10;
  const frac = Math.abs(span1) > 1e-9 ? Math.max(0, Math.min(1, (midScalar - s10) / span1)) : 0.5;
  const contactPoint: Point3D = {
    x: seg1[0].x + (seg1[1].x - seg1[0].x) * frac,
    y: seg1[0].y + (seg1[1].y - seg1[0].y) * frac,
    z: seg1[0].z + (seg1[1].z - seg1[0].z) * frac,
  };

  return { contactPoint, normal2: n2 };
}

/**
 * Exact 3D Triangle-vs-Triangle intersection + Euclidean clearance violation test.
 * Returns a hit if the triangles intersect OR their exact 3D distance is strictly less than clearanceMm.
 */
export function testTriangleVsTriangleClearance3D(
  shellTri: TriangleLike,
  compTri: TriangleLike,
  clearanceMm: number,
  eps = 1e-4,
): TriTriHit | null {
  // Fast expanded AABB rejection
  const pad = Math.max(0, clearanceMm);
  if (
    Math.max(shellTri.a.x, shellTri.b.x, shellTri.c.x) + pad < Math.min(compTri.a.x, compTri.b.x, compTri.c.x) ||
    Math.min(shellTri.a.x, shellTri.b.x, shellTri.c.x) - pad > Math.max(compTri.a.x, compTri.b.x, compTri.c.x) ||
    Math.max(shellTri.a.y, shellTri.b.y, shellTri.c.y) + pad < Math.min(compTri.a.y, compTri.b.y, compTri.c.y) ||
    Math.min(shellTri.a.y, shellTri.b.y, shellTri.c.y) - pad > Math.max(compTri.a.y, compTri.b.y, compTri.c.y) ||
    Math.max(shellTri.a.z, shellTri.b.z, shellTri.c.z) + pad < Math.min(compTri.a.z, compTri.b.z, compTri.c.z) ||
    Math.min(shellTri.a.z, shellTri.b.z, shellTri.c.z) - pad > Math.max(compTri.a.z, compTri.b.z, compTri.c.z)
  ) {
    return null;
  }

  // 1. Exact crossing test
  const crossHit = testTriangleVsTriangle3D(shellTri, compTri, 1e-5);
  if (crossHit) {
    // Orient escape axis from component centroid toward shell contact
    const compC = {
      x: (compTri.a.x + compTri.b.x + compTri.c.x) / 3,
      y: (compTri.a.y + compTri.b.y + compTri.c.y) / 3,
      z: (compTri.a.z + compTri.b.z + compTri.c.z) / 3,
    };
    const shellC = {
      x: (shellTri.a.x + shellTri.b.x + shellTri.c.x) / 3,
      y: (shellTri.a.y + shellTri.b.y + shellTri.c.y) / 3,
      z: (shellTri.a.z + shellTri.b.z + shellTri.c.z) / 3,
    };
    const dir = sub(shellC, compC);
    const n2 = crossHit.normal2;
    const esc = dot(dir, n2) >= 0 ? n2 : { x: -n2.x, y: -n2.y, z: -n2.z };
    // Measure symmetric plane penetration bounded by the smaller triangle span to prevent wide plate vertices inflating depth
    const d2Const = dot(esc, compTri.a);
    const penShellBehindComp = Math.max(
      0,
      -(dot(esc, shellTri.a) - d2Const),
      -(dot(esc, shellTri.b) - d2Const),
      -(dot(esc, shellTri.c) - d2Const),
    );
    const n1Raw = cross(sub(shellTri.b, shellTri.a), sub(shellTri.c, shellTri.a));
    const n1Len = Math.hypot(n1Raw.x, n1Raw.y, n1Raw.z) || 1;
    const n1: Point3D = { x: n1Raw.x / n1Len, y: n1Raw.y / n1Len, z: n1Raw.z / n1Len };
    const d1Const = dot(n1, shellTri.a);
    const penCompAcrossShell = Math.max(
      Math.abs(dot(n1, compTri.a) - d1Const),
      Math.abs(dot(n1, compTri.b) - d1Const),
      Math.abs(dot(n1, compTri.c) - d1Const),
    );
    const penDepth = Math.min(penShellBehindComp, Math.max(0.05, penCompAcrossShell));
    return {
      intersects: true,
      exactCrossing: true,
      distanceMm: 0,
      penetrationMm: Number((clearanceMm + Math.max(0.05, penDepth)).toFixed(4)),
      contactPoint: crossHit.contactPoint,
      escapeAxisWorld: esc,
    };
  }

  if (clearanceMm <= eps) return null;

  // 2. Exact minimum 3D Euclidean distance between non-intersecting triangles (6 vertex-tri + 9 edge-edge)
  const limitSq = (clearanceMm - eps) * (clearanceMm - eps);
  let bestDistSq = Infinity;
  let bestShellPt: Point3D = shellTri.a;
  let bestCompPt: Point3D = compTri.a;

  const checkPair = (ps: Point3D, pc: Point3D) => {
    const dx = ps.x - pc.x;
    const dy = ps.y - pc.y;
    const dz = ps.z - pc.z;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < bestDistSq) {
      bestDistSq = d2;
      bestShellPt = ps;
      bestCompPt = pc;
    }
  };

  const sVerts = [shellTri.a, shellTri.b, shellTri.c];
  const cVerts = [compTri.a, compTri.b, compTri.c];

  for (const sv of sVerts) {
    checkPair(sv, closestPointOnTriangle3D(sv, compTri.a, compTri.b, compTri.c));
  }
  for (const cv of cVerts) {
    checkPair(closestPointOnTriangle3D(cv, shellTri.a, shellTri.b, shellTri.c), cv);
  }
  for (let i = 0; i < 3; i++) {
    const sa = sVerts[i];
    const sb = sVerts[(i + 1) % 3];
    for (let j = 0; j < 3; j++) {
      const ca = cVerts[j];
      const cb = cVerts[(j + 1) % 3];
      const seg = closestPointsSegmentSegment3D(sa, sb, ca, cb);
      if (seg.distSq < bestDistSq) {
        bestDistSq = seg.distSq;
        bestShellPt = seg.c1;
        bestCompPt = seg.c2;
      }
    }
  }

  if (bestDistSq >= limitSq) return null;

  const dist = Math.sqrt(bestDistSq);
  const diff = sub(bestShellPt, bestCompPt);
  const len = Math.hypot(diff.x, diff.y, diff.z);
  const esc: Point3D = len > 1e-6 ? { x: diff.x / len, y: diff.y / len, z: diff.z / len } : { x: 0, y: 0, z: 1 };

  return {
    intersects: true,
    exactCrossing: false,
    distanceMm: Number(dist.toFixed(4)),
    penetrationMm: Number(Math.max(0.01, clearanceMm - dist).toFixed(4)),
    contactPoint: {
      x: (bestShellPt.x + bestCompPt.x) * 0.5,
      y: (bestShellPt.y + bestCompPt.y) * 0.5,
      z: (bestShellPt.z + bestCompPt.z) * 0.5,
    },
    escapeAxisWorld: esc,
  };
}
