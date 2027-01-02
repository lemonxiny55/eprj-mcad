import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  applyComponentInstanceTransform,
  buildPcbCopperPadsGroup,
  buildProceduralComponentGroup,
  getWorldBodyCenter,
  loadBinaryModelAsset,
  type ComponentPadData,
  type ComponentRenderInput,
} from './component-meshes.js';

interface Point2D {
  x: number;
  y: number;
}

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface BoardData {
  projectName: string;
  boardName: string;
  thicknessMm: number;
  outline: Point2D[];
  cutouts: Point2D[][];
  bounds: { minX: number; minY: number; maxX: number; maxY: number; width: number; height: number };
  mountingHoles: Array<{
    id: string;
    designator: string;
    x: number;
    y: number;
    drillDiameterMm: number;
    padDiameterMm: number;
    spec: string;
  }>;
  components: Array<ComponentRenderInput>;
  modelAssetMeta?: Record<
    string,
    { title: string; source: string; triangleCount: number; materialCount: number }
  >;
  metadata?: {
    modelLoadingStats?: {
      totalComponents: number;
      uniqueAssets: number;
      localObj: number;
      lcscObj: number;
      edaCliObj: number;
      procedural: number;
      box: number;
      failedFetches: number;
    };
  };
}

interface ViolationData {
  id: string;
  ruleId: string;
  ruleName: string;
  severity: 'error' | 'warning' | 'info';
  componentId?: string;
  designator?: string;
  holeDesignator?: string;
  shellId?: string;
  shellName?: string;
  message: string;
  suggestion: string;
  actualMm?: number;
  limitMm?: number;
  overlapMm?: number;
  maxPenetrationMm?: number;
  collidingTriangleIndices?: number[];
  focusPoint: Vec3;
  highlight:
    | { kind: 'cylinder'; x: number; y: number; zMin: number; zMax: number; radiusMm: number; color: string }
    | { kind: 'box'; x: number; y: number; zMin: number; zMax: number; widthMm: number; depthMm: number; angleDeg: number; color: string };
}

interface ReportData {
  passed: boolean;
  config: { maxHeightMm: number; enclosureWallThicknessMm: number; enclosureClearanceMm: number };
  summary: {
    totalComponents: number;
    totalMountingHoles: number;
    totalEdgeConnectors: number;
    errorCount: number;
    warningCount: number;
    maxComponentHeightMm: number;
    tallestDesignator: string | null;
  };
  keepoutZones: Array<{
    holeId: string;
    designator: string;
    x: number;
    y: number;
    keepoutRadiusMm: number;
    violated: boolean;
  }>;
  externalShell?: {
    shellName: string;
    totalShellTriangles: number;
    collidingTriangleCount: number;
    collidingTriangleIndices: number[];
    collidingItemCount: number;
    clearanceMm: number;
    bvhBuildMs: number;
    queryMs: number;
  };
  violations: ViolationData[];
}

interface ParametricPayload {
  initialMode?: 'parametric' | 'external';
  externalShellLoaded?: boolean;
  board: BoardData;
  report: ReportData;
  enclosure: {
    config: { wallThicknessMm: number; clearanceMm: number; wallHeightAbovePcbMm: number };
    pcbBottomZMm: number;
    pcbTopZMm: number;
    totalHeightMm: number;
    cutouts: Array<{ designator: string; widthMm: number; heightMm: number }>;
    standoffs: Array<{ designator: string; spec: string }>;
    validation: { valid: boolean; watertight: boolean; triangleCount: number; signedVolumeMm3: number };
    positions: number[];
  };
}

interface ExternalShellItemData {
  id: string;
  name: string;
  format: 'binary' | 'ascii';
  visible: boolean;
  triangleCount: number;
  localTransform: { offsetMm: Vec3; rotationDeg: Vec3 };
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
  positions: number[];
  collidingTriangleIndices: number[];
  collisionSummary: ReportData['externalShell'] | null;
}

interface AutoMateTelemetry {
  bottomShellId: string;
  bottomShellName: string;
  topShellId: string;
  topShellName: string;
  zOverlapRatio: number;
  bottomSupportZMm: number;
  bottomSupportSource: string;
  bottomRimRawZMm: number;
  bottomRimWorldZMm: number;
  topRimRawZMm: number;
  topRimWorldZMm: number;
  seamGapMm: number;
}

interface ExternalPayload {
  loaded: boolean;
  board: BoardData;
  report: ReportData;
  groupTransform: { offsetMm: Vec3; rotationDeg: Vec3 };
  clearanceMm: number;
  supportSource: string;
  alignMode: 'auto-mate' | 'keep-relative';
  seamGapMm: number;
  autoMate: AutoMateTelemetry | null;
  externalShells: ExternalShellItemData[];
  externalShell: {
    name: string;
    format: 'binary' | 'ascii';
    triangleCount: number;
    transform: { offsetMm: Vec3; rotationDeg: Vec3 };
    clearanceMm: number;
    supportSource: string;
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
    positions: number[];
    collidingTriangleIndices: number[];
    collisionSummary: ReportData['externalShell'] | null;
  } | null;
}

interface SilkscreenItem {
  componentId: string;
  designator: string;
  conflict: boolean;
  cadPos: Vec3;
  el: HTMLDivElement;
}

interface CalloutItem {
  violationId: string;
  componentId?: string;
  severity: 'error' | 'warning' | 'info';
  cadPos: Vec3;
  el: HTMLDivElement;
}

interface ComponentVisual {
  comp: ComponentRenderInput;
  realGroup: THREE.Group;
  envelopeGroup: THREE.Group;
  envelopeEdges: THREE.LineSegments;
  baseEdgeColor: number;
  baseEdgeOpacity: number;
  violated: boolean;
  boxDims: { x: number; y: number; z: number; w: number; d: number; h: number; angleDeg: number };
}

type WorkbenchMode = 'parametric' | 'external';
type SilkscreenMode = 'conflicts' | 'all' | 'off';
type ComponentStyleMode = 'real' | 'envelope';

const SVG_NS = 'http://www.w3.org/2000/svg';

const container = document.getElementById('viewport') as HTMLDivElement;
const leaderSvg = document.getElementById('leader-svg') as unknown as SVGSVGElement;
const silkscreenLayer = document.getElementById('silkscreen-layer') as HTMLDivElement;
const calloutLayer = document.getElementById('callout-layer') as HTMLDivElement;

