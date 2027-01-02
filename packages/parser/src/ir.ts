export interface Point2D {
  x: number;
  y: number;
}

export interface BoundingBox2D {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

export interface BoundingBox3D {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export type BoardSide = 'top' | 'bottom';

export type ScrewSpec = 'M2' | 'M2.5' | 'M3' | 'M4' | 'CUSTOM';

export interface MountingHole {
  id: string;
  designator: string;
  x: number;
  y: number;
  drillDiameterMm: number;
  padDiameterMm: number;
  plated: boolean;
  spec: ScrewSpec;
  source: 'pad' | 'boss' | 'component';
}

export type ComponentCategory =
  | 'passive'
  | 'ic'
  | 'connector'
  | 'switch'
  | 'electrolytic'
  | 'inductor'
  | 'module'
  | 'mechanical'
  | 'other';

export type ComponentModelSource = 'local-obj' | 'lcsc-obj' | 'eda-cli-obj' | 'procedural' | 'box';

export interface Parsed3DTransform {
  kind: 'tuple9' | 'matrix-v2';
  /** Target sizes in mm (0 means preserve native model proportion on that axis). */
  sizeXMm: number;
  sizeYMm: number;
  sizeZMm: number;
  /** Euler rotations in degrees (EasyEDA Z -> X -> Y order). */
  rotZDeg: number;
  rotXDeg: number;
  rotYDeg: number;
  /** Translation offsets in footprint local mm (Y-up, Z-up from mounting surface). */
  offXMm: number;
  offYMm: number;
  offZMm: number;
  /** Optional 16-element matrix when raw string uses v2: prefix. */
  matrix16?: number[];
}

export interface ModelMaterialDef {
  name: string;
  diffuse: [number, number, number];
  ambient?: [number, number, number];
  specular?: [number, number, number];
  opacity: number;
  metallicHint: number;
  roughnessHint: number;
}

export interface ModelMaterialGroup {
  materialIndex: number;
  /** Start triangle index (vertex index / 3). */
  startTriangle: number;
  triangleCount: number;
}

export interface ComponentModelAsset {
  key: string;
  title: string;
  source: 'local-obj' | 'lcsc-obj' | 'eda-cli-obj';
  lcscPart?: string;
  model3dUuid?: string;
  /** Full-fidelity visual triangle vertex positions in local mm [x0,y0,z0,...] AFTER local 3D Model Transform. */
  positions: number[];
  /** Unit normals per vertex matching positions length. */
  normals: number[];
  materials: ModelMaterialDef[];
  groups: ModelMaterialGroup[];
  triangleCount: number;
  /** Exact local bounds in mm (relative to footprint origin; z=0 is PCB mounting face). */
  boundsMm: BoundingBox3D;
  /**
   * Lightweight conservative collision proxy triangles (local mm, flat [x0,y0,z0,...]).
   * Exact mesh when triangleCount <= 5000; tight conservative exposed-voxel shell when > 5000.
   */
  collisionPositions: number[];
  collisionTriangleCount: number;
  collisionProxyKind: 'exact' | 'voxel-shell';
}

export interface ModelLoadingStats {
  totalComponents: number;
  uniqueAssets: number;
  localObj: number;
  lcscObj: number;
  edaCliObj: number;
  procedural: number;
  box: number;
  failedFetches: number;
}

export interface ComponentPad {
  /** Local pad center relative to footprint origin (mm, Y-up). */
  x: number;
  y: number;
  widthMm: number;
  heightMm: number;
  angleDeg?: number;
  shape: 'rect' | 'round' | 'oval';
  /** Drill diameter (mm) when through-hole pad (0 or omitted for SMD). */
  drillMm?: number;
  /** True when pad is on multi-layer (through-hole). */
  throughHole?: boolean;
}

export interface Component3D {
  id: string;
  designator: string;
  name: string;
  value: string;
  footprint: string;
  side: BoardSide;
  x: number;
  y: number;
  angleDeg: number;
  widthMm: number;
  depthMm: number;
  /** Primary body height above its mounting face (mm), preserved for full backward compatibility. */
  heightMm: number;
  /** Exact protrusion above PCB top surface (z = thicknessMm), mm >= 0. */
  topHeightMm?: number;
  /** Exact protrusion below PCB bottom surface (z = 0), mm >= 0 (includes bottom parts & top through-hole pins). */
  bottomProtrusionMm?: number;
  /** Component body XY center offset in footprint local coordinates (mm, before PCB angleDeg rotation). */
  bodyCenterOffsetMm?: Point2D;
  sizeSource: '3d-model' | '3d-transform' | 'model-title' | 'footprint-doc' | 'attr' | 'footprint-db' | 'default';
  heightSource: '3d-model' | 'attr' | '3d-transform' | 'model-title' | 'footprint-db' | 'default';
  category: ComponentCategory;
  model3dUuid?: string;
  model3dTitle?: string;
  supplierPart?: string;
  modelAssetKey?: string;
  modelSource?: ComponentModelSource;
  modelTransform3D?: Parsed3DTransform;
  /** Optional footprint pads in local footprint coordinates (mm) for 3D PCB copper pad rendering. */
  pads?: ComponentPad[];
  attrs: Record<string, string>;
}

export type ConnectorType =
  | 'usb-c'
  | 'micro-usb'
  | 'pin-header'
  | 'female-header'
  | 'tact-switch'
  | 'side-switch'
  | 'dc-jack'
  | 'sd-card'
  | 'jst'
  | 'rj45'
  | 'other';

export interface BoardEdgeRef {
  edgeIndex: number;
  start: Point2D;
  end: Point2D;
  outwardNormal: Point2D;
  edgeLengthMm: number;
  distanceMm: number;
  paramT: number;
}

export interface ConnectorCutoutSpec {
  widthMm: number;
  heightMm: number;
  centerZOffsetMm: number;
  openTop: boolean;
  minProtrusionMm: number;
  maxProtrusionMm: number;
  plugClearanceDepthMm: number;
  requiresWallCutout: boolean;
}

export interface EdgeConnector {
  componentId: string;
  designator: string;
  name: string;
  footprint: string;
  connectorType: ConnectorType;
  side: BoardSide;
  x: number;
  y: number;
  angleDeg: number;
  matingDirection: Point2D;
  widthMm: number;
  bodyDepthMm: number;
  heightMm: number;
  protrusionMm: number;
  alignmentAngleDeg: number;
  nearestEdge: BoardEdgeRef;
  cutout: ConnectorCutoutSpec;
}

export interface BoardGeometry {
  schemaVersion: '1.0';
  projectName: string;
  boardName: string;
  sourcePath: string;
  sourceFormat: 'eprj3' | 'epcb2' | 'board-json';
  units: 'mm';
  thicknessMm: number;
  /** Outer board outline in mm, guaranteed counter-clockwise (CCW), without repeated closing point. */
  outline: Point2D[];
  /** Internal cutouts/slots in mm, guaranteed clockwise (CW). */
  cutouts: Point2D[][];
  bounds: BoundingBox2D;
  mountingHoles: MountingHole[];
  components: Component3D[];
  edgeConnectors: EdgeConnector[];
  /** Shared deduplicated 3D component mesh assets keyed by Component3D.modelAssetKey. */
  modelAssets?: Record<string, ComponentModelAsset>;
  metadata: {
    parserVersion: string;
    docUuid?: string;
    warnings: string[];
    modelLoadingStats?: ModelLoadingStats;
    stats: {
      totalRecords: number;
      resolvedAtoms: number;
      footprintDocs: number;
      deviceDocs?: number;
    };
  };
}

export interface ParseOptions {
  /** Override board filename when a project contains multiple .epcb2 files. */
  boardFile?: string;
  /** Default PCB thickness (mm) when LAYER_PHYS is absent. Defaults to 1.6. */
  defaultThicknessMm?: number;
  /** Minimum hole diameter (mm) to classify a standalone pad as a mounting hole. Defaults to 1.5. */
  minMountingHoleMm?: number;
  /** Disable network LCSC 3D OBJ fetching (use local models/ + disk cache + procedural fallback only). Default: false. */
  offline?: boolean;
  /** Optional extra local directory to search for .obj component 3D models. */
  modelsDir?: string;
  /** Override disk cache directory for downloaded 3D models. Default: ~/.eprj-mcad/models-cache. */
  cacheDir?: string;
  /** Per-request network timeout for LCSC 3D model fetches (ms). Default: 6000. */
  modelFetchTimeoutMs?: number;
  /** Max concurrent LCSC 3D model fetches. Default: 4. */
  modelFetchConcurrency?: number;
  /** Enable loading 3D component OBJ assets. Default: true. */
  load3DModels?: boolean;
}

export interface BoardAdapter {
  readonly name: string;
  canHandle(targetPath: string): Promise<boolean>;
  parse(targetPath: string, options?: ParseOptions): Promise<BoardGeometry>;
}

/**
 * Returns the world-space XY center of a component's physical body,
 * applying bodyCenterOffsetMm (with bottom-side X mirror) and PCB angleDeg rotation.
 */
export function getComponentWorldBodyCenter(comp: Component3D): Point2D {
  const off = comp.bodyCenterOffsetMm;
  if (!off || (Math.abs(off.x) < 1e-6 && Math.abs(off.y) < 1e-6)) {
    return { x: comp.x, y: comp.y };
  }
  const lx = comp.side === 'bottom' ? -off.x : off.x;
  const ly = off.y;
  const rad = (comp.angleDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return {
    x: Number((comp.x + lx * c - ly * s).toFixed(4)),
    y: Number((comp.y + lx * s + ly * c).toFixed(4)),
  };
}
