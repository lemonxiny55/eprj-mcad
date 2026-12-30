import type { BoardGeometry } from '@eprj-mcad/parser';
import { type Aabb3D, TriangleBvh, type TriangleMeshLike } from './bvh.js';
import { obb3dToWorldAabb, testTriangleVsObb3D, testTriangleVsPcbSlab, type Obb3D } from './sat3d.js';
import type { ExternalShellCollisionSummary, MechanicalViolation, Point3D } from './types.js';

export interface ExternalShellCheckOptions {
  /** Extra 3D safety clearance around component OBBs (mm). Default: 0.2 */
  clearanceMm?: number;
  /** Whether to also test PCB substrate slab vs external shell mesh. Default: true */
  checkPcbBoard?: boolean;
  /** Optional unique shell ID for multi-STL tracking. */
  shellId?: string;
  /** Optional display label for the imported STL file. */
  shellName?: string;
  /** Starting sequence number for violation IDs (EXT-<n>). Default: 1 */
  idStartSeq?: number;
}

export interface ExternalShellCheckOutput {
  violations: MechanicalViolation[];
  summary: ExternalShellCollisionSummary;
}

function formatEscapeHint(dir: Point3D, depthMm: number): string {
  const recMove = Number((depthMm + 0.3).toFixed(2));
  const ax = Math.abs(dir.x);
  const ay = Math.abs(dir.y);
  const az = Math.abs(dir.z);
  if (az >= ax && az >= ay) {
    return dir.z >= 0
      ? `将外部外壳沿 +Z 抬高至少 ${recMove}mm，或削薄外壳内顶/内部加强筋至少 ${recMove}mm`
      : `将外部外壳沿 -Z 下移至少 ${recMove}mm，或下移底面器件/避让底壳凸台`;
  }
  if (ax >= ay) {
    return `将外部外壳沿 ${dir.x >= 0 ? '+X' : '-X'} 微调至少 ${recMove}mm，或在侧壁对应位置增加让位槽`;
  }
  return `将外部外壳沿 ${dir.y >= 0 ? '+Y' : '-Y'} 微调至少 ${recMove}mm，或在侧壁对应位置增加让位槽`;
}

/**
 * Exact 3D Triangle-vs-OBB (13-axis SAT) + BVH-accelerated collision detection
 * between a PCB assembly (all top/bottom components + PCB substrate) and an imported external STL shell.
 */