const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(42, container.clientWidth / container.clientHeight, 0.2, 2500);
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(container.clientWidth, container.clientHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.04;
container.appendChild(renderer.domElement);

// Zero-CDN procedural studio IBL environment so high-metalness connectors, leads & gold pins gleam realistically
const pmremGenerator = new THREE.PMREMGenerator(renderer);
scene.environment = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
pmremGenerator.dispose();

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;

// Studio lighting (top key + cool fill + underside fill for clear bottom-view pin inspection)
scene.add(new THREE.HemisphereLight(0xeef6ff, 0x334155, 0.56));
const dirLight1 = new THREE.DirectionalLight(0xffffff, 1.18);
dirLight1.position.set(85, 145, 105);
scene.add(dirLight1);
const dirLight2 = new THREE.DirectionalLight(0x93c5fd, 0.52);
dirLight2.position.set(-90, 65, -85);
scene.add(dirLight2);
const dirLightBottom = new THREE.DirectionalLight(0xe0f2fe, 0.82);
dirLightBottom.position.set(45, -120, 60);
scene.add(dirLightBottom);

// Root group mapping CAD Z-up (x, y, z) -> Three.js Y-up (x, z, -y)
const cadRoot = new THREE.Group();
cadRoot.rotation.x = -Math.PI / 2;
scene.add(cadRoot);

const pcbGroup = new THREE.Group();
const componentsGroup = new THREE.Group();
const keepoutGroup = new THREE.Group();
const violationsGroup = new THREE.Group();
const collisionMarkersGroup = new THREE.Group();
const focusOutlineGroup = new THREE.Group();
const ceilingGroup = new THREE.Group();
const enclosureGroup = new THREE.Group();
const externalShellGroup = new THREE.Group();
cadRoot.add(
  pcbGroup,
  componentsGroup,
  keepoutGroup,
  violationsGroup,
  collisionMarkersGroup,
  focusOutlineGroup,
  ceilingGroup,
  enclosureGroup,
  externalShellGroup,
);

let activeMode: WorkbenchMode = 'parametric';
let silkscreenMode: SilkscreenMode = 'conflicts';
let componentStyleMode: ComponentStyleMode = 'real';
let showCollisionMarkers = true;
let focusedViolationId: string | null = null;
let focusedComponentId: string | null = null;
let selectedShellId: string | null = null;
let lastExternalPayload: ExternalPayload | null = null;
let currentBoardData: BoardData | null = null;
let renderEpoch = 0;
let pendingModelLoads = 0;

const SHELL_PALETTE = [
  { hex: 0x60a5fa, edge: 0x93c5fd, css: '#60a5fa' },
  { hex: 0x2dd4bf, edge: 0x5eead4, css: '#2dd4bf' },
  { hex: 0xa78bfa, edge: 0xc4b5fd, css: '#a78bfa' },
  { hex: 0x38bdf8, edge: 0x7dd3fc, css: '#38bdf8' },
  { hex: 0xf472b6, edge: 0xf9a8d4, css: '#f472b6' },
];

let gridHelper: THREE.GridHelper | null = null;
let boardCenter = { x: 0, y: 0 };
let boardDiag = 80;
const pulsingMaterials: Array<{ mat: THREE.MeshStandardMaterial; base: number; amp: number }> = [];
const componentVisuals = new Map<string, ComponentVisual>();
let silkscreenItems: SilkscreenItem[] = [];
let calloutItems: CalloutItem[] = [];
let debounceTimer: number | null = null;

const tmpVec3 = new THREE.Vector3();

let camAnim: {
  startPos: THREE.Vector3;
  endPos: THREE.Vector3;
  startTarget: THREE.Vector3;
  endTarget: THREE.Vector3;
  startTime: number;
  durationMs: number;
} | null = null;

function cadToWorld(x: number, y: number, z: number): THREE.Vector3 {
  return new THREE.Vector3(x - boardCenter.x, z, -(y - boardCenter.y));
}

function projectCadToScreen(pos: Vec3, width: number, height: number): { x: number; y: number; visible: boolean } {
  tmpVec3.set(pos.x - boardCenter.x, pos.z, -(pos.y - boardCenter.y));
  tmpVec3.project(camera);
  if (tmpVec3.z < -1 || tmpVec3.z > 1) {
    return { x: 0, y: 0, visible: false };
  }
  const sx = (tmpVec3.x * 0.5 + 0.5) * width;
  const sy = (-tmpVec3.y * 0.5 + 0.5) * height;
  const inBounds = sx >= -120 && sx <= width + 120 && sy >= -60 && sy <= height + 60;
  return { x: sx, y: sy, visible: inBounds };
}

function animateCameraTo(targetWorld: THREE.Vector3, posWorld: THREE.Vector3, durationMs = 520): void {
  camAnim = {
    startPos: camera.position.clone(),
    endPos: posWorld,
    startTarget: controls.target.clone(),
    endTarget: targetWorld,
    startTime: performance.now(),
    durationMs,
  };
}

function clearGroup(group: THREE.Group): void {
  while (group.children.length > 0) {
    const child = group.children[0];
    group.remove(child);
    child.traverse((obj) => {
      const geo = (obj as THREE.Mesh).geometry;
      if (geo && !geo.userData?.shared) geo.dispose();
      const mat = (obj as THREE.Mesh).material;
      if (Array.isArray(mat)) {
        mat.forEach((m) => {
          if (m && !m.userData?.shared) m.dispose();
        });
      } else if (mat && !mat.userData?.shared) {
        mat.dispose();
      }
    });
  }
}

function categoryColor(cat: string, violated: boolean): number {
  if (violated) return 0xdc2626;
  switch (cat) {
    case 'connector':
      return 0x94a3b8;
    case 'ic':
      return 0x1e293b;
    case 'module':
      return 0x475569;
    case 'electrolytic':
      return 0xcbd5e1;
    case 'inductor':
      return 0x334155;
    case 'switch':
      return 0x64748b;
    case 'passive':
      return 0xb45309;
    default:
      return 0x4b5563;
  }
}

function formatCalloutParts(v: ViolationData): { desig: string; coords: string; metric: string } {
  const desig = v.designator ?? v.holeDesignator ?? v.id;
  const fx = v.focusPoint.x.toFixed(1);
  const fy = v.focusPoint.y.toFixed(1);
  const fz = v.focusPoint.z.toFixed(1);

  if (v.ruleId === 'EXTERNAL_SHELL_COLLISION') {
    const depth = (v.maxPenetrationMm ?? v.overlapMm ?? v.actualMm ?? 0).toFixed(2);
    const multiShellCount = lastExternalPayload?.externalShells.length ?? 0;
    const labelDesig = multiShellCount > 1 && v.shellName ? `${desig} [${v.shellName}]` : desig;
    return {
      desig: labelDesig,
      coords: `(X ${fx}, Y ${fy}, Z ${fz}) mm`,
      metric: `侵入 ${depth} mm`,
    };
  }
  if (v.ruleId === 'SCREW_KEEPOUT') {
    const pen = (v.overlapMm ?? 0).toFixed(2);
    return {
      desig,
      coords: `(X ${fx}, Y ${fy}) mm`,
      metric: `侵入 ${pen} mm`,
    };
  }
  if (v.ruleId === 'EDGE_CONNECTOR_RECESS') {
    const actual = (v.actualMm ?? 0).toFixed(2);
    return {
      desig,
      coords: `(X ${fx}, Y ${fy}) mm`,
      metric: `内缩 ${actual} mm`,
    };
  }
  if (v.ruleId === 'EDGE_CONNECTOR_OVERHANG') {
    const actual = (v.actualMm ?? 0).toFixed(2);
    return {
      desig,
      coords: `(X ${fx}, Y ${fy}) mm`,
      metric: `外探 +${actual} mm`,
    };
  }
  if (v.ruleId === 'EDGE_CONNECTOR_ALIGNMENT') {
    const deg = (v.actualMm ?? 0).toFixed(1);
    return {
      desig,
      coords: `(X ${fx}, Y ${fy}) mm`,
      metric: `偏角 ${deg}°`,
    };
  }
  if (v.ruleId === 'HEIGHT_LIMIT_EXCEEDED') {
    const excess = (v.overlapMm ?? 0).toFixed(2);
    return {
      desig,
      coords: `(X ${fx}, Y ${fy}, Z ${fz}) mm`,
      metric: `超高 +${excess} mm`,
    };
  }
  return {
    desig,
    coords: `(X ${fx}, Y ${fy}) mm`,
    metric: v.ruleName,
  };
}

function build3DCrosshair(pos: Vec3, isWarning: boolean): THREE.Group {
  const grp = new THREE.Group();
  grp.position.set(pos.x, pos.y, pos.z);

  const mainColor = isWarning ? 0xfbbf24 : 0xff2e4c;
  const ringColor = isWarning ? 0xfef08a : 0xffffff;

  // Glowing 3D anchor dot (depthTest: false so always legible through shell)
  const dotMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.42, 16, 16),
    new THREE.MeshBasicMaterial({ color: mainColor, depthTest: false }),
  );
  dotMesh.renderOrder = 22;
  grp.add(dotMesh);

  // 3 orthogonal crosshair arms (±1.8mm)
  const arm = 1.8;
  const linePts = [
    new THREE.Vector3(-arm, 0, 0), new THREE.Vector3(arm, 0, 0),
    new THREE.Vector3(0, -arm, 0), new THREE.Vector3(0, arm, 0),
    new THREE.Vector3(0, 0, -arm), new THREE.Vector3(0, 0, arm),
  ];
  const crossLines = new THREE.LineSegments(
    new THREE.BufferGeometry().setFromPoints(linePts),
    new THREE.LineBasicMaterial({ color: ringColor, transparent: true, opacity: 0.92, depthTest: false }),
  );
  crossLines.renderOrder = 21;
  grp.add(crossLines);

  // Subtle horizontal target ring around collision anchor
  const ringPts: THREE.Vector3[] = [];
  const segs = 24;
  const r = 1.15;
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    ringPts.push(new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, 0));
  }
  const ringLine = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(ringPts),
    new THREE.LineBasicMaterial({ color: mainColor, transparent: true, opacity: 0.95, depthTest: false }),
  );
  ringLine.renderOrder = 21;
  grp.add(ringLine);

  return grp;
}

function updateComponentInspector(compId: string | null): void {
  const panel = document.getElementById('component-inspector-panel');
  if (!panel) return;
  const vis = compId ? componentVisuals.get(compId) : undefined;
  if (!vis) {
    panel.classList.add('hidden');
    return;
  }

  const c = vis.comp;
  panel.classList.remove('hidden');

  const badgeEl = document.getElementById('insp-model-badge') as HTMLElement;
  const src = c.modelSource ?? 'box';
  const assetMeta = c.modelAssetKey ? currentBoardData?.modelAssetMeta?.[c.modelAssetKey] : undefined;
  const triLabel = assetMeta ? ` · ${assetMeta.triangleCount.toLocaleString('en-US')} 面` : '';
  badgeEl.textContent = `${src}${triLabel}`;
  badgeEl.className = `model-badge ${
    src === 'lcsc-obj'
      ? 'src-lcsc'
      : src === 'local-obj' || src === 'eda-cli-obj'
        ? 'src-local'
        : src === 'procedural'
          ? 'src-proc'
          : ''
  }`;

  (document.getElementById('insp-title') as HTMLElement).textContent = `${c.designator} · ${c.name}`;
  const subParts = [c.footprint];
  if (c.model3dTitle && c.model3dTitle !== c.footprint) subParts.push(`3D: ${c.model3dTitle}`);
  if (c.supplierPart) subParts.push(`LCSC ${c.supplierPart}`);
  (document.getElementById('insp-sub') as HTMLElement).textContent = subParts.join(' · ');

  const topH = c.topHeightMm ?? (c.side === 'top' ? c.heightMm : 0);
  const botP = c.bottomProtrusionMm ?? (c.side === 'bottom' ? c.heightMm : 0);

  (document.getElementById('insp-wd') as HTMLElement).textContent = `${c.widthMm.toFixed(2)} × ${c.depthMm.toFixed(2)} mm`;
  (document.getElementById('insp-top-h') as HTMLElement).textContent = `${topH.toFixed(2)} mm`;
  const botEl = document.getElementById('insp-bot-p') as HTMLElement;
  botEl.textContent = botP > 0.01 ? `${botP.toFixed(2)} mm (穿板)` : '0.00 mm';
  botEl.classList.toggle('highlight-protrusion', botP > 0.05);

  (document.getElementById('insp-src') as HTMLElement).textContent = `${c.sizeSource ?? 'default'} / ${c.heightSource ?? 'default'}`;
  (document.getElementById('insp-pose') as HTMLElement).textContent =
    `(${c.x.toFixed(2)}, ${c.y.toFixed(2)}) mm · 旋转 ${c.angleDeg}° · ${c.side === 'top' ? '顶层' : '底层'}`;
}

