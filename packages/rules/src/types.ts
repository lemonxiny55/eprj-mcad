import type {
  BoardSide,
  Component3D,
  ComponentModelSource,
  ModelLoadingStats,
  Point2D,
  ScrewSpec,
} from '@eprj-mcad/parser';

export type Severity = 'error' | 'warning' | 'info';

export type RuleId =
  | 'SCREW_KEEPOUT'
  | 'EDGE_CONNECTOR_ALIGNMENT'
  | 'EDGE_CONNECTOR_RECESS'
  | 'EDGE_CONNECTOR_OVERHANG'
  | 'HEIGHT_LIMIT_EXCEEDED'
  | 'COMPONENT_OUTSIDE_BOARD'
  | 'EXTERNAL_SHELL_COLLISION';

export interface RuleConfig {
  /** Max allowed component height on top side (mm). Default: 12.0 */
  maxHeightMm: number;
  /** Max allowed component height on bottom side (mm). Default: 3.0 */
  maxBottomHeightMm: number;
  /** Safety radial clearance added outside screw head diameter (mm). Default: 0.5 */
  screwSafetyMarginMm: number;
  /** Whether to include standard flat washer diameter in screw keepout. Default: false */
  includeWasher: boolean;
  /** Assumed enclosure wall thickness (mm) for plug insertion recess check. Default: 2.0 */
  enclosureWallThicknessMm: number;
  /** Assumed PCB-to-enclosure assembly clearance (mm). Default: 0.4 */
  enclosureClearanceMm: number;
  /** Max allowed angular misalignment between connector mating axis and board edge normal (deg). Default: 10 */
  maxConnectorAngleErrorDeg: number;
  /** Whether warnings cause passed=false in strict mode. Default: false */
  strict: boolean;
}

export const DEFAULT_RULE_CONFIG: RuleConfig = {
  maxHeightMm: 12.0,
  maxBottomHeightMm: 3.0,
  screwSafetyMarginMm: 0.5,
  includeWasher: false,
  enclosureWallThicknessMm: 2.0,
  enclosureClearanceMm: 0.4,
  maxConnectorAngleErrorDeg: 10.0,
  strict: false,
};

export interface HighlightCylinder {
  kind: 'cylinder';
  x: number;
  y: number;
  zMin: number;
  zMax: number;
  radiusMm: number;
  color: string;
}

export interface HighlightBox {
  kind: 'box';
  x: number;
  y: number;
  zMin: number;
  zMax: number;
  widthMm: number;
  depthMm: number;
  angleDeg: number;
  color: string;
}

export type ViolationHighlight = HighlightCylinder | HighlightBox;

export interface Point3D {
  x: number;
  y: number;
  z: number;
}

export interface MechanicalViolation {
  id: string;
  ruleId: RuleId;
  ruleName: string;
  severity: Severity;
  componentId?: string;
  designator?: string;
  holeId?: string;
  holeDesignator?: string;
  shellId?: string;
  shellName?: string;
  side?: BoardSide;
  message: string;
  actualMm?: number;
  limitMm?: number;
  overlapMm?: number;
  maxPenetrationMm?: number;
  collidingTriangleIndices?: number[];
  suggestion: string;
  suggestedDeltaMm?: Point2D;
  focusPoint: Point3D;
  highlight: ViolationHighlight;
}

export interface ExternalShellCollisionSummary {
  shellId?: string;
  shellName: string;
  totalShellTriangles: number;
  collidingTriangleCount: number;
  collidingTriangleIndices: number[];
  collidingItemCount: number;
  clearanceMm: number;
  bvhBuildMs: number;
  queryMs: number;
  collisionMode?: 'two-stage-mesh' | 'obb-only';
  meshRefinedComponents?: number;
}

export interface ComponentCheckSummary {
  designator: string;
  name: string;
  footprint: string;
  side: BoardSide;
  widthMm: number;
  depthMm: number;
  heightMm: number;
  topHeightMm: number;
  bottomProtrusionMm: number;
  sizeSource: Component3D['sizeSource'];
  heightSource: Component3D['heightSource'];
  modelSource: ComponentModelSource;
  model3dTitle?: string;
}

export interface KeepoutZoneSummary {
  holeId: string;
  designator: string;
  spec: ScrewSpec;
  x: number;
  y: number;
  drillDiameterMm: number;
  headDiameterMm: number;
  keepoutRadiusMm: number;
  violated: boolean;
}

export interface CheckSummary {
  totalComponents: number;
  totalMountingHoles: number;
  totalEdgeConnectors: number;
  errorCount: number;
  warningCount: number;
  infoCount: number;
  maxComponentHeightMm: number;
  tallestDesignator: string | null;
}

export interface CheckReport {
  projectName: string;
  boardName: string;
  sourcePath: string;
  passed: boolean;
  config: RuleConfig;
  summary: CheckSummary;
  modelLoadingStats?: ModelLoadingStats;
  components?: ComponentCheckSummary[];
  keepoutZones: KeepoutZoneSummary[];
  externalShell?: ExternalShellCollisionSummary;
  externalShells?: ExternalShellCollisionSummary[];
  violations: MechanicalViolation[];
}
