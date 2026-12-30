import type { BoardGeometry } from '@eprj-mcad/parser';
import type { MechanicalViolation, RuleConfig } from './types.js';

export function checkEdgeConnectors(
  board: BoardGeometry,
  config: RuleConfig,
): MechanicalViolation[] {
  const violations: MechanicalViolation[] = [];
  let seq = 1;

  for (const conn of board.edgeConnectors) {
    const isTop = conn.side === 'top';
    const zMin = isTop ? board.thicknessMm : -conn.heightMm;
    const zMax = isTop ? board.thicknessMm + conn.heightMm : 0;

    // 1. Mating normal alignment against nearest board edge outward normal
    if (conn.alignmentAngleDeg > config.maxConnectorAngleErrorDeg) {
      violations.push({
        id: `EDGE-ALIGN-${seq++}`,
        ruleId: 'EDGE_CONNECTOR_ALIGNMENT',
        ruleName: '板边接口朝向错位',
        severity: 'error',
        componentId: conn.componentId,
        designator: conn.designator,
        side: conn.side,
        message: `板边接口 ${conn.designator} (${conn.footprint}) 对插法向与最近板边外法向夹角为 ${conn.alignmentAngleDeg.toFixed(1)}°（允许上限 ${config.maxConnectorAngleErrorDeg}°），存在插头朝内/斜插干涉外壳风险`,
        actualMm: conn.alignmentAngleDeg,
        limitMm: config.maxConnectorAngleErrorDeg,
        suggestion: `旋转 ${conn.designator} 使其对插面法向与板边外法向 (${conn.nearestEdge.outwardNormal.x.toFixed(2)}, ${conn.nearestEdge.outwardNormal.y.toFixed(2)}) 对齐`,
        focusPoint: { x: conn.x, y: conn.y, z: board.thicknessMm + conn.heightMm * 0.5 },
        highlight: {
          kind: 'box',
          x: conn.x,
          y: conn.y,
          zMin,
          zMax: zMax + 0.5,
          widthMm: conn.widthMm + 1.0,
          depthMm: conn.bodyDepthMm + 1.0,
          angleDeg: conn.angleDeg,
          color: '#ef4444',
        },
      });
      continue;
    }

    // 2. Check recess depth / plug insertion clearance through enclosure outer wall
    const wallReachMm = config.enclosureClearanceMm + config.enclosureWallThicknessMm;
    const effectiveRecessMm = Number((wallReachMm - conn.protrusionMm).toFixed(3));
    const maxAllowedRecessMm = conn.cutout.plugClearanceDepthMm;

    if (
      conn.protrusionMm < conn.cutout.minProtrusionMm ||
      effectiveRecessMm > maxAllowedRecessMm
    ) {
      const targetProtrusion = Math.max(
        conn.cutout.minProtrusionMm,
        wallReachMm - maxAllowedRecessMm + 0.4,
      );
      const shiftMm = Number((targetProtrusion - conn.protrusionMm).toFixed(2));
      const delta = {
        x: Number((conn.nearestEdge.outwardNormal.x * shiftMm).toFixed(3)),
        y: Number((conn.nearestEdge.outwardNormal.y * shiftMm).toFixed(3)),
      };
      const dxStr = `${delta.x >= 0 ? '+' : ''}${delta.x.toFixed(2)}`;
      const dyStr = `${delta.y >= 0 ? '+' : ''}${delta.y.toFixed(2)}`;

      violations.push({
        id: `EDGE-RECESS-${seq++}`,
        ruleId: 'EDGE_CONNECTOR_RECESS',
        ruleName: '板边接口内缩顶壳风险',
        severity: 'error',
        componentId: conn.componentId,
        designator: conn.designator,
        side: conn.side,
        message: `接口 ${conn.designator} (${conn.footprint}) 外探量仅 ${conn.protrusionMm.toFixed(2)}mm（要求 ≥ ${conn.cutout.minProtrusionMm.toFixed(2)}mm），叠加 ${config.enclosureWallThicknessMm}mm 壁厚 + ${config.enclosureClearanceMm}mm 间隙后接口距壳外表面缩进 ${effectiveRecessMm.toFixed(2)}mm（插头容忍深度 ${maxAllowedRecessMm.toFixed(2)}mm），插头会顶壳插不到底`,
        actualMm: conn.protrusionMm,
        limitMm: Number(targetProtrusion.toFixed(2)),
        overlapMm: Number(Math.max(0, targetProtrusion - conn.protrusionMm).toFixed(3)),
        suggestion: `将 ${conn.designator} 沿板边外法向平移 (${dxStr}, ${dyStr}) mm（外移 ${shiftMm.toFixed(2)}mm）或局部削薄接口区外壳壁厚`,
        suggestedDeltaMm: delta,
        focusPoint: { x: conn.x, y: conn.y, z: board.thicknessMm + conn.heightMm * 0.5 },
        highlight: {
          kind: 'box',
          x: conn.x + conn.matingDirection.x * (conn.bodyDepthMm * 0.5 + 1.0),
          y: conn.y + conn.matingDirection.y * (conn.bodyDepthMm * 0.5 + 1.0),
          zMin,
          zMax: zMax + 0.6,
          widthMm: conn.cutout.widthMm,
          depthMm: Math.max(2.5, effectiveRecessMm),
          angleDeg: conn.angleDeg,
          color: '#ef4444',
        },
      });
    } else if (conn.protrusionMm > conn.cutout.maxProtrusionMm) {
      const pullIn = Number((conn.protrusionMm - conn.cutout.maxProtrusionMm).toFixed(2));
      const delta = {
        x: Number((-conn.nearestEdge.outwardNormal.x * pullIn).toFixed(3)),
        y: Number((-conn.nearestEdge.outwardNormal.y * pullIn).toFixed(3)),
      };
      violations.push({
        id: `EDGE-OVERHANG-${seq++}`,
        ruleId: 'EDGE_CONNECTOR_OVERHANG',
        ruleName: '板边接口外探过长',
        severity: 'warning',
        componentId: conn.componentId,
        designator: conn.designator,
        side: conn.side,
        message: `接口 ${conn.designator} (${conn.footprint}) 外探 ${conn.protrusionMm.toFixed(2)}mm 超过建议上限 ${conn.cutout.maxProtrusionMm.toFixed(2)}mm，存在受外力折断或超出外壳外观包络风险`,
        actualMm: conn.protrusionMm,
        limitMm: conn.cutout.maxProtrusionMm,
        overlapMm: pullIn,
        suggestion: `将 ${conn.designator} 向板内回缩 ${pullIn.toFixed(2)}mm（位移 (${delta.x.toFixed(2)}, ${delta.y.toFixed(2)}) mm）`,
        suggestedDeltaMm: delta,
        focusPoint: { x: conn.x, y: conn.y, z: board.thicknessMm + conn.heightMm * 0.5 },
        highlight: {
          kind: 'box',
          x: conn.x + conn.matingDirection.x * (conn.bodyDepthMm * 0.5),
          y: conn.y + conn.matingDirection.y * (conn.bodyDepthMm * 0.5),
          zMin,
          zMax: zMax + 0.4,
          widthMm: conn.cutout.widthMm,
          depthMm: Math.max(1.5, pullIn),
          angleDeg: conn.angleDeg,
          color: '#f59e0b',
        },
      });
    }
  }

  return violations;
}
