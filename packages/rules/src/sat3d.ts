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