export function checkExternalShellCollision(
  board: BoardGeometry,
  shellMesh: TriangleMeshLike,
  options: ExternalShellCheckOptions = {},
): ExternalShellCheckOutput {
  const clearanceMm = options.clearanceMm ?? 0.2;
  const checkPcbBoard = options.checkPcbBoard ?? true;

  const t0 = performance.now();
  const bvh = new TriangleBvh(shellMesh);
  const tBvh = performance.now();

  const violations: MechanicalViolation[] = [];
  const globalHitTriSet = new Set<number>();
  let seq = options.idStartSeq ?? 1;
  const shellName = options.shellName ?? 'external.stl';

  // 1. Test every component 3D OBB against BVH-pruned triangles via exact 13-axis SAT
  for (const comp of board.components) {
    const isTop = comp.side === 'top';
    // Inset slightly from PCB copper surface (0.08mm) so PCB-seating features don't false-hit pads,
    // and expand outward faces by clearanceMm.
    const zMin = isTop ? board.thicknessMm + 0.08 : -comp.heightMm - clearanceMm;
    const zMax = isTop ? board.thicknessMm + comp.heightMm + clearanceMm : -0.08;
    if (zMax <= zMin + 0.05) continue;

    const obb: Obb3D = {
      cx: comp.x,
      cy: comp.y,
      cz: (zMin + zMax) * 0.5,
      hx: comp.widthMm * 0.5 + clearanceMm,
      hy: comp.depthMm * 0.5 + clearanceMm,
      hz: (zMax - zMin) * 0.5,
      angleDeg: comp.angleDeg,
    };

    const queryBox = obb3dToWorldAabb(obb);
    const candidates = bvh.queryAabb(queryBox);
    if (candidates.length === 0) continue;

    const hitIndices: number[] = [];
    let maxPen = 0;
    let sumX = 0;
    let sumY = 0;
    let sumZ = 0;
    let escSumX = 0;
    let escSumY = 0;
    let escSumZ = 0;

    for (const triIdx of candidates) {
      const hit = testTriangleVsObb3D(shellMesh.triangles[triIdx], obb);
      if (!hit) continue;
      hitIndices.push(triIdx);
      globalHitTriSet.add(triIdx);
      if (hit.penetrationMm > maxPen) {
        maxPen = hit.penetrationMm;
      }
      sumX += hit.contactPoint.x;
      sumY += hit.contactPoint.y;
      sumZ += hit.contactPoint.z;
      escSumX += hit.escapeAxisWorld.x * hit.penetrationMm;
      escSumY += hit.escapeAxisWorld.y * hit.penetrationMm;
      escSumZ += hit.escapeAxisWorld.z * hit.penetrationMm;
    }

    if (hitIndices.length === 0) continue;

    hitIndices.sort((a, b) => a - b);
    const inv = 1 / hitIndices.length;
    const focusPoint: Point3D = {
      x: Number((sumX * inv).toFixed(3)),
      y: Number((sumY * inv).toFixed(3)),
      z: Number((sumZ * inv).toFixed(3)),
    };

    const escLen = Math.hypot(escSumX, escSumY, escSumZ);
    const escapeDir: Point3D =
      escLen > 1e-6
        ? { x: escSumX / escLen, y: escSumY / escLen, z: escSumZ / escLen }
        : { x: 0, y: 0, z: isTop ? 1 : -1 };

    const maxPenRounded = Number(maxPen.toFixed(2));
    const shellLabel = options.shellName ? ` (${options.shellName})` : '';

    violations.push({
      id: `EXT-${seq++}`,
      ruleId: 'EXTERNAL_SHELL_COLLISION',
      ruleName: '外部外壳 3D 装配干涉',
      severity: 'error',
      componentId: comp.id,
      designator: comp.designator,
      ...(options.shellId ? { shellId: options.shellId } : {}),
      shellName,
      side: comp.side,
      message: `器件 ${comp.designator} (${comp.footprint}, 高度 ${comp.heightMm.toFixed(2)}mm) 与外部外壳${shellLabel} 发生 3D 穿模干涉（命中 ${hitIndices.length} 个三角面，估算最大侵入深度 ${maxPenRounded.toFixed(2)}mm，含 ${clearanceMm}mm 安全余量）`,
      actualMm: maxPenRounded,
      limitMm: clearanceMm,
      overlapMm: maxPenRounded,
      maxPenetrationMm: maxPenRounded,
      collidingTriangleIndices: hitIndices,
      suggestion: formatEscapeHint(escapeDir, maxPenRounded),
      suggestedDeltaMm: {
        x: Number((escapeDir.x * (maxPenRounded + 0.3)).toFixed(2)),
        y: Number((escapeDir.y * (maxPenRounded + 0.3)).toFixed(2)),
      },
      focusPoint,
      highlight: {
        kind: 'box',
        x: comp.x,
        y: comp.y,
        zMin,
        zMax,
        widthMm: Number((comp.widthMm + clearanceMm * 2).toFixed(3)),
        depthMm: Number((comp.depthMm + clearanceMm * 2).toFixed(3)),
        angleDeg: comp.angleDeg,
        color: '#ef4444',
      },
    });
  }

  // 2. Test PCB substrate slab against external shell mesh (excluding z=0 seating plane & drill holes)
  if (checkPcbBoard && board.thicknessMm >= 0.4) {
    const zMin = 0.2;
    const zMax = Math.max(zMin + 0.1, board.thicknessMm - 0.1);
    const pcbAabb: Aabb3D = {
      minX: board.bounds.minX,
      maxX: board.bounds.maxX,
      minY: board.bounds.minY,
      maxY: board.bounds.maxY,
      minZ: zMin,
      maxZ: zMax,
    };

    const candidates = bvh.queryAabb(pcbAabb);
    const pcbHits: number[] = [];
    let maxPen = 0;
    let sx = 0;
    let sy = 0;
    let sz = 0;

    for (const triIdx of candidates) {
      const hit = testTriangleVsPcbSlab(
        shellMesh.triangles[triIdx],
        board.outline,
        zMin,
        zMax,
        board.mountingHoles,
      );
      if (!hit) continue;
      pcbHits.push(triIdx);
      globalHitTriSet.add(triIdx);
      if (hit.penetrationMm > maxPen) maxPen = hit.penetrationMm;
      sx += hit.contactPoint.x;
      sy += hit.contactPoint.y;
      sz += hit.contactPoint.z;
    }

    if (pcbHits.length > 0) {
      pcbHits.sort((a, b) => a - b);
      const focusPoint: Point3D = {
        x: Number((sx / pcbHits.length).toFixed(3)),
        y: Number((sy / pcbHits.length).toFixed(3)),
        z: Number((sz / pcbHits.length).toFixed(3)),
      };
      const penRounded = Number(maxPen.toFixed(2));
      const shellLabel = options.shellName ? ` (${options.shellName})` : '';
      violations.push({
        id: `EXT-${seq++}`,
        ruleId: 'EXTERNAL_SHELL_COLLISION',
        ruleName: '外部外壳 3D 装配干涉',
        severity: 'error',
        designator: 'PCB_BOARD',
        ...(options.shellId ? { shellId: options.shellId } : {}),
        shellName,
        message: `PCB 基板实体与外部外壳${shellLabel} 发生 3D 干涉（命中 ${pcbHits.length} 个三角面，估算侵入深度 ${penRounded.toFixed(2)}mm），请检查外壳内腔尺寸、偏移对齐或旋转方向`,
        actualMm: penRounded,
        limitMm: 0,
        overlapMm: penRounded,
        maxPenetrationMm: penRounded,
        collidingTriangleIndices: pcbHits,
        suggestion: `微调外壳 X/Y/Z 偏移或旋转角度使板框完全落入外壳内腔，或扩大外壳内腔壁距`,
        focusPoint,
        highlight: {
          kind: 'box',
          x: focusPoint.x,
          y: focusPoint.y,
          zMin: 0,
          zMax: board.thicknessMm,
          widthMm: 4.0,
          depthMm: 4.0,
          angleDeg: 0,
          color: '#ef4444',
        },
      });
    }
  }

  const tEnd = performance.now();
  const collidingTriangleIndices = Array.from(globalHitTriSet).sort((a, b) => a - b);

  return {
    violations,
    summary: {
      ...(options.shellId ? { shellId: options.shellId } : {}),
      shellName,
      totalShellTriangles: shellMesh.triangles.length,
      collidingTriangleCount: collidingTriangleIndices.length,
      collidingTriangleIndices,
      collidingItemCount: violations.length,
      clearanceMm,
      bvhBuildMs: Number((tBvh - t0).toFixed(2)),
      queryMs: Number((tEnd - tBvh).toFixed(2)),
    },
  };
}

