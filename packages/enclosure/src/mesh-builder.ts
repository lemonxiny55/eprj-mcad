import earcut from 'earcut';
import type { BoardGeometry, Point2D } from '@eprj-mcad/parser';
import {
  distancePointToPolygonEdges,
  isPointStrictlyInside,
  offsetPolygonCCW,
  simplifyCollinearCCW,
} from './polygon-offset.js';
import {
  DEFAULT_ENCLOSURE_CONFIG,
  type EnclosureConfig,
  type EnclosureResult,
  type GeneratedCutoutInfo,
  type GeneratedStandoffInfo,
  type Mesh3D,
  type Triangle3D,
  type Vec3,
} from './types.js';
import { validateMesh } from './stl-exporter.js';

interface EdgeCutoutSpan {
  tStart: number;
  tEnd: number;
  zBottom: number;
  zTop: number;
  openTop: boolean;
  designator: string;
  connectorType: string;
  widthMm: number;
  heightMm: number;
}

interface SubSegment {
  o0: Point2D;
  o1: Point2D;
  i0: Point2D;
  i1: Point2D;
  cutout: { zBottom: number; zTop: number; openTop: boolean } | null;
}

function q(n: number): number {
  return Math.round(n * 1e5) / 1e5;
}

function v3(x: number, y: number, z: number): Vec3 {
  return { x: q(x), y: q(y), z: q(z) };
}

function addQuad(tris: Triangle3D[], a: Vec3, b: Vec3, c: Vec3, d: Vec3): void {
  tris.push({ a, b, c }, { a, b: c, c: d });
}

function lerpPt(a: Point2D, b: Point2D, t: number): Point2D {
  return {
    x: q(a.x + (b.x - a.x) * t),
    y: q(a.y + (b.y - a.y) * t),
  };
}

function getStandoffDims(spec: string, drillMm: number): { outerR: number; pilotR: number } {
  switch (spec) {
    case 'M2':
      return { outerR: 2.5, pilotR: 0.88 };
    case 'M2.5':
      return { outerR: 2.9, pilotR: 1.1 };
    case 'M3':
      return { outerR: 3.3, pilotR: 1.35 };
    case 'M4':
      return { outerR: 4.2, pilotR: 1.8 };
    default:
      return {
        outerR: Math.max(2.4, drillMm * 0.5 + 1.5),
        pilotR: Math.max(0.75, drillMm * 0.5 - 0.25),
      };
  }
}

function mergeAndClampEdgeCutouts(spans: EdgeCutoutSpan[]): EdgeCutoutSpan[] {
  if (spans.length === 0) return [];
  const sorted = [...spans].sort((a, b) => a.tStart - b.tStart);
  const merged: EdgeCutoutSpan[] = [];
  for (const s of sorted) {
    if (s.tEnd - s.tStart < 1e-4) continue;
    const prev = merged[merged.length - 1];
    if (prev && s.tStart <= prev.tEnd + 0.002) {
      prev.tEnd = Math.max(prev.tEnd, s.tEnd);
      prev.zBottom = Math.min(prev.zBottom, s.zBottom);
      prev.zTop = Math.max(prev.zTop, s.zTop);
      prev.openTop = prev.openTop || s.openTop;
    } else {
      merged.push({ ...s });
    }
  }
  return merged;
}

function buildRingPoints(cx: number, cy: number, radius: number, segments: number, ccw: boolean): Point2D[] {
  const pts: Point2D[] = [];
  for (let i = 0; i < segments; i++) {
    const angle = (2 * Math.PI * (ccw ? i : segments - i)) / segments;
    pts.push({
      x: q(cx + Math.cos(angle) * radius),
      y: q(cy + Math.sin(angle) * radius),
    });
  }
  return pts;
}