function applyComponentStyleMode(): void {
  const showReal = componentStyleMode === 'real';
  for (const vis of componentVisuals.values()) {
    vis.realGroup.visible = showReal;
    vis.envelopeGroup.visible = !showReal;
  }
}

function applyFocusedComponentHighlight(): void {
  clearGroup(focusOutlineGroup);

  for (const [id, vis] of componentVisuals.entries()) {
    const isFocused = focusedComponentId !== null && id === focusedComponentId;
    const edgeMat = vis.envelopeEdges.material as THREE.LineBasicMaterial;
    if (isFocused) {
      edgeMat.color.setHex(0xfacc15);
      edgeMat.opacity = 1.0;
      const d = vis.boxDims;
      const haloGeo = new THREE.BoxGeometry(d.w + 0.55, d.d + 0.55, d.h + 0.55);
      const haloEdges = new THREE.LineSegments(
        new THREE.EdgesGeometry(haloGeo),
        new THREE.LineBasicMaterial({ color: 0xfacc15, transparent: true, opacity: 0.92, depthTest: true }),
      );
      haloEdges.position.set(d.x, d.y, d.z);
      haloEdges.rotation.z = (d.angleDeg * Math.PI) / 180;
      haloEdges.renderOrder = 25;
      focusOutlineGroup.add(haloEdges);
    } else {
      edgeMat.color.setHex(vis.baseEdgeColor);
      edgeMat.opacity = vis.baseEdgeOpacity;
    }
  }

  for (const item of silkscreenItems) {
    item.el.classList.toggle('focused', focusedComponentId !== null && item.componentId === focusedComponentId);
  }
  for (const item of calloutItems) {
    item.el.classList.toggle('focused', focusedViolationId !== null && item.violationId === focusedViolationId);
  }

  updateComponentInspector(focusedComponentId);
}

function rebuildOverlays(board: BoardData, report: ReportData): void {
  silkscreenLayer.innerHTML = '';
  calloutLayer.innerHTML = '';
  leaderSvg.innerHTML = '';
  silkscreenItems = [];
  calloutItems = [];

  const conflictCompIds = new Set<string>();
  const conflictDesignators = new Set<string>();
  for (const v of report.violations) {
    if (v.componentId) conflictCompIds.add(v.componentId);
    if (v.designator) conflictDesignators.add(v.designator);
  }

  // Build HTML silkscreen labels for all components
  for (const comp of board.components) {
    const isTop = comp.side === 'top';
    const isConflict = conflictCompIds.has(comp.id) || conflictDesignators.has(comp.designator);
    const el = document.createElement('div');
    el.className = `silk-label${isConflict ? ' conflict' : ''}`;
    el.textContent = comp.designator;
    silkscreenLayer.appendChild(el);

    const bodyCenter = getWorldBodyCenter(comp);
    const topH = comp.topHeightMm ?? (isTop ? comp.heightMm : 0);
    const botP = comp.bottomProtrusionMm ?? (isTop ? 0 : comp.heightMm);

    silkscreenItems.push({
      componentId: comp.id,
      designator: comp.designator,
      conflict: isConflict,
      cadPos: {
        x: bodyCenter.x,
        y: bodyCenter.y,
        z: isTop ? board.thicknessMm + Math.max(topH, comp.heightMm) + 0.55 : -Math.max(botP, comp.heightMm) - 0.55,
      },
      el,
    });
  }

  // Build HTML collision coordinate callouts + 3D anchor crosshairs
  clearGroup(collisionMarkersGroup);
  for (const v of report.violations) {
    collisionMarkersGroup.add(build3DCrosshair(v.focusPoint, v.severity === 'warning'));

    const parts = formatCalloutParts(v);
    const el = document.createElement('div');
    el.className = `callout-card${v.severity === 'warning' ? ' warning' : ''}`;
    el.innerHTML = `<span class="callout-desig">${parts.desig}</span> · <span class="callout-coords">${parts.coords}</span> · <span class="callout-metric">${parts.metric}</span>`;
    calloutLayer.appendChild(el);

    calloutItems.push({
      violationId: v.id,
      componentId: v.componentId,
      severity: v.severity,
      cadPos: v.focusPoint,
      el,
    });
  }

  applyFocusedComponentHighlight();
  updateProjectedOverlays();
}

/**
 * Projects 3D silkscreen tags and collision coordinate callouts to screen space,
 * applying screen-space vertical de-overlap layout and crisp SVG leader lines.
 */
function updateProjectedOverlays(): void {
  const width = container.clientWidth;
  const height = container.clientHeight;
  if (width <= 0 || height <= 0) return;

  // 1. Silkscreen labels (3-state mode: conflicts | all | off)
  const visibleSilks: Array<{ item: SilkscreenItem; sx: number; sy: number; w: number; h: number }> = [];
  for (const item of silkscreenItems) {
    const isFocused = focusedComponentId !== null && item.componentId === focusedComponentId;
    const shouldShow =
      silkscreenMode === 'all' ||
      (silkscreenMode === 'conflicts' && (item.conflict || isFocused));

    if (!shouldShow) {
      item.el.style.display = 'none';
      continue;
    }

    const proj = projectCadToScreen(item.cadPos, width, height);
    if (!proj.visible) {
      item.el.style.display = 'none';
      continue;
    }

    item.el.style.display = 'block';
    const w = item.el.offsetWidth || 38;
    const h = item.el.offsetHeight || 19;
    visibleSilks.push({ item, sx: proj.x, sy: proj.y - 6, w, h });
  }

  // Light vertical de-overlap for silkscreen labels
  visibleSilks.sort((a, b) => a.sy - b.sy || a.sx - b.sx);
  for (let i = 0; i < visibleSilks.length; i++) {
    const cur = visibleSilks[i];
    for (let j = 0; j < i; j++) {
      const prev = visibleSilks[j];
      const horizOverlap = Math.abs(cur.sx - prev.sx) < (cur.w + prev.w) * 0.5 + 4;
      const vertGap = cur.sy - prev.sy;
      if (horizOverlap && vertGap < prev.h + 3) {
        cur.sy = prev.sy + prev.h + 3;
      }
    }
    cur.item.el.style.transform = `translate3d(${cur.sx.toFixed(1)}px, ${cur.sy.toFixed(1)}px, 0) translate(-50%, -100%)`;
  }

  // 2. Collision coordinate markers + SVG leader lines + vertical anti-overlap layout
  leaderSvg.innerHTML = '';
  if (!showCollisionMarkers || calloutItems.length === 0) {
    for (const c of calloutItems) c.el.style.display = 'none';
    return;
  }

  const minTop = 14;
  const maxBottom = Math.max(80, height - 74); // leave clear space above floating toolbar
  const placed: Array<{
    item: CalloutItem;
    ax: number;
    ay: number;
    lx: number;
    ly: number;
    w: number;
    h: number;
    alignRight: boolean;
  }> = [];

  for (const item of calloutItems) {
    const proj = projectCadToScreen(item.cadPos, width, height);
    if (!proj.visible) {
      item.el.style.display = 'none';
      continue;
    }

    item.el.style.display = 'block';
    const w = item.el.offsetWidth || 220;
    const h = item.el.offsetHeight || 24;

    // Prefer placing callout to right of anchor; flip left if near right viewport edge
    const preferRight = proj.x + 26 + w <= width - 12;
    const lx = preferRight
      ? Math.min(width - w - 10, proj.x + 26)
      : Math.max(10, proj.x - 26 - w);
    const ly = Math.max(minTop, Math.min(maxBottom - h, proj.y - h - 18));

    placed.push({
      item,
      ax: proj.x,
      ay: proj.y,
      lx,
      ly,
      w,
      h,
      alignRight: preferRight,
    });
  }

  // Sort top-to-bottom and greedily resolve vertical overlap
  placed.sort((a, b) => a.ly - b.ly || a.ax - b.ax);
  const vGap = 6;
  for (let i = 0; i < placed.length; i++) {
    const cur = placed[i];
    for (let j = 0; j < i; j++) {
      const prev = placed[j];
      const horizOverlap = cur.lx < prev.lx + prev.w + 8 && cur.lx + cur.w + 8 > prev.lx;
      if (horizOverlap && cur.ly < prev.ly + prev.h + vGap) {
        cur.ly = prev.ly + prev.h + vGap;
      }
    }
  }
  // If stack overflowed bottom limit, shift upward cleanly
  for (let i = placed.length - 1; i >= 0; i--) {
    const cur = placed[i];
    if (cur.ly + cur.h > maxBottom) {
      cur.ly = maxBottom - cur.h;
    }
    if (i > 0) {
      const prev = placed[i - 1];
      const horizOverlap = cur.lx < prev.lx + prev.w + 8 && cur.lx + cur.w + 8 > prev.lx;
      if (horizOverlap && prev.ly + prev.h + vGap > cur.ly) {
        prev.ly = Math.max(minTop, cur.ly - prev.h - vGap);
      }
    }
  }

  const frag = document.createDocumentFragment();
  for (const p of placed) {
    p.item.el.style.transform = `translate3d(${p.lx.toFixed(1)}px, ${p.ly.toFixed(1)}px, 0)`;

    const isFocused = focusedViolationId !== null && p.item.violationId === focusedViolationId;
    const stroke = isFocused
      ? '#facc15'
      : p.item.severity === 'warning'
        ? '#f59e0b'
        : '#f87171';

    const cardAttachX = p.alignRight ? p.lx : p.lx + p.w;
    const cardAttachY = p.ly + p.h * 0.5;
    const kneeX = p.alignRight ? p.lx - 10 : p.lx + p.w + 10;

    // Leader polyline (anchor -> elbow knee -> card edge)
    const poly = document.createElementNS(SVG_NS, 'polyline');
    poly.setAttribute(
      'points',
      `${p.ax.toFixed(1)},${p.ay.toFixed(1)} ${kneeX.toFixed(1)},${cardAttachY.toFixed(1)} ${cardAttachX.toFixed(1)},${cardAttachY.toFixed(1)}`,
    );
    poly.setAttribute('fill', 'none');
    poly.setAttribute('stroke', stroke);
    poly.setAttribute('stroke-width', isFocused ? '2' : '1.4');
    poly.setAttribute('stroke-opacity', isFocused ? '1' : '0.88');
    frag.appendChild(poly);

    // Target reticle circle at projected 3D anchor
    const ring = document.createElementNS(SVG_NS, 'circle');
    ring.setAttribute('cx', p.ax.toFixed(1));
    ring.setAttribute('cy', p.ay.toFixed(1));
    ring.setAttribute('r', isFocused ? '5.5' : '4');
    ring.setAttribute('fill', 'rgba(239, 68, 68, 0.22)');
    ring.setAttribute('stroke', stroke);
    ring.setAttribute('stroke-width', isFocused ? '2' : '1.5');
    frag.appendChild(ring);
  }
  leaderSvg.appendChild(frag);
}

