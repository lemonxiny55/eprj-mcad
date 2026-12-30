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
  heightMm: number;
  sizeSource: 'footprint-doc' | '3d-transform' | 'attr' | 'footprint-db' | 'default';
  heightSource: 'attr' | '3d-transform' | 'footprint-db' | 'default';
  category: ComponentCategory;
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
  metadata: {
    parserVersion: string;
    docUuid?: string;
    warnings: string[];
    stats: {
      totalRecords: number;
      resolvedAtoms: number;
      footprintDocs: number;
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
}

export interface BoardAdapter {
  readonly name: string;
  canHandle(targetPath: string): Promise<boolean>;
  parse(targetPath: string, options?: ParseOptions): Promise<BoardGeometry>;
}
