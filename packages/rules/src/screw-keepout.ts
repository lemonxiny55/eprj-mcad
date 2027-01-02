import { getComponentWorldBodyCenter, type BoardGeometry } from '@eprj-mcad/parser';
import { testCircleVsObb } from './geom2d.js';
import { getScrewDimensions } from './standards.js';
import type { KeepoutZoneSummary, MechanicalViolation, RuleConfig } from './types.js';

export function checkScrewKeepout(
  board: BoardGeometry,
  config: RuleConfig,
): { keepoutZones: KeepoutZoneSummary[]; violations: MechanicalViolation[] } {
  const keepoutZones: KeepoutZoneSummary[] = [];
  const violations: MechanicalViolation[] = [];
  let seq = 1;

  for (const hole of board.mountingHoles) {
    const std = getScrewDimensions(hole.spec, hole.drillDiameterMm);
    const effectiveDiameter = config.includeWasher ? std.washerDiameterMm : std.headDiameterMm;
    const keepoutRadiusMm = Number((effectiveDiameter * 0.5 + config.screwSafetyMarginMm).toFixed(3));
    let holeViolated = false;

    for (const comp of board.components) {
      const bodyCenter = getComponentWorldBodyCenter(comp);
      const collision = testCircleVsObb(
        { x: hole.x, y: hole.y },
        keepoutRadiusMm,
        {
          cx: bodyCenter.x,
          cy: bodyCenter.y,
          width: comp.widthMm,
          depth: comp.depthMm,
          angleDeg: comp.angleDeg,
        },
        0.1,
      );

      if (!collision.collides) continue;
      holeViolated = true;

      const isTop = comp.side === 'top';
      const zMin = isTop ? board.thicknessMm : -Math.max(comp.heightMm, 2.5);
      const zMax = isTop ? board.thicknessMm + Math.max(comp.heightMm + 1.2, 3.0) : 0;

      const dxStr = `${collision.escapeVectorMm.x >= 0 ? '+' : ''}${collision.escapeVectorMm.x.toFixed(2)}`;
      const dyStr = `${collision.escapeVectorMm.y >= 0 ? '+' : ''}${collision.escapeVectorMm.y.toFixed(2)}`;

      violations.push({
        id: `SCREW-${seq++}`,
        ruleId: 'SCREW_KEEPOUT',
        ruleName: '螺帽禁布区干涉',
        severity: 'error',
        componentId: comp.id,
        designator: comp.designator,
        holeId: hole.id,
        holeDesignator: hole.designator,
        side: comp.side,
        message: `器件 ${comp.designator} (${comp.footprint}) 侵入 ${hole.spec} 定位孔 ${hole.designator} 螺帽禁布圆（当前边界距孔心 ${collision.distanceToObbMm.toFixed(2)}mm < 禁布半径 ${keepoutRadiusMm.toFixed(2)}mm，侵入 ${collision.overlapMm.toFixed(2)}mm）`,
        actualMm: collision.distanceToObbMm,
        limitMm: keepoutRadiusMm,
        overlapMm: collision.overlapMm,
        suggestion: `将 ${comp.designator} 至少平移 (${dxStr}, ${dyStr}) mm（最小避让距离 ${collision.minMoveMm.toFixed(2)}mm）`,
        suggestedDeltaMm: collision.escapeVectorMm,
        focusPoint: {
          x: Number(((hole.x + comp.x) * 0.5).toFixed(3)),
          y: Number(((hole.y + comp.y) * 0.5).toFixed(3)),
          z: Number((board.thicknessMm + comp.heightMm * 0.5).toFixed(3)),
        },
        highlight: {
          kind: 'cylinder',
          x: hole.x,
          y: hole.y,
          zMin,
          zMax,
          radiusMm: keepoutRadiusMm,
          color: '#ef4444',
        },
      });
    }

    keepoutZones.push({
      holeId: hole.id,
      designator: hole.designator,
      spec: hole.spec,
      x: hole.x,
      y: hole.y,
      drillDiameterMm: hole.drillDiameterMm,
      headDiameterMm: effectiveDiameter,
      keepoutRadiusMm,
      violated: holeViolated,
    });
  }

  return { keepoutZones, violations };
}
