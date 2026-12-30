import type { BoardGeometry } from '@eprj-mcad/parser';
import type { TriangleMeshLike } from './bvh.js';
import { checkEdgeConnectors } from './edge-connector.js';
import {
  checkExternalShellCollision,
  checkExternalShellsCollision,
  type ExternalShellCheckOptions,
} from './external-shell.js';
import { checkHeightAndEnvelope } from './height-envelope.js';
import { checkScrewKeepout } from './screw-keepout.js';
import { type CheckReport, DEFAULT_RULE_CONFIG, type RuleConfig } from './types.js';

export * from './types.js';
export * from './standards.js';
export * from './geom2d.js';
export * from './bvh.js';
export * from './sat3d.js';
export * from './screw-keepout.js';
export * from './edge-connector.js';
export * from './height-envelope.js';
export * from './external-shell.js';
export * from './report.js';

export interface ExternalShellInput extends ExternalShellCheckOptions {
  mesh: TriangleMeshLike;
}

export function runMechanicalChecks(
  board: BoardGeometry,
  partialConfig: Partial<RuleConfig> = {},
  externalShell?: ExternalShellInput | ExternalShellInput[],
): CheckReport {
  const config: RuleConfig = {
    ...DEFAULT_RULE_CONFIG,
    ...partialConfig,
  };

  const { keepoutZones, violations: screwViolations } = checkScrewKeepout(board, config);
  const edgeViolations = checkEdgeConnectors(board, config);
  const heightViolations = checkHeightAndEnvelope(board, config);

  let extViolations: CheckReport['violations'] = [];
  let extSummary: CheckReport['externalShell'] | undefined;
  let extShellsSummary: CheckReport['externalShells'] | undefined;

  if (Array.isArray(externalShell)) {
    if (externalShell.length > 0) {
      const multi = checkExternalShellsCollision(board, externalShell);
      extViolations = multi.violations;
      extSummary = multi.combinedSummary;
      extShellsSummary = multi.perShell;
    }
  } else if (externalShell) {
    const single = checkExternalShellCollision(board, externalShell.mesh, externalShell);
    extViolations = single.violations;
    extSummary = single.summary;
    extShellsSummary = [single.summary];
  }

  const violations = [
    ...screwViolations,
    ...edgeViolations,
    ...heightViolations,
    ...extViolations,
  ];
  const errorCount = violations.filter((v) => v.severity === 'error').length;
  const warningCount = violations.filter((v) => v.severity === 'warning').length;
  const infoCount = violations.filter((v) => v.severity === 'info').length;

  let maxHeight = 0;
  let tallestDesignator: string | null = null;
  for (const comp of board.components) {
    if (comp.heightMm > maxHeight) {
      maxHeight = comp.heightMm;
      tallestDesignator = comp.designator;
    }
  }

  const passed = config.strict ? errorCount === 0 && warningCount === 0 : errorCount === 0;

  return {
    projectName: board.projectName,
    boardName: board.boardName,
    sourcePath: board.sourcePath,
    passed,
    config,
    summary: {
      totalComponents: board.components.length,
      totalMountingHoles: board.mountingHoles.length,
      totalEdgeConnectors: board.edgeConnectors.length,
      errorCount,
      warningCount,
      infoCount,
      maxComponentHeightMm: Number(maxHeight.toFixed(3)),
      tallestDesignator,
    },
    keepoutZones,
    ...(extSummary ? { externalShell: extSummary } : {}),
    ...(extShellsSummary ? { externalShells: extShellsSummary } : {}),
    violations,
  };
}
