import type { BoardGeometry } from '@eprj-mcad/parser';
import { getObbCorners, isPointInsideOrOnPolygon } from './geom2d.js';
import type { MechanicalViolation, RuleConfig } from './types.js';

export function checkHeightAndEnvelope(
  board: BoardGeometry,
  config: RuleConfig,
): MechanicalViolation[] {
  const violations: MechanicalViolation[] = [];
  const edgeConnectorIds = new Set(board.edgeConnectors.map((c) => c.componentId));
  let hSeq = 1;
  let bSeq = 1;

  for (const comp of board.components) {
    const isTop = comp.side === 'top';
    const limitMm = isTop ? config.maxHeightMm : config.maxBottomHeightMm;

    // 1. Cavity height limit check
    if (comp.heightMm > limitMm + 1e-6) {
      const excessMm = Number((comp.heightMm - limitMm).toFixed(3));
      const zMin = isTop ? board.thicknessMm + limitMm : -comp.heightMm;
      const zMax = isTop ? board.thicknessMm + comp.heightMm : -limitMm;
      const recommendedCavity = Number(Math.ceil((comp.heightMm + 1.0) * 2) / 2);

      violations.push({
        id: `HEIGHT-${hSeq++}`,
        ruleId: 'HEIGHT_LIMIT_EXCEEDED',
        ruleName: '内腔限高超标',
        severity: 'error',
        componentId: comp.id,
        designator: comp.designator,
        side: comp.side,
        message: `器件 ${comp.designator} (${comp.footprint}, ${isTop ? '顶层' : '底层'}) 高度 ${comp.heightMm.toFixed(2)}mm 超过外壳内腔限高 ${limitMm.toFixed(2)}mm（超高 ${excessMm.toFixed(2)}mm）`,
        actualMm: comp.heightMm,
        limitMm,
        overlapMm: excessMm,
        suggestion: `更换高度 ≤ ${limitMm.toFixed(1)}mm 的卧式/矮封装器件，或将外壳${isTop ? '上腔' : '下腔'}限高提升至 ≥ ${recommendedCavity.toFixed(1)}mm`,
        focusPoint: {
          x: comp.x,
          y: comp.y,
          z: isTop ? board.thicknessMm + comp.heightMm * 0.8 : -comp.heightMm * 0.8,
        },
        highlight: {
          kind: 'box',
          x: comp.x,
          y: comp.y,
          zMin,
          zMax,
          widthMm: Number((comp.widthMm + 0.5).toFixed(3)),
          depthMm: Number((comp.depthMm + 0.5).toFixed(3)),
          angleDeg: comp.angleDeg,
          color: '#ef4444',
        },
      });
    }

    // 2. Board outline envelope check (for non-edge-connector components)
    if (!edgeConnectorIds.has(comp.id)) {
      const corners = getObbCorners({
        cx: comp.x,
        cy: comp.y,
        width: comp.widthMm,
        depth: comp.depthMm,
        angleDeg: comp.angleDeg,
      });
      const outCorner = corners.find((pt) => !isPointInsideOrOnPolygon(pt, board.outline, 0.2));
      if (outCorner) {
        const zMin = isTop ? board.thicknessMm : -comp.heightMm;
        const zMax = isTop ? board.thicknessMm + comp.heightMm : 0;
        violations.push({
          id: `ENV-${bSeq++}`,
          ruleId: 'COMPONENT_OUTSIDE_BOARD',
          ruleName: '器件超出板框包络',
          severity: 'warning',
          componentId: comp.id,
          designator: comp.designator,
          side: comp.side,
          message: `非板边器件 ${comp.designator} (${comp.footprint}) 包围盒角点 (${outCorner.x.toFixed(2)}, ${outCorner.y.toFixed(2)}) 超出 PCB 板框轮廓，装配时将撞击外壳内壁`,
          suggestion: `将 ${comp.designator} 向板框内部回退，确保封装边界距板边 ≥ 0.5mm`,
          focusPoint: { x: comp.x, y: comp.y, z: board.thicknessMm + comp.heightMm * 0.5 },
          highlight: {
            kind: 'box',
            x: comp.x,
            y: comp.y,
            zMin,
            zMax: zMax + 0.4,
            widthMm: comp.widthMm + 0.4,
            depthMm: comp.depthMm + 0.4,
            angleDeg: comp.angleDeg,
            color: '#f59e0b',
          },
        });
      }
    }
  }

  return violations;
}
