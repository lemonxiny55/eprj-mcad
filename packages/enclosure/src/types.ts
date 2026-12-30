import type { Point2D, ScrewSpec } from '@eprj-mcad/parser';

export interface EnclosureConfig {
  /** Outer shell wall thickness (mm). Default: 2.0 */
  wallThicknessMm: number;
  /** Bottom plate thickness (mm). Default: 2.0 */
  bottomThicknessMm: number;
  /** Radial assembly clearance between PCB outline and inner wall (mm). Default: 0.4 */
  clearanceMm: number;
  /** Height of screw standoffs beneath PCB bottom surface (mm). Default: 3.0 */
  standoffHeightMm: number;
  /** Inner wall height ABOVE PCB top surface (mm). Default: 10.0 (or auto-fitted to max connector + margin) */
  wallHeightAbovePcbMm: number;
  /** Extra margin added around each edge connector cutout (mm). Default: 0.6 */
  cutoutMarginMm: number;
  /** Number of segments for circular screw standoffs. Default: 24 */
  standoffSegments: number;
}

export const DEFAULT_ENCLOSURE_CONFIG: EnclosureConfig = {
  wallThicknessMm: 2.0,
  bottomThicknessMm: 2.0,
  clearanceMm: 0.4,
  standoffHeightMm: 3.0,
  wallHeightAbovePcbMm: 10.0,
  cutoutMarginMm: 0.6,
  standoffSegments: 24,
};

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Triangle3D {
  a: Vec3;
  b: Vec3;
  c: Vec3;
}

export interface Mesh3D {
  triangles: Triangle3D[];
}

export interface MeshValidationReport {
  valid: boolean;
  triangleCount: number;
  degenerateCount: number;
  nanCount: number;
  boundaryEdgeCount: number;
  nonManifoldEdgeCount: number;
  watertight: boolean;
  signedVolumeMm3: number;
  bounds: {
    minX: number;
    minY: number;
    minZ: number;
    maxX: number;
    maxY: number;
    maxZ: number;
    sizeX: number;
    sizeY: number;
    sizeZ: number;
  };
  errors: string[];
}

export interface GeneratedCutoutInfo {
  designator: string;
  connectorType: string;
  edgeIndex: number;
  widthMm: number;
  heightMm: number;
  zBottomMm: number;
  zTopMm: number;
  openTop: boolean;
  centerXY: Point2D;
  outwardNormal: Point2D;
}

export interface GeneratedStandoffInfo {
  designator: string;
  spec: ScrewSpec;
  x: number;
  y: number;
  outerRadiusMm: number;
  pilotRadiusMm: number;
  topZMm: number;
}

export interface EnclosureResult {
  projectName: string;
  boardName: string;
  config: EnclosureConfig;
  /** Z coordinate of PCB bottom surface in enclosure print-bed coordinates (z=0 is bottom face). */
  pcbBottomZMm: number;
  /** Z coordinate of PCB top surface in enclosure print-bed coordinates. */
  pcbTopZMm: number;
  /** Total outer height of enclosure (mm). */
  totalHeightMm: number;
  innerOutline: Point2D[];
  outerOutline: Point2D[];
  cutouts: GeneratedCutoutInfo[];
  standoffs: GeneratedStandoffInfo[];
  mesh: Mesh3D;
  validation: MeshValidationReport;
}
