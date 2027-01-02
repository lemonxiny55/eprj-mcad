import { getComponentWorldBodyCenter, type BoardGeometry } from '@eprj-mcad/parser';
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
    const bodyCenter = getComponentWorldBodyCenter(comp);
    const topHeight = comp.topHeightMm ?? (isTop ? comp.heightMm : 0);
    const bottomProtrusion = comp.bottomProtrusionMm ?? (isTop ? 0 : comp.heightMm);

    // 1a. Top cavity height limit check (includes top components and any bottom through-hole pins protruding above top)
    if (topHeight > config.maxHeightMm + 1e-6) {
      const excessMm = Number((topHeight - config.maxHeightMm).toFixed(3));
      const zMin = board.thicknessMm + config.maxHeightMm;
      const zMax = board.thicknessMm + topHeight;
      const recommendedCavity = Number((Math.ceil((topHeight + 1.0) * 2) / 2).toFixed(1));
      const srcNote = comp.heightSource === '3d-model' ? ', 3D实模' : '';

      violations.push({
        id: `HEIGHT-${hSeq++}`,
        ruleId: 'HEIGHT_LIMIT_EXCEEDED',
        ruleName: '内腔限高超标',
        severity: 'error',
        componentId: comp.id,
        designator: comp.designator,
        side: 'top',
        message: `器件 ${comp.designator} (${comp.footprint}, 顶层${srcNote}) 高度 ${topHeight.toFixed(2)}mm 超过外壳内腔限高 ${config.maxHeightMm.toFixed(2)}mm（超高 ${excessMm.toFixed(2)}mm）`,
        actualMm: topHeight,
        limitMm: config.maxHeightMm,
        overlapMm: excessMm,
        suggestion: `更换高度 ≤ ${config.maxHeightMm.toFixed(1)}mm 的卧式/矮封装器件，或将外壳上腔限高提升至 ≥ ${recommendedCavity.toFixed(1)}mm`,
        focusPoint: {
          x: bodyCenter.x,
          y: bodyCenter.y,
          z: board.thicknessMm + topHeight * 0.8,
        },
        highlight: {
          kind: 'box',
          x: bodyCenter.x,
          y: bodyCenter.y,
          zMin,
          zMax,
          widthMm: Number((comp.widthMm + 0.5).toFixed(3)),
          depthMm: Number((comp.depthMm + 0.5).toFixed(3)),
          angleDeg: comp.angleDeg,
          color: '#ef4444',
        },
      });
    }

    // 1b. Bottom cavity clearance check (includes bottom components AND top through-hole pin protrusion below PCB bottom)
    if (bottomProtrusion > config.maxBottomHeightMm + 1e-6) {
      const excessMm = Number((bottomProtrusion - config.maxBottomHeightMm).toFixed(3));
      const zMin = -bottomProtrusion;
      const zMax = -config.maxBottomHeightMm;
      const recommendedCavity = Number((Math.ceil((bottomProtrusion + 0.5) * 2) / 2).toFixed(1));
      const roleDesc = isTop ? '通孔引脚穿板底面下探' : '底层器件高度';

      violations.push({
        id: `HEIGHT-${hSeq++}`,
        ruleId: 'HEIGHT_LIMIT_EXCEEDED',
        ruleName: '底腔限高超标',
        severity: 'error',
        componentId: comp.id,
        designator: comp.designator,
        side: 'bottom',
        message: `器件 ${comp.designator} (${comp.footprint}) ${roleDesc} ${bottomProtrusion.toFixed(2)}mm 超过底壳下腔限高 ${config.maxBottomHeightMm.toFixed(2)}mm（超出 ${excessMm.toFixed(2)}mm）`,
        actualMm: bottomProtrusion,
        limitMm: config.maxBottomHeightMm,
        overlapMm: excessMm,
        suggestion: `将底壳螺丝柱/下腔净空提升至 ≥ ${recommendedCavity.toFixed(1)}mm，或修剪/更换短引脚器件`,
        focusPoint: {
          x: bodyCenter.x,
          y: bodyCenter.y,
          z: -bottomProtrusion * 0.8,
        },
        highlight: {
          kind: 'box',
          x: bodyCenter.x,
          y: bodyCenter.y,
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
        cx: bodyCenter.x,
        cy: bodyCenter.y,
        width: comp.widthMm,
        depth: comp.depthMm,
        angleDeg: comp.angleDeg,
      });
      const outCorner = corners.find((pt) => !isPointInsideOrOnPolygon(pt, board.outline, 0.2));
      if (outCorner) {
        const zMin = isTop ? board.thicknessMm : -bottomProtrusion;
        const zMax = isTop ? board.thicknessMm + topHeight : 0;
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
          focusPoint: { x: bodyCenter.x, y: bodyCenter.y, z: board.thicknessMm + topHeight * 0.5 },
          highlight: {
            kind: 'box',
            x: bodyCenter.x,
            y: bodyCenter.y,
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