function renderBoardAndViolations(board: BoardData, report: ReportData, floorGridZ: number): void {
  const epoch = ++renderEpoch;
  currentBoardData = board;
  pulsingMaterials.length = 0;
  componentVisuals.clear();
  clearGroup(pcbGroup);
  clearGroup(componentsGroup);
  clearGroup(keepoutGroup);
  clearGroup(violationsGroup);
  clearGroup(focusOutlineGroup);
  clearGroup(ceilingGroup);

  boardCenter = {
    x: (board.bounds.minX + board.bounds.maxX) * 0.5,
    y: (board.bounds.minY + board.bounds.maxY) * 0.5,
  };
  boardDiag = Math.max(40, Math.hypot(board.bounds.width, board.bounds.height));
  cadRoot.position.set(-boardCenter.x, 0, boardCenter.y);

  if (gridHelper) scene.remove(gridHelper);
  gridHelper = new THREE.GridHelper(Math.ceil(boardDiag * 2.6), 24, 0x2a405e, 0x182538);
  gridHelper.position.y = floorGridZ - 0.1;
  scene.add(gridHelper);

  // 1. PCB Substrate with cutouts and mounting holes
  const shape = new THREE.Shape();
  board.outline.forEach((pt, idx) => {
    if (idx === 0) shape.moveTo(pt.x, pt.y);
    else shape.lineTo(pt.x, pt.y);
  });
  shape.closePath();

  for (const cutout of board.cutouts) {
    if (cutout.length < 3) continue;
    const p = new THREE.Path();
    cutout.forEach((pt, idx) => {
      if (idx === 0) p.moveTo(pt.x, pt.y);
      else p.lineTo(pt.x, pt.y);
    });
    p.closePath();
    shape.holes.push(p);
  }

  for (const h of board.mountingHoles) {
    const hp = new THREE.Path();
    hp.absarc(h.x, h.y, h.drillDiameterMm * 0.5, 0, Math.PI * 2, true);
    shape.holes.push(hp);

    const ringGeo = new THREE.RingGeometry(
      h.drillDiameterMm * 0.5,
      Math.max(h.padDiameterMm * 0.5, h.drillDiameterMm * 0.72),
      32,
    );
    const ringMat = new THREE.MeshStandardMaterial({
      color: 0xeab308,
      metalness: 0.7,
      roughness: 0.3,
      side: THREE.DoubleSide,
    });
    const ringTop = new THREE.Mesh(ringGeo, ringMat);
    ringTop.position.set(h.x, h.y, board.thicknessMm + 0.02);
    pcbGroup.add(ringTop);

    const ringBot = new THREE.Mesh(ringGeo.clone(), ringMat.clone());
    ringBot.position.set(h.x, h.y, -0.02);
    pcbGroup.add(ringBot);
  }

  const pcbGeo = new THREE.ExtrudeGeometry(shape, { depth: board.thicknessMm, bevelEnabled: false });
  const pcbMat = new THREE.MeshStandardMaterial({
    color: 0x0f5132,
    roughness: 0.74,
    metalness: 0.04,
    envMapIntensity: 0.32,
  });
  pcbGroup.add(new THREE.Mesh(pcbGeo, pcbMat));

  // Real ENIG gold footprint copper pads & plated through-hole rings on PCB top/bottom surfaces
  pcbGroup.add(buildPcbCopperPadsGroup(board.components, board.thicknessMm));

  const edgePts = [...board.outline, board.outline[0]].map((p) => new THREE.Vector3(p.x, p.y, board.thicknessMm + 0.04));
  pcbGroup.add(
    new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(edgePts),
      new THREE.LineBasicMaterial({ color: 0xe2e8f0 }),
    ),
  );

  // 2. Components: real binary multi-material 3D OBJ meshes (shared GPU BufferGeometry) + procedural fallback + wireframe envelope twin
  const violatedCompIds = new Set(
    report.violations.filter((v) => v.severity === 'error' && v.componentId).map((v) => v.componentId!),
  );

  const pendingAssetTargets = new Map<string, Array<{ comp: ComponentRenderInput; realGroup: THREE.Group; violated: boolean }>>();

  for (const comp of board.components) {
    const isTop = comp.side === 'top';
    const violated = violatedCompIds.has(comp.id);
    const bodyCenter = getWorldBodyCenter(comp);
    const topH = comp.topHeightMm ?? (isTop ? comp.heightMm : 0);
    const botP = comp.bottomProtrusionMm ?? (isTop ? 0 : comp.heightMm);
    const zMin = botP > 0.05 ? -botP : isTop ? board.thicknessMm : -comp.heightMm;
    const zMax = topH > 0.05 ? board.thicknessMm + topH : isTop ? board.thicknessMm + comp.heightMm : 0;
    const zSpan = Math.max(0.2, zMax - zMin);
    const zCenter = (zMin + zMax) * 0.5;

    // A) Envelope wireframe twin (for one-click 真实 3D / 线框包络 switch & focus frame)
    const envGroup = new THREE.Group();
    const envGeo =
      comp.category === 'electrolytic'
        ? (() => {
            const g = new THREE.CylinderGeometry(comp.widthMm * 0.5, comp.widthMm * 0.5, zSpan, 24);
            g.rotateX(Math.PI / 2);
            return g;
          })()
        : new THREE.BoxGeometry(comp.widthMm, comp.depthMm, zSpan);

    const envMat = new THREE.MeshStandardMaterial({
      color: categoryColor(comp.category, violated),
      emissive: violated ? 0x991b1b : 0x000000,
      emissiveIntensity: violated ? 0.42 : 0,
      roughness: 0.55,
      metalness: 0.2,
      transparent: true,
      opacity: violated ? 0.46 : 0.28,
      depthWrite: false,
    });
    const envMesh = new THREE.Mesh(envGeo, envMat);
    envMesh.position.set(bodyCenter.x, bodyCenter.y, zCenter);
    envMesh.rotation.z = (comp.angleDeg * Math.PI) / 180;
    envMesh.userData.componentId = comp.id;

    const baseEdgeColor = violated ? 0xfca5a5 : 0x38bdf8;
    const baseEdgeOpacity = violated ? 0.95 : 0.72;
    const envelopeEdges = new THREE.LineSegments(
      new THREE.EdgesGeometry(envGeo),
      new THREE.LineBasicMaterial({ color: baseEdgeColor, transparent: true, opacity: baseEdgeOpacity }),
    );
    envMesh.add(envelopeEdges);
    envGroup.add(envMesh);
    envGroup.visible = componentStyleMode === 'envelope';
    componentsGroup.add(envGroup);

    // B) Real 3D group (instant realistic procedural fallback, upgraded in place once binary E3DM OBJ asset resolves)
    const realGroup = new THREE.Group();
    applyComponentInstanceTransform(realGroup, comp, board.thicknessMm);
    const procFallback = buildProceduralComponentGroup(comp, violated);
    realGroup.add(procFallback);
    realGroup.visible = componentStyleMode === 'real';
    componentsGroup.add(realGroup);

    if (comp.modelAssetKey) {
      let list = pendingAssetTargets.get(comp.modelAssetKey);
      if (!list) {
        list = [];
        pendingAssetTargets.set(comp.modelAssetKey, list);
      }
      list.push({ comp, realGroup, violated });
    }

    componentVisuals.set(comp.id, {
      comp,
      realGroup,
      envelopeGroup: envGroup,
      envelopeEdges,
      baseEdgeColor,
      baseEdgeOpacity,
      violated,
      boxDims: {
        x: bodyCenter.x,
        y: bodyCenter.y,
        z: zCenter,
        w: comp.widthMm,
        d: comp.depthMm,
        h: zSpan,
        angleDeg: comp.angleDeg,
      },
    });
  }

  // Stream & attach deduplicated binary 3D models in parallel (1 GPU BufferGeometry shared by all instances!)
  pendingModelLoads = pendingAssetTargets.size;
  for (const [assetKey, targets] of pendingAssetTargets.entries()) {
    void loadBinaryModelAsset(assetKey).then((cached) => {
      if (epoch !== renderEpoch) return;
      pendingModelLoads = Math.max(0, pendingModelLoads - 1);
      if (!cached) return;

      for (const { comp, realGroup, violated } of targets) {
        clearGroup(realGroup);
        const mesh = new THREE.Mesh(
          cached.geometry,
          violated ? cached.violatedMaterials : cached.normalMaterials,
        );
        mesh.userData.componentId = comp.id;
        realGroup.add(mesh);
      }
    });
  }

  // 3. Screw Keepout Circles
  for (const kz of report.keepoutZones) {
    const h = 0.25;
    const cylGeo = new THREE.CylinderGeometry(kz.keepoutRadiusMm, kz.keepoutRadiusMm, h, 36);
    cylGeo.rotateX(Math.PI / 2);
    const cylMat = new THREE.MeshStandardMaterial({
      color: kz.violated ? 0xef4444 : 0x10b981,
      transparent: true,
      opacity: kz.violated ? 0.38 : 0.16,
      depthWrite: false,
    });
    const cyl = new THREE.Mesh(cylGeo, cylMat);
    cyl.position.set(kz.x, kz.y, board.thicknessMm + h * 0.5 + 0.03);
    keepoutGroup.add(cyl);

    const ringPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      ringPts.push(new THREE.Vector3(kz.x + Math.cos(a) * kz.keepoutRadiusMm, kz.y + Math.sin(a) * kz.keepoutRadiusMm, board.thicknessMm + 0.08));
    }
    keepoutGroup.add(
      new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(ringPts),
        new THREE.LineBasicMaterial({ color: kz.violated ? 0xf87171 : 0x34d399 }),
      ),
    );
  }

  // 4. Violation Highlight Volumes
  for (const v of report.violations) {
    const hl = v.highlight;
    const colorHex = v.severity === 'error' ? 0xef4444 : 0xf59e0b;
    const mat = new THREE.MeshStandardMaterial({
      color: colorHex,
      emissive: colorHex,
      emissiveIntensity: 0.25,
      transparent: true,
      opacity: 0.08,
      depthWrite: false,
    });
    pulsingMaterials.push({ mat, base: 0.07, amp: 0.04 });

    const height = Math.max(0.4, hl.zMax - hl.zMin);
    const zMid = (hl.zMin + hl.zMax) * 0.5;
    let mesh: THREE.Mesh;

    if (hl.kind === 'cylinder') {
      const g = new THREE.CylinderGeometry(hl.radiusMm, hl.radiusMm, height, 36);
      g.rotateX(Math.PI / 2);
      mesh = new THREE.Mesh(g, mat);
      mesh.position.set(hl.x, hl.y, zMid);
    } else {
      const g = new THREE.BoxGeometry(hl.widthMm, hl.depthMm, height);
      mesh = new THREE.Mesh(g, mat);
      mesh.position.set(hl.x, hl.y, zMid);
      mesh.rotation.z = (hl.angleDeg * Math.PI) / 180;
    }

    mesh.add(
      new THREE.LineSegments(
        new THREE.EdgesGeometry(mesh.geometry),
        new THREE.LineBasicMaterial({ color: v.severity === 'error' ? 0xfca5a5 : 0xfde68a }),
      ),
    );
    violationsGroup.add(mesh);
  }

  // 5. Max Height Envelope Ceiling Plane
  const ceilGeo = new THREE.PlaneGeometry(board.bounds.width + 12, board.bounds.height + 12);
  const ceilMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.14,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const ceilMesh = new THREE.Mesh(ceilGeo, ceilMat);
  ceilMesh.position.set(boardCenter.x, boardCenter.y, board.thicknessMm + report.config.maxHeightMm);
  ceilingGroup.add(ceilMesh);

  // 6. Rebuild silkscreen labels + 3D collision crosshairs & coordinate callouts
  rebuildOverlays(board, report);
}