export interface MultiExternalShellInput extends ExternalShellCheckOptions {
  mesh: TriangleMeshLike;
}

/**
 * Jointly runs BVH + 13-axis SAT collision checks across multiple visible external STL shells,
 * returning combined violations (each tagged with shellId/shellName) and per-shell summaries.
 */
export function checkExternalShellsCollision(
  board: BoardGeometry,
  shells: MultiExternalShellInput[],
): {
  violations: MechanicalViolation[];
  perShell: ExternalShellCollisionSummary[];
  combinedSummary: ExternalShellCollisionSummary;
} {
  const allViolations: MechanicalViolation[] = [];
  const perShell: ExternalShellCollisionSummary[] = [];
  let nextSeq = 1;
  let totalTris = 0;
  let totalHitTris = 0;
  let totalBvhMs = 0;
  let totalQueryMs = 0;

  for (const s of shells) {
    const res = checkExternalShellCollision(board, s.mesh, { ...s, idStartSeq: nextSeq });
    nextSeq += res.violations.length;
    allViolations.push(...res.violations);
    perShell.push(res.summary);
    totalTris += res.summary.totalShellTriangles;
    totalHitTris += res.summary.collidingTriangleCount;
    totalBvhMs += res.summary.bvhBuildMs;
    totalQueryMs += res.summary.queryMs;
  }

  const combinedSummary: ExternalShellCollisionSummary =
    perShell.length === 1
      ? perShell[0]
      : {
          shellName: perShell.map((s) => s.shellName).join(' + ') || 'none',
          totalShellTriangles: totalTris,
          collidingTriangleCount: totalHitTris,
          collidingTriangleIndices: perShell.length === 1 ? perShell[0].collidingTriangleIndices : [],
          collidingItemCount: allViolations.length,
          clearanceMm: shells[0]?.clearanceMm ?? 0.2,
          bvhBuildMs: Number(totalBvhMs.toFixed(2)),
          queryMs: Number(totalQueryMs.toFixed(2)),
        };

  return { violations: allViolations, perShell, combinedSummary };
}