function splitTrianglesAtRingVertices(
  tris: Triangle3D[],
  ringPts: Point2D[],
  z: number,
): Triangle3D[] {
  const epsDist = 1e-4;
  let current = tris;

  for (let pass = 0; pass < 3; pass++) {
    let changed = false;
    const next: Triangle3D[] = [];

    for (const tri of current) {
      const edges: Array<{ u: Vec3; v: Vec3; opp: Vec3; order: 0 | 1 | 2 }> = [
        { u: tri.a, v: tri.b, opp: tri.c, order: 0 },
        { u: tri.b, v: tri.c, opp: tri.a, order: 1 },
        { u: tri.c, v: tri.a, opp: tri.b, order: 2 },
      ];

      let splitApplied = false;
      for (const e of edges) {
        const dx = e.v.x - e.u.x;
        const dy = e.v.y - e.u.y;
        const lenSq = dx * dx + dy * dy;
        if (lenSq < 1e-8) continue;
        const len = Math.sqrt(lenSq);

        const hits: Array<{ t: number; pt: Vec3 }> = [];
        for (const p of ringPts) {
          const px = p.x - e.u.x;
          const py = p.y - e.u.y;
          const t = (px * dx + py * dy) / lenSq;
          if (t <= 1e-4 || t >= 1 - 1e-4) continue;
          const perp = Math.abs(px * dy - py * dx) / len;
          if (perp <= epsDist) {
            hits.push({ t, pt: v3(p.x, p.y, z) });
          }
        }

        if (hits.length > 0) {
          hits.sort((a, b) => a.t - b.t);
          const chain: Vec3[] = [e.u, ...hits.map((h) => h.pt), e.v];
          for (let k = 0; k < chain.length - 1; k++) {
            const s0 = chain[k];
            const s1 = chain[k + 1];
            if (e.order === 0) next.push({ a: s0, b: s1, c: e.opp });
            else if (e.order === 1) next.push({ a: e.opp, b: s0, c: s1 });
            else next.push({ a: s1, b: e.opp, c: s0 });
          }
          splitApplied = true;
          changed = true;
          break;
        }
      }

      if (!splitApplied) {
        next.push(tri);
      }
    }

    current = next;
    if (!changed) break;
  }

  return current;
}

function triangulateWithHoles(
  outerRing: Point2D[],
  holeRingsCW: Point2D[][],
  z: number,
  faceUp: boolean,
): Triangle3D[] {
  const coords: number[] = [];
  const allPts: Point2D[] = [];
  const holeIndices: number[] = [];

  for (const p of outerRing) {
    coords.push(p.x, p.y);
    allPts.push(p);
  }
  for (const hole of holeRingsCW) {
    holeIndices.push(allPts.length);
    for (const p of hole) {
      coords.push(p.x, p.y);
      allPts.push(p);
    }
  }

  const indices = earcut(coords, holeIndices.length > 0 ? holeIndices : undefined, 2);
  const tris: Triangle3D[] = [];
  for (let i = 0; i < indices.length; i += 3) {
    const p0 = allPts[indices[i]];
    const p1 = allPts[indices[i + 1]];
    const p2 = allPts[indices[i + 2]];
    const a = v3(p0.x, p0.y, z);
    const b = v3(p1.x, p1.y, z);
    const c = v3(p2.x, p2.y, z);
    if (faceUp) {
      tris.push({ a, b, c });
    } else {
      tris.push({ a, b: c, c: b });
    }
  }
  return splitTrianglesAtRingVertices(tris, outerRing, z);
}

/**
 * Generates a strictly watertight 2-manifold 3D-printable bottom enclosure mesh
 * directly from BoardGeometry IR, including perimeter walls, connector cutouts, and hollow screw standoffs.
 */