function renderParametricScene(payload: ParametricPayload, resetView: boolean): void {
  clearGroup(externalShellGroup);
  clearGroup(enclosureGroup);
  if (resetView) {
    focusedViolationId = null;
    focusedComponentId = null;
  }

  renderBoardAndViolations(payload.board, payload.report, -payload.enclosure.pcbBottomZMm);

  const encGeo = new THREE.BufferGeometry();
  encGeo.setAttribute('position', new THREE.Float32BufferAttribute(payload.enclosure.positions, 3));
  encGeo.computeVertexNormals();

  const encMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    roughness: 0.25,
    metalness: 0.08,
    transparent: true,
    opacity: 0.36,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const encMesh = new THREE.Mesh(encGeo, encMat);
  encMesh.position.z = -payload.enclosure.pcbBottomZMm;
  enclosureGroup.add(encMesh);

  const encEdges = new THREE.LineSegments(
    new THREE.EdgesGeometry(encGeo, 24),
    new THREE.LineBasicMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0.55 }),
  );
  encEdges.position.z = -payload.enclosure.pcbBottomZMm;
  enclosureGroup.add(encEdges);

  applyVisibilityToggles();
  renderCommonSidebar(payload.board, payload.report);

  const metaEl = document.getElementById('mesh-meta') as HTMLElement;
  metaEl.innerHTML = [
    `外壳网格: ${payload.enclosure.validation.valid ? '水密 2-流形 ✓' : '校验异常'} · ${payload.enclosure.validation.triangleCount} 三角面`,
    `体积: ${(payload.enclosure.validation.signedVolumeMm3 / 1000).toFixed(2)} cm³ · 螺丝柱 ${payload.enclosure.standoffs.length} 个 · 开孔 ${payload.enclosure.cutouts.length} 处`,
  ].join('<br/>');

  if (resetView) setViewPreset('iso');
}

function updateTransformTargetUI(payload: ExternalPayload): void {
  const shells = payload.externalShells ?? [];
  if (selectedShellId && !shells.some((s) => s.id === selectedShellId)) {
    selectedShellId = null;
  }

  const targetLabel = document.getElementById('transform-target-label') as HTMLElement;
  const backBtn = document.getElementById('btn-select-group') as HTMLButtonElement;
  const alignBtn = document.getElementById('btn-auto-align') as HTMLButtonElement;

  const selected = selectedShellId ? shells.find((s) => s.id === selectedShellId) ?? null : null;
  if (selected) {
    targetLabel.textContent = `单壳微调：${selected.name}`;
    backBtn.classList.remove('hidden');
    alignBtn.textContent = `重置「${selected.name}」局部微调`;
    syncTransformInputs(selected.localTransform.offsetMm, selected.localTransform.rotationDeg, payload.clearanceMm);
  } else {
    targetLabel.textContent =
      shells.length > 1
        ? `整体联合变换（全部 ${shells.length} 个外壳）`
        : '整体联合变换（自动对齐基准）';
    backBtn.classList.add('hidden');
    alignBtn.textContent = '一键整体自动对齐 (Auto-Align)';
    syncTransformInputs(payload.groupTransform.offsetMm, payload.groupTransform.rotationDeg, payload.clearanceMm);
  }
}

function renderShellList(payload: ExternalPayload): void {
  const shells = payload.externalShells ?? [];
  const countEl = document.getElementById('shell-list-count') as HTMLElement;
  const listEl = document.getElementById('shell-list') as HTMLElement;
  const clearBtn = document.getElementById('btn-clear-shells') as HTMLButtonElement;

  countEl.textContent = String(shells.length);
  clearBtn.classList.toggle('hidden', shells.length === 0);
  listEl.innerHTML = '';

  if (shells.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'shell-list-empty';
    empty.textContent = '暂无已加载外壳，可一次拖入多个 .stl 文件。';
    listEl.appendChild(empty);
    return;
  }

  shells.forEach((shell, idx) => {
    const swatch = SHELL_PALETTE[idx % SHELL_PALETTE.length];
    const row = document.createElement('div');
    row.className = `shell-row${selectedShellId === shell.id ? ' selected' : ''}${shell.visible ? '' : ' dimmed'}`;

    const hitCount = shell.collidingTriangleIndices.length;
    const badgeHtml = !shell.visible
      ? `<span class="shell-hit-badge muted">已隐藏</span>`
      : hitCount > 0
        ? `<span class="shell-hit-badge hit">碰撞 ${hitCount} 面</span>`
        : `<span class="shell-hit-badge ok">0 碰撞</span>`;

    row.innerHTML = `
      <input class="shell-vis" type="checkbox" ${shell.visible ? 'checked' : ''} title="显示/隐藏此 STL" />
      <span class="shell-swatch" style="background:${swatch.css}"></span>
      <div class="shell-info">
        <div class="shell-name" title="${shell.name}">${shell.name}</div>
        <div class="shell-sub"><span>${shell.triangleCount} 面</span>${badgeHtml}</div>
      </div>
      <button class="shell-del-btn" title="删除此 STL">✕</button>
    `;

    const visInput = row.querySelector('.shell-vis') as HTMLInputElement;
    visInput.addEventListener('click', (e) => e.stopPropagation());
    visInput.addEventListener('change', () => {
      void patchExternalShell(shell.id, { visible: visInput.checked });
    });

    const delBtn = row.querySelector('.shell-del-btn') as HTMLButtonElement;
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      void deleteExternalShell(shell.id);
    });

    row.addEventListener('click', () => {
      selectedShellId = selectedShellId === shell.id ? null : shell.id;
      if (lastExternalPayload) {
        renderExternalScene(lastExternalPayload, false);
      }
    });

    listEl.appendChild(row);
  });
}

function renderExternalScene(payload: ExternalPayload, resetView: boolean): void {
  lastExternalPayload = payload;
  clearGroup(enclosureGroup);
  clearGroup(externalShellGroup);
  if (resetView) {
    focusedViolationId = null;
    focusedComponentId = null;
  }

  const shells = payload.externalShells ?? [];
  const visibleShells = shells.filter((s) => s.visible);
  const floorZ =
    visibleShells.length > 0
      ? Math.min(-2, ...visibleShells.map((s) => s.bounds.minZ))
      : -2;

  renderBoardAndViolations(payload.board, payload.report, floorZ);

  const loadedLabel = document.getElementById('stl-loaded-name') as HTMLElement;
  const metaEl = document.getElementById('external-mesh-meta') as HTMLElement;

  renderShellList(payload);
  updateTransformTargetUI(payload);

  // Sync Auto-Mate vs Keep-Relative toggle & Seam Gap input
  document.getElementById('btn-mode-automate')?.classList.toggle('active', payload.alignMode === 'auto-mate');
  document.getElementById('btn-mode-relative')?.classList.toggle('active', payload.alignMode !== 'auto-mate');
  const seamRow = document.getElementById('seam-gap-row');
  if (seamRow) seamRow.classList.toggle('hidden', payload.alignMode !== 'auto-mate');
  const seamInput = document.getElementById('ext-seam-gap') as HTMLInputElement | null;
  if (seamInput && document.activeElement !== seamInput) {
    seamInput.value = String(Number((payload.seamGapMm ?? 0).toFixed(2)));
  }

  if (shells.length > 0) {
    const totalTris = visibleShells.reduce((acc, s) => acc + s.triangleCount, 0);
    loadedLabel.textContent = `已加载 ${shells.length} 个 STL（可见 ${visibleShells.length} 个，共 ${totalTris} 面）· 可继续追加`;

    shells.forEach((shell, idx) => {
      if (!shell.visible) return;
      const palette = SHELL_PALETTE[idx % SHELL_PALETTE.length];
      const hitSet = new Set(shell.collidingTriangleIndices);
      const safePositions: number[] = [];
      const hitPositions: number[] = [];
      const pos = shell.positions;

      for (let t = 0; t < shell.triangleCount; t++) {
        const base = t * 9;
        const target = hitSet.has(t) ? hitPositions : safePositions;
        for (let k = 0; k < 9; k++) {
          target.push(pos[base + k]);
        }
      }

      // Full shell crease edges for crisp structural visibility
      const fullGeo = new THREE.BufferGeometry();
      fullGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      const edgeLines = new THREE.LineSegments(
        new THREE.EdgesGeometry(fullGeo, 22),
        new THREE.LineBasicMaterial({
          color: selectedShellId === shell.id ? 0xfacc15 : palette.edge,
          transparent: true,
          opacity: selectedShellId === shell.id ? 0.78 : 0.38,
        }),
      );
      externalShellGroup.add(edgeLines);

      // Non-colliding translucent shell surface
      if (safePositions.length > 0) {
        const safeGeo = new THREE.BufferGeometry();
        safeGeo.setAttribute('position', new THREE.Float32BufferAttribute(safePositions, 3));
        safeGeo.computeVertexNormals();
        const safeMat = new THREE.MeshStandardMaterial({
          color: palette.hex,
          roughness: 0.28,
          metalness: 0.08,
          transparent: true,
          opacity: 0.24,
          side: THREE.DoubleSide,
          depthWrite: false,
        });
        externalShellGroup.add(new THREE.Mesh(safeGeo, safeMat));
      }

      // Colliding local triangles ONLY: vivid pulsing crimson + bright red edge enhancement!
      if (hitPositions.length > 0) {
        const hitGeo = new THREE.BufferGeometry();
        hitGeo.setAttribute('position', new THREE.Float32BufferAttribute(hitPositions, 3));
        hitGeo.computeVertexNormals();

        const hitMat = new THREE.MeshStandardMaterial({
          color: 0xff1e38,
          emissive: 0xef4444,
          emissiveIntensity: 0.85,
          roughness: 0.25,
          metalness: 0.1,
          transparent: true,
          opacity: 0.86,
          side: THREE.DoubleSide,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        });
        pulsingMaterials.push({ mat: hitMat, base: 0.8, amp: 0.15 });
        const hitMesh = new THREE.Mesh(hitGeo, hitMat);
        hitMesh.renderOrder = 6;
        externalShellGroup.add(hitMesh);

        const hitWire = new THREE.LineSegments(
          new THREE.WireframeGeometry(hitGeo),
          new THREE.LineBasicMaterial({ color: 0xff4d6d, transparent: true, opacity: 0.95 }),
        );
        hitWire.renderOrder = 7;
        externalShellGroup.add(hitWire);

        const hitCrease = new THREE.LineSegments(
          new THREE.EdgesGeometry(hitGeo, 15),
          new THREE.LineBasicMaterial({ color: 0xffd6de, transparent: true, opacity: 0.9 }),
        );
        hitCrease.renderOrder = 8;
        externalShellGroup.add(hitCrease);
      }
    });

    const cs = payload.report.externalShell;
    const supportMap: Record<string, string> = {
      'standoff-pad': '螺丝柱支撑面',
      'inner-floor': '内腔底面',
      'bottom-aabb': '底面外包络',
      manual: '手动偏移',
    };
    const b = payload.externalShell?.bounds;
    const am = payload.autoMate;
    const metaLines: string[] = [];
    if (am) {
      metaLines.push(
        `分体合缝: 底[${am.bottomShellName}] + 上[${am.topShellName}] · 原始Z重叠 ${Math.round(am.zOverlapRatio * 100)}%`,
      );
      metaLines.push(
        `分型面: bottomRimZ=${am.bottomRimRawZMm}mm(装配 ${am.bottomRimWorldZMm}mm) ↔ topRimZ=${am.topRimRawZMm}mm(落位 ${am.topRimWorldZMm}mm, 间隙 ${am.seamGapMm}mm)`,
      );
    } else {
      metaLines.push(
        `对齐基准: ${supportMap[payload.supportSource] ?? payload.supportSource}${b ? ` · 联合包络 ${b.sizeX.toFixed(1)}×${b.sizeY.toFixed(1)}×${b.sizeZ.toFixed(1)} mm` : ''}`,
      );
    }
    metaLines.push(
      cs
        ? `联合 SAT 检测: 命中 ${cs.collidingTriangleCount}/${cs.totalShellTriangles} 三角面 (${cs.collidingItemCount} 处冲突) · 耗时 ${(cs.bvhBuildMs + cs.queryMs).toFixed(2)}ms`
        : '当前无可见外壳参与碰撞检测。',
    );
    metaEl.innerHTML = metaLines.join('<br/>');
  } else {
    loadedLabel.textContent = '支持 Binary / ASCII STL 与分体上下壳联合装配';
    metaEl.textContent = '请上传或拖入一个或多个外部 .stl 外壳文件，或使用 CLI `eprj-mcad preview <project> --shell top.stl --shell bottom.stl` 启动。';
  }

  applyVisibilityToggles();
  renderCommonSidebar(payload.board, payload.report);
  if (resetView) setViewPreset('iso');
}

function renderCommonSidebar(board: BoardData, report: ReportData): void {
  (document.getElementById('project-title') as HTMLElement).textContent = `${board.projectName} · ${board.boardName}`;

  const badge = document.getElementById('status-badge') as HTMLElement;
  badge.textContent = report.passed ? 'ALL PASS' : `FAIL (${report.summary.errorCount} ERR)`;
  badge.className = `badge ${report.passed ? 'badge-pass' : 'badge-fail'}`;

  (document.getElementById('stat-size') as HTMLElement).textContent = `${board.bounds.width.toFixed(1)} × ${board.bounds.height.toFixed(1)} mm`;
  (document.getElementById('stat-comps') as HTMLElement).textContent = `${report.summary.totalComponents} 个`;
  (document.getElementById('stat-holes') as HTMLElement).textContent = `${report.summary.totalMountingHoles} 个`;
  (document.getElementById('stat-height') as HTMLElement).textContent = `${report.summary.maxComponentHeightMm.toFixed(1)} mm`;

  const modelStatsBar = document.getElementById('model-stats-bar');
  const ms = board.metadata?.modelLoadingStats;
  if (modelStatsBar) {
    if (ms && ms.totalComponents > 0) {
      const realCount = ms.localObj + ms.lcscObj + ms.edaCliObj;
      const parts: string[] = [];
      if (ms.lcscObj > 0) parts.push(`LCSC实模 ${ms.lcscObj}`);
      if (ms.localObj > 0) parts.push(`本地OBJ ${ms.localObj}`);
      if (ms.edaCliObj > 0) parts.push(`EDA导出 ${ms.edaCliObj}`);
      if (ms.procedural > 0) parts.push(`程序化 ${ms.procedural}`);
      if (ms.box > 0) parts.push(`占位 ${ms.box}`);
      modelStatsBar.textContent = `3D 模型: ${parts.join(' · ')}${realCount > 0 ? ` (复用 ${ms.uniqueAssets} 资产)` : ''}`;
      modelStatsBar.classList.remove('hidden');
    } else {
      modelStatsBar.classList.add('hidden');
    }
  }

  (document.getElementById('violation-count') as HTMLElement).textContent = String(report.violations.length);

  const listEl = document.getElementById('violation-list') as HTMLElement;
  listEl.innerHTML = '';

  if (report.violations.length === 0) {
    const ok = document.createElement('div');
    ok.className = 'empty-pass';
    ok.textContent =
      activeMode === 'external'
        ? '✓ 外部 STL 外壳与 PCB 及所有元器件 0 穿模干涉，装配空间安全通过。'
        : '✓ 螺帽禁布区、板边接口外探/法向、内腔限高全部通过预检，可直接导出 3D 打印外壳。';
    listEl.appendChild(ok);
  } else {
    for (const v of report.violations) {
      const card = document.createElement('div');
      card.className = `violation-card ${v.severity}${focusedViolationId === v.id ? ' active' : ''}`;
      const triTag = v.collidingTriangleIndices?.length
        ? ` · 命中 ${v.collidingTriangleIndices.length} 面`
        : '';
      const shellBadge = v.shellName ? `<span class="v-shell-tag">${v.shellName}</span>` : '';
      card.innerHTML = `
        <div class="v-head">
          <span class="v-id">${v.id}${triTag}${shellBadge}</span>
          <span class="v-rule">${v.ruleName}</span>
        </div>
        <div class="v-msg">${v.message}</div>
        <div class="v-fix">建议: ${v.suggestion}</div>
      `;
      card.addEventListener('click', () => {
        document.querySelectorAll('.violation-card.active').forEach((el) => el.classList.remove('active'));
        card.classList.add('active');
        focusedViolationId = v.id;
        focusedComponentId = v.componentId ?? null;
        applyFocusedComponentHighlight();

        const target = cadToWorld(v.focusPoint.x, v.focusPoint.y, v.focusPoint.z);
        const camPos = target.clone().add(new THREE.Vector3(18, 20, 22));
        animateCameraTo(target, camPos, 520);

        const toast = document.getElementById('focus-toast') as HTMLElement;
        toast.textContent = `已聚焦 ${v.id} (${v.ruleName})：${v.suggestion}`;
        toast.classList.remove('hidden');
      });
      listEl.appendChild(card);
    }
  }
}