export function generateEnclosure(
  board: BoardGeometry,
  partialConfig: Partial<EnclosureConfig> = {},
): EnclosureResult {
  const config: EnclosureConfig = {
    ...DEFAULT_ENCLOSURE_CONFIG,
    ...partialConfig,
  };

  const basePoly = simplifyCollinearCCW(board.outline);
  const innerBase = offsetPolygonCCW(basePoly, config.clearanceMm);
  const outerBase = offsetPolygonCCW(basePoly, config.clearanceMm + config.wallThicknessMm);
  const nEdges = basePoly.length;

  const z0 = 0;
  const z1 = q(config.bottomThicknessMm);
  const pcbBottomZ = q(z1 + config.standoffHeightMm);
  const pcbTopZ = q(pcbBottomZ + board.thicknessMm);
  const z4 = q(pcbTopZ + config.wallHeightAbovePcbMm);

  // 1. Project edge connectors onto simplified base polygon edges to build exact wall cutouts
  const cutoutsByEdge = new Map<number, EdgeCutoutSpan[]>();
  const generatedCutouts: GeneratedCutoutInfo[] = [];

  for (const conn of board.edgeConnectors) {
    if (!conn.cutout.requiresWallCutout) continue;
    // Skip severely misaligned connectors (facing inward > 45 deg)
    if (conn.alignmentAngleDeg > 45) continue;

    // Find closest matching edge on simplified basePoly
    let bestEdge = 0;
    let bestDist = Infinity;
    let bestT = 0.5;
    let bestLen = 1;
    let bestNormal: Point2D = { x: 0, y: -1 };

    for (let i = 0; i < nEdges; i++) {
      const a = basePoly[i];
      const b = basePoly[(i + 1) % nEdges];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const lenSq = dx * dx + dy * dy;
      if (lenSq < 1e-8) continue;
      const len = Math.sqrt(lenSq);
      const t = Math.max(0, Math.min(1, ((conn.x - a.x) * dx + (conn.y - a.y) * dy) / lenSq));
      const d = Math.hypot(conn.x - (a.x + t * dx), conn.y - (a.y + t * dy));
      if (d < bestDist) {
        bestDist = d;
        bestEdge = i;
        bestT = t;
        bestLen = len;
        bestNormal = { x: dy / len, y: -dx / len };
      }
    }

    const iA = innerBase[bestEdge];
    const iB = innerBase[(bestEdge + 1) % nEdges];
    const innerEdgeLen = Math.hypot(iB.x - iA.x, iB.y - iA.y);
    if (innerEdgeLen < 3.0) continue;

    const cutW = conn.cutout.widthMm + config.cutoutMarginMm;
    const cutH = conn.cutout.heightMm + config.cutoutMarginMm;
    const halfSpanT = (cutW * 0.5) / innerEdgeLen;
    // Keep at least 1.0mm wall corner margin so wall corners never break
    const cornerMarginT = Math.min(0.18, 1.0 / innerEdgeLen);
    const tStart = Math.max(cornerMarginT, bestT - halfSpanT);
    const tEnd = Math.min(1 - cornerMarginT, bestT + halfSpanT);
    if (tEnd <= tStart + 0.005) continue;

    const isTop = conn.side === 'top';
    const rawZCenter = isTop
      ? pcbTopZ + conn.cutout.centerZOffsetMm
      : pcbBottomZ - conn.cutout.centerZOffsetMm;
    const zBottom = q(Math.max(z1 + 0.6, rawZCenter - cutH * 0.5));
    let zTop = q(Math.min(z4, rawZCenter + cutH * 0.5));
    let openTop = conn.cutout.openTop;
    // If remaining bridge above cutout would be thinner than 1.2mm (fragile for FDM), open cleanly to top rim
    if (openTop || z4 - zTop < 1.2) {
      zTop = z4;
      openTop = true;
    }
    if (zTop <= zBottom + 0.4) continue;

    const span: EdgeCutoutSpan = {
      tStart: q(tStart),
      tEnd: q(tEnd),
      zBottom,
      zTop,
      openTop,
      designator: conn.designator,
      connectorType: conn.connectorType,
      widthMm: Number((innerEdgeLen * (tEnd - tStart)).toFixed(2)),
      heightMm: Number((zTop - zBottom).toFixed(2)),
    };

    const list = cutoutsByEdge.get(bestEdge) ?? [];
    list.push(span);
    cutoutsByEdge.set(bestEdge, list);

    const midPt = lerpPt(iA, iB, (tStart + tEnd) * 0.5);
    generatedCutouts.push({
      designator: conn.designator,
      connectorType: conn.connectorType,
      edgeIndex: bestEdge,
      widthMm: span.widthMm,
      heightMm: span.heightMm,
      zBottomMm: zBottom,
      zTopMm: zTop,
      openTop,
      centerXY: midPt,
      outwardNormal: bestNormal,
    });
  }

  // 2. Build synchronized subdivided outerRing, innerRing, and SubSegments (ZERO T-junctions!)
  const outerRing: Point2D[] = [];
  const innerRing: Point2D[] = [];
  const segments: SubSegment[] = [];
  const zLevelSet = new Set<number>([z1, z4]);

  for (let i = 0; i < nEdges; i++) {
    const oA = outerBase[i];
    const oB = outerBase[(i + 1) % nEdges];
    const iA = innerBase[i];
    const iB = innerBase[(i + 1) % nEdges];
    const spans = mergeAndClampEdgeCutouts(cutoutsByEdge.get(i) ?? []);

    const cuts: number[] = [0];
    for (const s of spans) {
      cuts.push(s.tStart, s.tEnd);
      zLevelSet.add(s.zBottom);
      zLevelSet.add(s.zTop);
    }
    cuts.push(1);

    for (let k = 0; k < cuts.length - 1; k++) {
      const t0 = cuts[k];
      const t1 = cuts[k + 1];
      if (t1 - t0 < 1e-5) continue;

      const so0 = t0 === 0 ? oA : lerpPt(oA, oB, t0);
      const so1 = t1 === 1 ? oB : lerpPt(oA, oB, t1);
      const si0 = t0 === 0 ? iA : lerpPt(iA, iB, t0);
      const si1 = t1 === 1 ? iB : lerpPt(iA, iB, t1);

      const tMid = (t0 + t1) * 0.5;
      const matched = spans.find((s) => tMid > s.tStart && tMid < s.tEnd);

      outerRing.push(so0);
      innerRing.push(si0);
      segments.push({
        o0: so0,
        o1: so1,
        i0: si0,
        i1: si1,
        cutout: matched
          ? { zBottom: matched.zBottom, zTop: matched.zTop, openTop: matched.openTop }
          : null,
      });
    }
  }

  const zInnerLevels = Array.from(zLevelSet).sort((a, b) => a - b);
  const zOuterLevels = [z0, ...zInnerLevels];

  // 3. Plan non-overlapping circular screw standoffs cleanly inside innerRing
  const standoffs: GeneratedStandoffInfo[] = [];
  const standoffHoleRingsCW: Point2D[][] = [];

  for (const hole of board.mountingHoles) {
    if (config.standoffHeightMm < 0.8) continue;
    const pt = { x: q(hole.x), y: q(hole.y) };
    if (!isPointStrictlyInside(pt, innerBase)) continue;

    const wallDist = distancePointToPolygonEdges(pt, innerBase);
    const std = getStandoffDims(hole.spec, hole.drillDiameterMm);
    const outerR = q(Math.min(std.outerR, wallDist - 0.35));
    const pilotR = q(Math.min(std.pilotR, outerR - 0.65));
    if (outerR < 1.3 || pilotR < 0.5) continue;

    // Ensure no overlap with previously placed standoffs
    const overlapsExisting = standoffs.some(
      (s) => Math.hypot(s.x - pt.x, s.y - pt.y) < s.outerRadiusMm + outerR + 0.3,
    );
    if (overlapsExisting) continue;

    standoffs.push({
      designator: hole.designator,
      spec: hole.spec,
      x: pt.x,
      y: pt.y,
      outerRadiusMm: outerR,
      pilotRadiusMm: pilotR,
      topZMm: pcbBottomZ,
    });
    standoffHoleRingsCW.push(buildRingPoints(pt.x, pt.y, outerR, config.standoffSegments, false));
  }

  // 4. Assemble watertight 2-manifold triangles
  const triangles: Triangle3D[] = [];

  // 4a. Bottom exterior face at z0 (facing -Z)
  triangles.push(...triangulateWithHoles(outerRing, [], z0, false));

  // 4b. Inner cavity floor at z1 with standoff base holes cut out (facing +Z)
  triangles.push(...triangulateWithHoles(innerRing, standoffHoleRingsCW, z1, true));

  // 4c. Hollow screw standoffs welded 1-to-1 onto inner floor hole rings
  const segCount = config.standoffSegments;
  for (let sIdx = 0; sIdx < standoffs.length; sIdx++) {
    const st = standoffs[sIdx];
    const outerRingCW = standoffHoleRingsCW[sIdx];
    const innerPilotCW = buildRingPoints(st.x, st.y, st.pilotRadiusMm, segCount, false);
    const blindFloorZ = q(Math.min(pcbBottomZ - 0.6, z1 + 0.6));

    // Outer standoff cylinder wall (z1 -> pcbBottomZ, normal outward)
    // Because outerRingCW is CW, going from k+1 -> k walks CCW around cylinder!
    for (let k = 0; k < segCount; k++) {
      const p0 = outerRingCW[(k + 1) % segCount];
      const p1 = outerRingCW[k];
      addQuad(
        triangles,
        v3(p0.x, p0.y, z1),
        v3(p1.x, p1.y, z1),
        v3(p1.x, p1.y, pcbBottomZ),
        v3(p0.x, p0.y, pcbBottomZ),
      );
    }

    // Standoff top annular ring at pcbBottomZ (normal +Z)
    for (let k = 0; k < segCount; k++) {
      const o0 = outerRingCW[(k + 1) % segCount];
      const o1 = outerRingCW[k];
      const i0 = innerPilotCW[(k + 1) % segCount];
      const i1 = innerPilotCW[k];
      addQuad(
        triangles,
        v3(o0.x, o0.y, pcbBottomZ),
        v3(o1.x, o1.y, pcbBottomZ),
        v3(i1.x, i1.y, pcbBottomZ),
        v3(i0.x, i0.y, pcbBottomZ),
      );
    }

    // Inner pilot bore cylinder wall (blindFloorZ -> pcbBottomZ, normal inward)
    for (let k = 0; k < segCount; k++) {
      const p0 = innerPilotCW[k];
      const p1 = innerPilotCW[(k + 1) % segCount];
      addQuad(
        triangles,
        v3(p0.x, p0.y, blindFloorZ),
        v3(p1.x, p1.y, blindFloorZ),
        v3(p1.x, p1.y, pcbBottomZ),
        v3(p0.x, p0.y, pcbBottomZ),
      );
    }

    // Pilot bore bottom cap at blindFloorZ (normal +Z)
    const center = v3(st.x, st.y, blindFloorZ);
    for (let k = 0; k < segCount; k++) {
      const p0 = innerPilotCW[(k + 1) % segCount];
      const p1 = innerPilotCW[k];
      triangles.push({
        a: center,
        b: v3(p0.x, p0.y, blindFloorZ),
        c: v3(p1.x, p1.y, blindFloorZ),
      });
    }
  }

  // Helper to check if a Z band [za, zb] is cut out on segment idx
  const isBandCut = (seg: SubSegment, za: number, zb: number): boolean => {
    if (!seg.cutout) return false;
    const zMid = (za + zb) * 0.5;
    return zMid > seg.cutout.zBottom && zMid < seg.cutout.zTop;
  };

  // 4d. Perimeter walls, top rims, cutout sills, cutout ceilings, and vertical jambs
  const m = segments.length;
  for (let k = 0; k < m; k++) {
    const seg = segments[k];

    // Outer wall strips (z0 -> z4, normal outward)
    for (let zi = 0; zi < zOuterLevels.length - 1; zi++) {
      const za = zOuterLevels[zi];
      const zb = zOuterLevels[zi + 1];
      if (isBandCut(seg, za, zb)) continue;
      addQuad(
        triangles,
        v3(seg.o0.x, seg.o0.y, za),
        v3(seg.o1.x, seg.o1.y, za),
        v3(seg.o1.x, seg.o1.y, zb),
        v3(seg.o0.x, seg.o0.y, zb),
      );
    }

    // Inner wall strips (z1 -> z4, normal inward)
    for (let zi = 0; zi < zInnerLevels.length - 1; zi++) {
      const za = zInnerLevels[zi];
      const zb = zInnerLevels[zi + 1];
      if (isBandCut(seg, za, zb)) continue;
      addQuad(
        triangles,
        v3(seg.i1.x, seg.i1.y, za),
        v3(seg.i0.x, seg.i0.y, za),
        v3(seg.i0.x, seg.i0.y, zb),
        v3(seg.i1.x, seg.i1.y, zb),
      );
    }

    // Top rim at z4 (normal +Z) unless cutout is open to top rim
    if (!seg.cutout || seg.cutout.zTop < z4 - 1e-5) {
      addQuad(
        triangles,
        v3(seg.o0.x, seg.o0.y, z4),
        v3(seg.o1.x, seg.o1.y, z4),
        v3(seg.i1.x, seg.i1.y, z4),
        v3(seg.i0.x, seg.i0.y, z4),
      );
    }

    // Cutout sill (normal +Z) and optional ceiling (normal -Z)
    if (seg.cutout) {
      const zB = seg.cutout.zBottom;
      addQuad(
        triangles,
        v3(seg.o0.x, seg.o0.y, zB),
        v3(seg.o1.x, seg.o1.y, zB),
        v3(seg.i1.x, seg.i1.y, zB),
        v3(seg.i0.x, seg.i0.y, zB),
      );
      if (seg.cutout.zTop < z4 - 1e-5) {
        const zT = seg.cutout.zTop;
        addQuad(
          triangles,
          v3(seg.o1.x, seg.o1.y, zT),
          v3(seg.o0.x, seg.o0.y, zT),
          v3(seg.i0.x, seg.i0.y, zT),
          v3(seg.i1.x, seg.i1.y, zT),
        );
      }
    }

    // Vertical cutout jambs at junction between segment prev and segment k
    const prev = segments[(k - 1 + m) % m];
    for (let zi = 0; zi < zInnerLevels.length - 1; zi++) {
      const za = zInnerLevels[zi];
      const zb = zInnerLevels[zi + 1];
      const prevCut = isBandCut(prev, za, zb);
      const currCut = isBandCut(seg, za, zb);
      if (prevCut === currCut) continue;

      const oPt = seg.o0;
      const iPt = seg.i0;
      if (!prevCut && currCut) {
        // Wall ends -> cutout opens forward: normal points into cutout (+tangent)
        addQuad(
          triangles,
          v3(oPt.x, oPt.y, zb),
          v3(oPt.x, oPt.y, za),
          v3(iPt.x, iPt.y, za),
          v3(iPt.x, iPt.y, zb),
        );
      } else {
        // Cutout ends -> wall resumes: normal points backward into cutout (-tangent)
        addQuad(
          triangles,
          v3(iPt.x, iPt.y, zb),
          v3(iPt.x, iPt.y, za),
          v3(oPt.x, oPt.y, za),
          v3(oPt.x, oPt.y, zb),
        );
      }
    }
  }

  const mesh: Mesh3D = { triangles };
  const validation = validateMesh(mesh);

  return {
    projectName: board.projectName,
    boardName: board.boardName,
    config,
    pcbBottomZMm: pcbBottomZ,
    pcbTopZMm: pcbTopZ,
    totalHeightMm: z4,
    innerOutline: innerBase,
    outerOutline: outerBase,
    cutouts: generatedCutouts,
    standoffs,
    mesh,
    validation,
  };
}