function syncTransformInputs(offset: Vec3, rot: Vec3, clearance: number): void {
  const setPair = (id: string, val: number) => {
    const rounded = Number(val.toFixed(2));
    const numEl = document.getElementById(id) as HTMLInputElement | null;
    const rangeEl = document.getElementById(`${id}-range`) as HTMLInputElement | null;
    if (numEl) numEl.value = String(rounded);
    if (rangeEl) rangeEl.value = String(Math.max(Number(rangeEl.min), Math.min(Number(rangeEl.max), rounded)));
  };
  setPair('ext-ox', offset.x);
  setPair('ext-oy', offset.y);
  setPair('ext-oz', offset.z);
  (document.getElementById('ext-rx') as HTMLInputElement).value = String(Number(rot.x.toFixed(1)));
  (document.getElementById('ext-ry') as HTMLInputElement).value = String(Number(rot.y.toFixed(1)));
  (document.getElementById('ext-rz') as HTMLInputElement).value = String(Number(rot.z.toFixed(1)));
  (document.getElementById('ext-clearance') as HTMLInputElement).value = String(Number(clearance.toFixed(2)));
}

function getParamQuery(): string {
  const maxHeight = (document.getElementById('input-max-height') as HTMLInputElement).value;
  const wall = (document.getElementById('input-wall') as HTMLInputElement).value;
  const clearance = (document.getElementById('input-clearance') as HTMLInputElement).value;
  const wallH = (document.getElementById('input-wall-height') as HTMLInputElement).value;
  return new URLSearchParams({
    maxHeight,
    wallThickness: wall,
    clearance,
    wallHeightAbovePcb: wallH,
  }).toString();
}

function getExternalQuery(autoAlign = false): string {
  const q = new URLSearchParams({
    ox: (document.getElementById('ext-ox') as HTMLInputElement).value,
    oy: (document.getElementById('ext-oy') as HTMLInputElement).value,
    oz: (document.getElementById('ext-oz') as HTMLInputElement).value,
    rx: (document.getElementById('ext-rx') as HTMLInputElement).value,
    ry: (document.getElementById('ext-ry') as HTMLInputElement).value,
    rz: (document.getElementById('ext-rz') as HTMLInputElement).value,
    clearance: (document.getElementById('ext-clearance') as HTMLInputElement).value,
  });
  if (selectedShellId) q.set('shellId', selectedShellId);
  if (autoAlign) q.set('autoAlign', '1');
  return q.toString();
}

function applyVisibilityToggles(): void {
  const showShell = (document.getElementById('toggle-enclosure') as HTMLInputElement).checked;
  showCollisionMarkers = (document.getElementById('toggle-collision-markers') as HTMLInputElement).checked;
  enclosureGroup.visible = activeMode === 'parametric' && showShell;
  externalShellGroup.visible = activeMode === 'external' && showShell;
  keepoutGroup.visible = (document.getElementById('toggle-keepouts') as HTMLInputElement).checked;
  ceilingGroup.visible = (document.getElementById('toggle-ceiling') as HTMLInputElement).checked;
  collisionMarkersGroup.visible = showCollisionMarkers;
  updateProjectedOverlays();
}

function setViewPreset(mode: 'iso' | 'top' | 'bottom' | 'front'): void {
  const target = new THREE.Vector3(0, 4, 0);
  const d = boardDiag * 1.15;
  if (mode === 'top') {
    animateCameraTo(new THREE.Vector3(0, 1.6, 0), new THREE.Vector3(0, d * 1.32, 0.01));
  } else if (mode === 'bottom') {
    animateCameraTo(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, -d * 1.28, 0.01));
  } else if (mode === 'front') {
    animateCameraTo(target, new THREE.Vector3(0, d * 0.28, d * 1.15));
  } else {
    animateCameraTo(target, new THREE.Vector3(d * 0.72, d * 0.78, d * 0.85));
  }
}

function switchMode(mode: WorkbenchMode, resetView = false): void {
  activeMode = mode;
  focusedViolationId = null;
  focusedComponentId = null;
  document.getElementById('tab-parametric')?.classList.toggle('active', mode === 'parametric');
  document.getElementById('tab-external')?.classList.toggle('active', mode === 'external');
  document.getElementById('panel-parametric')?.classList.toggle('hidden', mode !== 'parametric');
  document.getElementById('panel-external')?.classList.toggle('hidden', mode !== 'external');
  document.getElementById('parametric-actions')?.classList.toggle('hidden', mode !== 'parametric');
  (document.getElementById('toggle-enclosure-label') as HTMLElement).textContent =
    mode === 'external' ? '显示外部 STL 外壳' : '叠加透明 3D 外壳';
  (document.getElementById('violations-heading') as HTMLElement).textContent =
    mode === 'external' ? '3D 装配干涉警报列表' : '机电干涉警报列表';
  document.getElementById('focus-toast')?.classList.add('hidden');

  if (mode === 'parametric') {
    void loadParametricScene(resetView);
  } else {
    // 'sync' preserves server's preloaded Auto-Align transform instead of overwriting with default 0,0,0
    void loadExternalScene('sync', resetView);
  }
}

async function loadParametricScene(resetView: boolean): Promise<ParametricPayload> {
  // On initial load (`resetView`), fetch server defaults (honoring CLI flags like --max-height)
  const res = await fetch(resetView ? './api/scene' : `./api/scene?${getParamQuery()}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const payload = (await res.json()) as ParametricPayload;
  if (resetView) {
    (document.getElementById('input-max-height') as HTMLInputElement).value = String(payload.report.config.maxHeightMm);
    (document.getElementById('input-wall') as HTMLInputElement).value = String(payload.enclosure.config.wallThicknessMm);
    (document.getElementById('input-clearance') as HTMLInputElement).value = String(payload.enclosure.config.clearanceMm);
    (document.getElementById('input-wall-height') as HTMLInputElement).value = String(payload.enclosure.config.wallHeightAbovePcbMm);
  }
  renderParametricScene(payload, resetView);
  return payload;
}

async function loadExternalScene(action: 'sync' | 'autoAlign' | 'applyInputs', resetView = false): Promise<void> {
  const url =
    action === 'sync'
      ? './api/external-scene'
      : `./api/external-scene?${getExternalQuery(action === 'autoAlign')}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const payload = (await res.json()) as ExternalPayload;
  renderExternalScene(payload, resetView);
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function uploadExternalStlFiles(fileList: FileList | File[]): Promise<void> {
  const files = Array.from(fileList).filter((f) => f.size > 0);
  if (files.length === 0) return;

  const hadShells = (lastExternalPayload?.externalShells.length ?? 0) > 0;
  const clearance = Number((document.getElementById('ext-clearance') as HTMLInputElement).value || '0.2');

  const items = await Promise.all(
    files.map(async (f) => ({
      filename: f.name,
      base64: arrayBufferToBase64(await f.arrayBuffer()),
    })),
  );

  const res = await fetch(`./api/external-shells?clearance=${encodeURIComponent(String(clearance))}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ files: items, clearanceMm: clearance }),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`STL 追加上传解析失败: ${errText}`);
  }
  const payload = (await res.json()) as ExternalPayload;
  renderExternalScene(payload, !hadShells);
}

async function patchExternalShell(
  shellId: string,
  patch: { visible?: boolean; offsetMm?: Vec3; rotationDeg?: Vec3; resetLocal?: boolean },
): Promise<void> {
  const res = await fetch(`./api/external-shells/${encodeURIComponent(shellId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const payload = (await res.json()) as ExternalPayload;
  renderExternalScene(payload, false);
}

async function deleteExternalShell(shellId: string): Promise<void> {
  if (selectedShellId === shellId) selectedShellId = null;
  const res = await fetch(`./api/external-shells/${encodeURIComponent(shellId)}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const payload = (await res.json()) as ExternalPayload;
  renderExternalScene(payload, false);
}

async function clearAllExternalShells(): Promise<void> {
  selectedShellId = null;
  const res = await fetch('./api/external-shells', { method: 'DELETE' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const payload = (await res.json()) as ExternalPayload;
  renderExternalScene(payload, false);
}

function scheduleExternalUpdate(): void {
  if (debounceTimer !== null) window.clearTimeout(debounceTimer);
  debounceTimer = window.setTimeout(() => {
    debounceTimer = null;
    if (activeMode === 'external') {
      void loadExternalScene('applyInputs', false);
    }
  }, 55);
}

// Mode tab events
document.getElementById('tab-parametric')?.addEventListener('click', () => switchMode('parametric', false));
document.getElementById('tab-external')?.addEventListener('click', () => switchMode('external', false));

// Visibility & Silkscreen 3-state controls
document.getElementById('toggle-enclosure')?.addEventListener('change', applyVisibilityToggles);
document.getElementById('toggle-keepouts')?.addEventListener('change', applyVisibilityToggles);
document.getElementById('toggle-ceiling')?.addEventListener('change', applyVisibilityToggles);
document.getElementById('toggle-collision-markers')?.addEventListener('change', applyVisibilityToggles);

document.querySelectorAll<HTMLButtonElement>('.seg-btn[data-comp-style]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const nextStyle = btn.dataset.compStyle as ComponentStyleMode;
    componentStyleMode = nextStyle;
    document.querySelectorAll('.seg-btn[data-comp-style]').forEach((b) => b.classList.toggle('active', b === btn));
    applyComponentStyleMode();
  });
});

document.querySelectorAll<HTMLButtonElement>('.seg-btn[data-silk-mode]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const nextMode = btn.dataset.silkMode as SilkscreenMode;
    silkscreenMode = nextMode;
    document.querySelectorAll('.seg-btn[data-silk-mode]').forEach((b) => b.classList.toggle('active', b === btn));
    updateProjectedOverlays();
  });
});

// Parametric events
document.getElementById('btn-apply-params')?.addEventListener('click', () => void loadParametricScene(false));
document.getElementById('btn-download-stl')?.addEventListener('click', () => {
  window.location.href = `./api/enclosure.stl?${getParamQuery()}`;
});
document.getElementById('btn-download-dxf')?.addEventListener('click', () => {
  window.location.href = `./api/enclosure.dxf?${getParamQuery()}`;
});

// External STL upload (multi-file click + drag & drop append)
const dropzone = document.getElementById('stl-dropzone') as HTMLDivElement;
const fileInput = document.getElementById('stl-file-input') as HTMLInputElement;
dropzone.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => {
  if (fileInput.files && fileInput.files.length > 0) {
    const selected = Array.from(fileInput.files);
    fileInput.value = '';
    void uploadExternalStlFiles(selected);
  }
});
dropzone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropzone.classList.add('dragover');
});
dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
dropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropzone.classList.remove('dragover');
  if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
    void uploadExternalStlFiles(e.dataTransfer.files);
  }
});

document.getElementById('btn-clear-shells')?.addEventListener('click', () => {
  void clearAllExternalShells();
});

document.getElementById('btn-select-group')?.addEventListener('click', () => {
  selectedShellId = null;
  if (lastExternalPayload) {
    renderExternalScene(lastExternalPayload, false);
  }
});

// External alignment sliders & inputs
for (const axisId of ['ext-ox', 'ext-oy', 'ext-oz']) {
  const rangeEl = document.getElementById(`${axisId}-range`) as HTMLInputElement;
  const numEl = document.getElementById(axisId) as HTMLInputElement;
  rangeEl.addEventListener('input', () => {
    numEl.value = rangeEl.value;
    scheduleExternalUpdate();
  });
  numEl.addEventListener('input', () => {
    rangeEl.value = numEl.value;
    scheduleExternalUpdate();
  });
}

for (const rotId of ['ext-rx', 'ext-ry', 'ext-rz', 'ext-clearance']) {
  document.getElementById(rotId)?.addEventListener('input', scheduleExternalUpdate);
}

document.querySelectorAll<HTMLButtonElement>('.rot-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const axis = btn.dataset.axis!;
    const delta = Number(btn.dataset.delta ?? 90);
    const input = document.getElementById(`ext-${axis}`) as HTMLInputElement;
    const next = (((Number(input.value) || 0) + delta) % 360 + 360) % 360;
    input.value = String(next);
    void loadExternalScene('applyInputs', false);
  });
});

document.getElementById('btn-auto-align')?.addEventListener('click', () => {
  void loadExternalScene('autoAlign', false);
});

document.querySelectorAll<HTMLButtonElement>('.align-mode-btn[data-align-mode]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const mode = btn.dataset.alignMode as 'auto-mate' | 'keep-relative';
    selectedShellId = null;
    const seamGap = (document.getElementById('ext-seam-gap') as HTMLInputElement | null)?.value ?? '0';
    const res = await fetch(
      `./api/external-scene?alignMode=${encodeURIComponent(mode)}&seamGap=${encodeURIComponent(seamGap)}`,
    );
    if (res.ok) {
      renderExternalScene((await res.json()) as ExternalPayload, false);
    }
  });
});

document.getElementById('ext-seam-gap')?.addEventListener('input', () => {
  if (debounceTimer !== null) window.clearTimeout(debounceTimer);
  debounceTimer = window.setTimeout(async () => {
    debounceTimer = null;
    const seamGap = (document.getElementById('ext-seam-gap') as HTMLInputElement).value;
    const res = await fetch(`./api/external-scene?seamGap=${encodeURIComponent(seamGap)}`);
    if (res.ok) {
      renderExternalScene((await res.json()) as ExternalPayload, false);
    }
  }, 55);
});

// View camera presets
document.getElementById('view-iso')?.addEventListener('click', () => setViewPreset('iso'));
document.getElementById('view-top')?.addEventListener('click', () => setViewPreset('top'));
document.getElementById('view-bottom')?.addEventListener('click', () => setViewPreset('bottom'));
document.getElementById('view-front')?.addEventListener('click', () => setViewPreset('front'));
document.getElementById('view-reset')?.addEventListener('click', () => {
  document.getElementById('focus-toast')?.classList.add('hidden');
  document.querySelectorAll('.violation-card.active').forEach((el) => el.classList.remove('active'));
  focusedViolationId = null;
  focusedComponentId = null;
  applyFocusedComponentHighlight();
  setViewPreset('iso');
});

// 3D click-to-pick component inspector (distinguishes click from orbit drag via 5px threshold)
const raycaster = new THREE.Raycaster();
const pointerNdc = new THREE.Vector2();
let pointerDownPos: { x: number; y: number } | null = null;

renderer.domElement.addEventListener('pointerdown', (e) => {
  if (e.button === 0) pointerDownPos = { x: e.clientX, y: e.clientY };
});
renderer.domElement.addEventListener('pointerup', (e) => {
  if (!pointerDownPos || e.button !== 0) return;
  const dist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
  pointerDownPos = null;
  if (dist > 5) return;

  const rect = renderer.domElement.getBoundingClientRect();
  pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointerNdc, camera);
  const hits = raycaster.intersectObjects(componentsGroup.children, true);
  let pickedId: string | null = null;
  for (const h of hits) {
    let cur: THREE.Object3D | null = h.object;
    while (cur && cur !== componentsGroup) {
      if (typeof cur.userData?.componentId === 'string') {
        pickedId = cur.userData.componentId;
        break;
      }
      cur = cur.parent;
    }
    if (pickedId) break;
  }
  focusedComponentId = pickedId;
  applyFocusedComponentHighlight();
});

window.addEventListener('resize', () => {
  camera.aspect = container.clientWidth / container.clientHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(container.clientWidth, container.clientHeight);
  updateProjectedOverlays();
});

function animate(now: number): void {
  requestAnimationFrame(animate);
  if (camAnim) {
    const t = Math.min(1, (now - camAnim.startTime) / camAnim.durationMs);
    const ease = 1 - Math.pow(1 - t, 3);
    camera.position.lerpVectors(camAnim.startPos, camAnim.endPos, ease);
    controls.target.lerpVectors(camAnim.startTarget, camAnim.endTarget, ease);
    if (t >= 1) camAnim = null;
  }

  const wave = Math.sin(now * 0.006);
  for (const item of pulsingMaterials) {
    item.mat.opacity = item.base + item.amp * wave;
  }

  // Hide floor grid automatically when orbiting underneath the PCB so Bottom View stays crisp and unobstructed
  if (gridHelper) {
    gridHelper.visible = camera.position.y >= -1.0;
  }

  controls.update();
  renderer.render(scene, camera);
  updateProjectedOverlays();
}

// Lightweight inspection API for automated multi-angle QA & camera framing
(globalThis as Record<string, unknown>).__eprjViewer = {
  isModelsReady: () => pendingModelLoads === 0,
  getPendingModelLoads: () => pendingModelLoads,
  setViewPreset: (m: 'iso' | 'top' | 'bottom' | 'front') => setViewPreset(m),
  setCameraCad: (target: Vec3, eye: Vec3) => {
    camAnim = null;
    controls.target.copy(cadToWorld(target.x, target.y, target.z));
    camera.position.copy(cadToWorld(eye.x, eye.y, eye.z));
    controls.update();
    renderer.render(scene, camera);
    updateProjectedOverlays();
  },
  selectComponentByDesignator: (designator: string) => {
    for (const [id, vis] of componentVisuals.entries()) {
      if (vis.comp.designator.toUpperCase() === designator.toUpperCase()) {
        focusedComponentId = id;
        applyFocusedComponentHighlight();
        return true;
      }
    }
    return false;
  },
  setComponentStyle: (style: ComponentStyleMode) => {
    componentStyleMode = style;
    document.querySelectorAll<HTMLButtonElement>('.seg-btn[data-comp-style]').forEach((b) => {
      b.classList.toggle('active', b.dataset.compStyle === style);
    });
    applyComponentStyleMode();
  },
  setSilkscreenMode: (mode: SilkscreenMode) => {
    silkscreenMode = mode;
    document.querySelectorAll<HTMLButtonElement>('.seg-btn[data-silk-mode]').forEach((b) => {
      b.classList.toggle('active', b.dataset.silkMode === mode);
    });
    updateProjectedOverlays();
  },
};

async function bootstrap(): Promise<void> {
  const initial = await loadParametricScene(true);
  if (initial.initialMode === 'external' && initial.externalShellLoaded) {
    switchMode('external', true);
  }
}

requestAnimationFrame(animate);
void bootstrap();
