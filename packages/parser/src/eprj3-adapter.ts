import { promises as fs } from 'node:fs';
import path from 'node:path';
import type {
  BoardAdapter,
  BoardGeometry,
  BoardSide,
  Component3D,
  ComponentCategory,
  ConnectorType,
  EdgeConnector,
  MountingHole,
  ParseOptions,
  Point2D,
} from './ir.js';
import { type DocSection, parseEasyEdaLog } from './eprj3-log.js';
import {
  computeBounds,
  decodeSinglePolygonMil,
  degToRad,
  dot2,
  ensureCCW,
  ensureCW,
  findNearestBoardEdge,
  MIL_TO_MM,
  milToMm,
  normalizeAngleDeg,
  stitchSegmentsToLoop,
  tessellateArc,
} from './geometry-utils.js';
import { classifyScrewSpec, type ConnectorProfile, lookupFootprintSpec } from './footprint-db.js';

const PARSER_VERSION = '1.0.0';

interface FootprintBBoxInfo {
  uuid: string;
  title: string;
  widthMm: number;
  depthMm: number;
  hasGeometry: boolean;
}

function asNumber(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function asString(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

function parseMmString(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const m = trimmed.match(/^(-?\d+(?:\.\d+)?)\s*(mm|mil|cm)?$/i);
  if (!m) return null;
  const val = Number(m[1]);
  if (!Number.isFinite(val)) return null;
  const unit = (m[2] ?? 'mm').toLowerCase();
  if (unit === 'mil') return val * MIL_TO_MM;
  if (unit === 'cm') return val * 10;
  return val;
}

function parseMatingDirOverride(raw: string | undefined): Point2D | null {
  if (!raw) return null;
  switch (raw.trim().toUpperCase()) {
    case '+X':
    case 'RIGHT':
      return { x: 1, y: 0 };
    case '-X':
    case 'LEFT':
      return { x: -1, y: 0 };
    case '+Y':
    case 'TOP':
    case 'UP':
      return { x: 0, y: 1 };
    case '-Y':
    case 'BOTTOM':
    case 'DOWN':
      return { x: 0, y: -1 };
    default:
      return null;
  }
}

function parse3DTransform(raw: string | undefined): { sizeXMm: number; sizeYMm: number; sizeZMm: number } | null {
  if (!raw || raw.startsWith('v2:')) return null;
  const parts = raw.split(',').map((s) => Number(s.trim()));
  if (parts.length < 3 || parts.slice(0, 3).some((n) => !Number.isFinite(n))) return null;
  const [sx, sy, sz] = parts;
  if (sx === 0 && sy === 0 && sz === 0) return null;
  return {
    sizeXMm: sx > 0 ? milToMm(sx) : 0,
    sizeYMm: sy > 0 ? milToMm(sy) : 0,
    sizeZMm: sz > 0 ? milToMm(sz) : 0,
  };
}

function extractFootprintBBox(section: DocSection): FootprintBBoxInfo {
  let title = '';
  const pts: Point2D[] = [];

  for (const atom of section.atoms) {
    const d = atom.data;
    if (!d) continue;

    if (atom.type === 'META') {
      title = asString(d.title);
      continue;
    }

    if (atom.type === 'PAD') {
      const cx = milToMm(asNumber(d.centerX));
      const cy = milToMm(asNumber(d.centerY));
      const defPad = d.defaultPad as Record<string, unknown> | undefined;
      const pw = milToMm(asNumber(defPad?.width, 20)) / 2;
      const ph = milToMm(asNumber(defPad?.height, 20)) / 2;
      pts.push({ x: cx - pw, y: cy - ph }, { x: cx + pw, y: cy + ph });
      continue;
    }

    const layerId = asNumber(d.layerId, -1);
    const isShapeLayer = layerId === 48 || layerId === 9 || layerId === 10 || layerId === 3 || layerId === 4;
    if (!isShapeLayer) continue;

    if (atom.type === 'LINE') {
      pts.push(
        { x: milToMm(asNumber(d.startX)), y: milToMm(asNumber(d.startY)) },
        { x: milToMm(asNumber(d.endX)), y: milToMm(asNumber(d.endY)) },
      );
    } else if (atom.type === 'POLY') {
      pts.push(...decodeSinglePolygonMil(d.path));
    } else if (atom.type === 'REGION' && Array.isArray(d.path)) {
      for (const sub of d.path) {
        pts.push(...decodeSinglePolygonMil(sub));
      }
    }
  }

  if (pts.length < 2) {
    return { uuid: section.uuid, title, widthMm: 0, depthMm: 0, hasGeometry: false };
  }
  const b = computeBounds(pts);
  return {
    uuid: section.uuid,
    title,
    widthMm: b.width,
    depthMm: b.height,
    hasGeometry: b.width > 0.1 && b.height > 0.1,
  };
}

function extractBoardOutline(pcbSection: DocSection, warnings: string[]): { outline: Point2D[]; cutouts: Point2D[][] } {
  // Priority 1: Singleton BOARD primitive (TPcbBoard)
  const boardAtom = pcbSection.atoms.find((a) => a.type === 'BOARD' && a.data && Array.isArray(a.data.path));
  if (boardAtom?.data && Array.isArray(boardAtom.data.path)) {
    const complexPath = boardAtom.data.path as unknown[];
    const rings = complexPath
      .map((sub) => decodeSinglePolygonMil(sub))
      .filter((ring) => ring.length >= 3);
    if (rings.length > 0) {
      return {
        outline: ensureCCW(rings[0]),
        cutouts: rings.slice(1).map((r) => ensureCW(r)),
      };
    }
  }

  // Priority 2: POLY with polyType === BOARD_OUTLINE or layerId === 11 (Outline)
  const outlinePolys = pcbSection.atoms
    .filter((a) => a.type === 'POLY' && a.data && (a.data.polyType === 'BOARD_OUTLINE' || asNumber(a.data.layerId) === 11))
    .map((a) => decodeSinglePolygonMil(a.data!.path))
    .filter((ring) => ring.length >= 3);

  if (outlinePolys.length > 0) {
    outlinePolys.sort((a, b) => Math.abs(computeBounds(b).width * computeBounds(b).height) - Math.abs(computeBounds(a).width * computeBounds(a).height));
    return {
      outline: ensureCCW(outlinePolys[0]),
      cutouts: outlinePolys.slice(1).map((r) => ensureCW(r)),
    };
  }

  // Priority 3: Stitch LINE and ARC segments on layerId === 11 (Outline)
  const chains: Point2D[][] = [];
  for (const atom of pcbSection.atoms) {
    if (!atom.data || asNumber(atom.data.layerId) !== 11) continue;
    if (atom.type === 'LINE') {
      chains.push([
        { x: milToMm(asNumber(atom.data.startX)), y: milToMm(asNumber(atom.data.startY)) },
        { x: milToMm(asNumber(atom.data.endX)), y: milToMm(asNumber(atom.data.endY)) },
      ]);
    } else if (atom.type === 'ARC') {
      const start = { x: milToMm(asNumber(atom.data.startX)), y: milToMm(asNumber(atom.data.startY)) };
      const end = { x: milToMm(asNumber(atom.data.endX)), y: milToMm(asNumber(atom.data.endY)) };
      chains.push([start, ...tessellateArc(start, end, asNumber(atom.data.angle))]);
    }
  }
  if (chains.length > 0) {
    const stitched = stitchSegmentsToLoop(chains);
    if (stitched.length >= 3) {
      return { outline: stitched, cutouts: [] };
    }
  }

  warnings.push('No explicit BOARD or Outline (layer 11) found; falling back to default 50x40mm rectangle.');
  return {
    outline: [
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 50, y: 40 },
      { x: 0, y: 40 },
    ],
    cutouts: [],
  };
}

function extractThicknessMm(pcbSection: DocSection, defaultThicknessMm: number): number {
  let totalRaw = 0;
  let found = false;
  let hasCopperOrMaskLayer = false;

  for (const atom of pcbSection.atoms) {
    if (atom.type !== 'LAYER_PHYS' || !atom.data) continue;
    const rawThick = asNumber(atom.data.thickness, 0);
    if (rawThick <= 0) continue;
    totalRaw += rawThick;
    found = true;

    // Parse layerId from keyed id `["LAYER_PHYS", layerId]`
    try {
      const parsedId = JSON.parse(atom.id);
      if (Array.isArray(parsedId) && parsedId.length >= 2) {
        const lid = Number(parsedId[1]);
        if (lid === 1 || lid === 2 || lid === 5 || lid === 6) {
          hasCopperOrMaskLayer = true;
        }
      }
    } catch {
      // Ignore non-array IDs
    }
  }

  if (!found) return defaultThicknessMm;

  // Real EasyEDA Pro .epcb2 stores LAYER_PHYS.thickness in mil (e.g. 62.994 mil = 1.600 mm across copper+mask+FR4).
  // Retain compatibility with synthetic single-substrate fixtures written in 0.1mm units (e.g. 16 = 1.6mm).
  const thicknessMm = hasCopperOrMaskLayer || totalRaw > 25 ? totalRaw * MIL_TO_MM : totalRaw / 10;

  if (thicknessMm >= 0.2 && thicknessMm <= 10) {
    return Number(thicknessMm.toFixed(3));
  }
  return defaultThicknessMm;
}

function rotateVec(v: Point2D, angleDeg: number): Point2D {
  const rad = degToRad(angleDeg);
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return {
    x: Number((v.x * c - v.y * s).toFixed(6)),
    y: Number((v.x * s + v.y * c).toFixed(6)),
  };
}

async function resolveProjectFiles(targetPath: string, boardFile?: string): Promise<{
  projectDir: string;
  projectName: string;
  epcb2Path: string;
  extraLibFiles: string[];
  sourceFormat: 'eprj3' | 'epcb2';
}> {
  const absPath = path.resolve(targetPath);
  const stat = await fs.stat(absPath);

  if (stat.isFile()) {
    const ext = path.extname(absPath).toLowerCase();
    if (ext === '.epcb2' || ext === '.epcb') {
      return {
        projectDir: path.dirname(absPath),
        projectName: path.basename(absPath, ext),
        epcb2Path: absPath,
        extraLibFiles: [],
        sourceFormat: 'epcb2',
      };
    }
    if (ext === '.eprj3') {
      return resolveProjectFiles(path.dirname(absPath), boardFile);
    }
    throw new Error(`Unsupported file for Eprj3Adapter: ${absPath}`);
  }

  // Directory: locate .eprj3 manifest (optional) and pcb/*.epcb2
  const entries = await fs.readdir(absPath, { withFileTypes: true });
  let projectName = path.basename(absPath);

  const manifestEntry = entries.find((e) => e.isFile() && e.name.toLowerCase().endsWith('.eprj3'));
  if (manifestEntry) {
    projectName = path.basename(manifestEntry.name, '.eprj3');
    try {
      const manifestRaw = await fs.readFile(path.join(absPath, manifestEntry.name), 'utf8');
      const manifestJson = JSON.parse(manifestRaw);
      if (typeof manifestJson.title === 'string' && manifestJson.title.trim()) {
        projectName = manifestJson.title.trim();
      } else if (typeof manifestJson.name === 'string' && manifestJson.name.trim()) {
        projectName = manifestJson.name.trim();
      }
    } catch {
      // Manifest may be log-formatted or minimal; directory basename is fine
    }
  }

  const candidatePcbs: string[] = [];
  const pcbDir = path.join(absPath, 'pcb');
  try {
    const pcbEntries = await fs.readdir(pcbDir, { withFileTypes: true });
    for (const e of pcbEntries) {
      if (e.isFile() && /\.(epcb2|epcb)$/i.test(e.name)) {
        candidatePcbs.push(path.join(pcbDir, e.name));
      }
    }
  } catch {
    // Fallback to root directory
  }

  for (const e of entries) {
    if (e.isFile() && /\.(epcb2|epcb)$/i.test(e.name)) {
      candidatePcbs.push(path.join(absPath, e.name));
    }
  }

  if (candidatePcbs.length === 0) {
    throw new Error(`No .epcb2 PCB document found inside project directory: ${absPath}`);
  }

  candidatePcbs.sort();
  let epcb2Path = candidatePcbs[0];
  if (boardFile) {
    const matched = candidatePcbs.find((p) => path.basename(p).toLowerCase() === boardFile.toLowerCase());
    if (!matched) {
      throw new Error(`Requested board file '${boardFile}' not found in ${absPath}`);
    }
    epcb2Path = matched;
  }

  const extraLibFiles: string[] = [];
  const libDir = path.join(absPath, 'lib');
  try {
    const libEntries = await fs.readdir(libDir, { withFileTypes: true });
    for (const e of libEntries) {
      if (e.isFile() && /\.(efoo|epcb2|elib)$/i.test(e.name)) {
        extraLibFiles.push(path.join(libDir, e.name));
      }
    }
  } catch {
    // Optional lib directory
  }

  return {
    projectDir: absPath,
    projectName,
    epcb2Path,
    extraLibFiles,
    sourceFormat: 'eprj3',
  };
}

export class Eprj3Adapter implements BoardAdapter {
  readonly name = 'eprj3';

  async canHandle(targetPath: string): Promise<boolean> {
    try {
      const absPath = path.resolve(targetPath);
      const stat = await fs.stat(absPath);
      if (stat.isFile()) {
        return /\.(eprj3|epcb2|epcb)$/i.test(absPath);
      }
      if (stat.isDirectory()) {
        const entries = await fs.readdir(absPath);
        if (entries.some((name) => /\.(eprj3|epcb2|epcb)$/i.test(name))) return true;
        try {
          const pcbEntries = await fs.readdir(path.join(absPath, 'pcb'));
          return pcbEntries.some((name) => /\.(epcb2|epcb)$/i.test(name));
        } catch {
          return false;
        }
      }
      return false;
    } catch {
      return false;
    }
  }

  async parse(targetPath: string, options: ParseOptions = {}): Promise<BoardGeometry> {
    const defaultThicknessMm = options.defaultThicknessMm ?? 1.6;
    const minMountingHoleMm = options.minMountingHoleMm ?? 1.5;

    const resolved = await resolveProjectFiles(targetPath, options.boardFile);
    const rawPcbText = await fs.readFile(resolved.epcb2Path, 'utf8');
    const parsed = parseEasyEdaLog(rawPcbText);
    const warnings = [...parsed.warnings];

    const footprintMap = new Map<string, FootprintBBoxInfo>();
    const footprintByTitle = new Map<string, FootprintBBoxInfo>();

    const registerFootprintSections = (sections: DocSection[]) => {
      for (const sec of sections) {
        if (sec.docType === 'FOOTPRINT') {
          const info = extractFootprintBBox(sec);
          if (info.uuid) footprintMap.set(info.uuid, info);
          if (info.title) footprintByTitle.set(info.title.toLowerCase(), info);
        }
      }
    };

    registerFootprintSections(parsed.sections);

    for (const libPath of resolved.extraLibFiles) {
      try {
        const libText = await fs.readFile(libPath, 'utf8');
        registerFootprintSections(parseEasyEdaLog(libText).sections);
      } catch {
        warnings.push(`Unable to read optional library file: ${libPath}`);
      }
    }

    const pcbSection = parsed.sections.find((s) => s.docType === 'PCB') ?? parsed.sections[0];
    if (!pcbSection) {
      throw new Error(`No PCB document section found in ${resolved.epcb2Path}`);
    }

    const metaAtom = pcbSection.atoms.find((a) => a.type === 'META');
    const boardName = asString(metaAtom?.data?.title, path.basename(resolved.epcb2Path, path.extname(resolved.epcb2Path)));

    const { outline, cutouts } = extractBoardOutline(pcbSection, warnings);
    const bounds = computeBounds(outline);
    const thicknessMm = extractThicknessMm(pcbSection, defaultThicknessMm);

    // Group ATTR atoms by parentId
    const attrByParent = new Map<string, Record<string, string>>();
    for (const atom of pcbSection.atoms) {
      if (atom.type !== 'ATTR' || !atom.data) continue;
      const parentId = asString(atom.data.parentId);
      const key = asString(atom.data.key);
      if (!parentId || !key) continue;
      const val = asString(atom.data.value);
      let bag = attrByParent.get(parentId);
      if (!bag) {
        bag = {};
        attrByParent.set(parentId, bag);
      }
      bag[key] = val;
    }

    const mountingHoles: MountingHole[] = [];
    const components: Component3D[] = [];
    const edgeConnectors: EdgeConnector[] = [];

    // 1. Extract mounting holes from standalone PAD & BOSS primitives
    let holeSeq = 1;
    for (const atom of pcbSection.atoms) {
      if (!atom.data) continue;

      if (atom.type === 'PAD') {
        const holeObj = atom.data.hole as Record<string, unknown> | null | undefined;
        if (!holeObj) continue;
        const holeW = milToMm(asNumber(holeObj.width, 0));
        const holeH = milToMm(asNumber(holeObj.height, 0));
        const drillMm = Math.max(holeW, holeH);
        if (drillMm < minMountingHoleMm) continue;

        const defaultPad = atom.data.defaultPad as Record<string, unknown> | undefined;
        const padW = milToMm(asNumber(defaultPad?.width, asNumber(holeObj.width, 0)));
        const padH = milToMm(asNumber(defaultPad?.height, asNumber(holeObj.height, 0)));
        const padDiameterMm = Math.max(padW, padH, drillMm);
        const plated = Boolean(atom.data.plated);
        const attrsMap = (atom.data.attrsMap ?? {}) as Record<string, unknown>;
        const designator =
          asString(attrsMap.Designator) ||
          asString(attrsMap.designator) ||
          (asString(atom.data.num).startsWith('H') ? asString(atom.data.num) : `H${holeSeq}`);
        holeSeq++;

        mountingHoles.push({
          id: atom.id,
          designator,
          x: milToMm(asNumber(atom.data.centerX)),
          y: milToMm(asNumber(atom.data.centerY)),
          drillDiameterMm: Number(drillMm.toFixed(3)),
          padDiameterMm: Number(padDiameterMm.toFixed(3)),
          plated,
          spec: classifyScrewSpec(drillMm, asString(attrsMap.Spec) || designator),
          source: 'pad',
        });
      } else if (atom.type === 'BOSS') {
        const drillMm = milToMm(asNumber(atom.data.holeDiameter, 0));
        const wallMm = milToMm(asNumber(atom.data.thickness, 40));
        const specHint = asString(atom.data.specification);
        if (drillMm >= 1.2) {
          mountingHoles.push({
            id: atom.id,
            designator: `BOSS_${holeSeq++}`,
            x: milToMm(asNumber(atom.data.centerX)),
            y: milToMm(asNumber(atom.data.centerY)),
            drillDiameterMm: Number(drillMm.toFixed(3)),
            padDiameterMm: Number((drillMm + 2 * wallMm).toFixed(3)),
            plated: false,
            spec: classifyScrewSpec(drillMm, specHint),
            source: 'boss',
          });
        }
      }
    }

    // 2. Extract COMPONENT instances + bound ATTRs
    for (const atom of pcbSection.atoms) {
      if (atom.type !== 'COMPONENT' || !atom.data) continue;
      const d = atom.data;
      const boundAttrs = { ...(attrByParent.get(atom.id) ?? {}) };
      const inlineAttrs = (d.attrs && typeof d.attrs === 'object' ? d.attrs : {}) as Record<string, unknown>;
      for (const [k, v] of Object.entries(inlineAttrs)) {
        if (typeof v === 'string' && !(k in boundAttrs)) {
          boundAttrs[k] = v;
        }
      }

      const designator = boundAttrs.Designator || boundAttrs.designator || `U_${atom.id.slice(0, 4)}`;
      const name = boundAttrs.Name || boundAttrs.DeviceName || boundAttrs.Value || designator;
      const value = boundAttrs.Value || boundAttrs.Comment || '';
      const fpUuidOrName = boundAttrs.Footprint || boundAttrs.FootprintName || boundAttrs.Package || '';
      const fpDoc = footprintMap.get(fpUuidOrName) ?? footprintByTitle.get(fpUuidOrName.toLowerCase());
      const footprintLabel = boundAttrs.FootprintName || fpDoc?.title || fpUuidOrName || 'UNKNOWN';

      const x = milToMm(asNumber(d.x));
      const y = milToMm(asNumber(d.y));
      const angleDeg = normalizeAngleDeg(asNumber(d.angle, asNumber(d.rotation, 0)));
      const layerId = asNumber(d.layerId, 1);
      const side: BoardSide = layerId === 2 ? 'bottom' : 'top';

      // Check if component itself represents a mounting hole footprint
      const holeMatch = `${footprintLabel} ${name}`.match(/(?:MOUNTING[_-]?HOLE|HOLE[_-]?M(2\.5|2|3|4)|M(2\.5|2|3|4)[_-]?HOLE)/i);
      if (holeMatch && /^H\d+|MH\d+|MTG/i.test(designator)) {
        const specStr = `M${holeMatch[1] ?? holeMatch[2] ?? '3'}`;
        const nominalDrill = specStr === 'M2' ? 2.2 : specStr === 'M2.5' ? 2.7 : specStr === 'M4' ? 4.3 : 3.2;
        const explicitDrill = parseMmString(boundAttrs.DrillDiameter) ?? nominalDrill;
        mountingHoles.push({
          id: atom.id,
          designator,
          x,
          y,
          drillDiameterMm: explicitDrill,
          padDiameterMm: explicitDrill + 2.0,
          plated: false,
          spec: classifyScrewSpec(explicitDrill, specStr),
          source: 'component',
        });
        continue;
      }

      const dbSpec = lookupFootprintSpec(footprintLabel, name, value);
      const transform3D = parse3DTransform(boundAttrs['3D Model Transform']);

      // Determine XY dimensions
      let widthMm = 2.0;
      let depthMm = 2.0;
      let sizeSource: Component3D['sizeSource'] = 'default';

      if (boundAttrs.MCAD_SIZE) {
        const dims = boundAttrs.MCAD_SIZE.split(/[xX×,]/).map((s) => Number(s.trim()));
        if (dims.length >= 2 && dims[0] > 0 && dims[1] > 0) {
          widthMm = dims[0];
          depthMm = dims[1];
          sizeSource = 'attr';
        }
      } else if (fpDoc?.hasGeometry) {
        widthMm = fpDoc.widthMm;
        depthMm = fpDoc.depthMm;
        sizeSource = 'footprint-doc';
      } else if (transform3D && transform3D.sizeXMm > 0.1 && transform3D.sizeYMm > 0.1) {
        widthMm = transform3D.sizeXMm;
        depthMm = transform3D.sizeYMm;
        sizeSource = '3d-transform';
      } else if (dbSpec) {
        widthMm = dbSpec.widthMm;
        depthMm = dbSpec.depthMm;
        sizeSource = 'footprint-db';
      }

      // Determine Z height
      let heightMm = 1.2;
      let heightSource: Component3D['heightSource'] = 'default';
      const explicitHeight = parseMmString(boundAttrs.HEIGHT ?? boundAttrs.Height ?? boundAttrs.height);
      if (explicitHeight !== null && explicitHeight > 0) {
        heightMm = explicitHeight;
        heightSource = 'attr';
      } else if (boundAttrs.MCAD_SIZE) {
        const dims = boundAttrs.MCAD_SIZE.split(/[xX×,]/).map((s) => Number(s.trim()));
        if (dims.length >= 3 && dims[2] > 0) {
          heightMm = dims[2];
          heightSource = 'attr';
        }
      } else if (transform3D && transform3D.sizeZMm > 0.05) {
        heightMm = transform3D.sizeZMm;
        heightSource = '3d-transform';
      } else if (dbSpec) {
        heightMm = dbSpec.heightMm;
        heightSource = 'footprint-db';
      }

      const category: ComponentCategory = dbSpec?.category ?? inferCategoryFromDesignator(designator);

      const comp: Component3D = {
        id: atom.id,
        designator,
        name,
        value,
        footprint: footprintLabel,
        side,
        x: Number(x.toFixed(4)),
        y: Number(y.toFixed(4)),
        angleDeg,
        widthMm: Number(widthMm.toFixed(3)),
        depthMm: Number(depthMm.toFixed(3)),
        heightMm: Number(heightMm.toFixed(3)),
        sizeSource,
        heightSource,
        category,
        attrs: boundAttrs,
      };
      components.push(comp);

      // 3. Build edge connector geometry if connector profile matches or explicitly annotated
      const connectorProfile = resolveConnectorProfile(comp, dbSpec?.connector);
      if (connectorProfile) {
        const localDir = parseMatingDirOverride(boundAttrs.MCAD_MATING_DIR) ?? connectorProfile.localMatingNormal;
        const matingDir = rotateVec(localDir, angleDeg);
        const nearestEdge = findNearestBoardEdge({ x: comp.x, y: comp.y }, outline);

        // Compute alignment angle between connector mating normal and board edge outward normal
        const cosAngle = Math.max(-1, Math.min(1, dot2(matingDir, nearestEdge.outwardNormal)));
        const alignmentAngleDeg = Number(((Math.acos(cosAngle) * 180) / Math.PI).toFixed(2));

        // Signed distance from component center to nearest edge along outward normal
        // If component center is inside PCB, dot(center - edgeStart, outwardNormal) <= 0
        const centerSignedOutward = dot2(
          { x: comp.x - nearestEdge.start.x, y: comp.y - nearestEdge.start.y },
          nearestEdge.outwardNormal,
        );
        // Front face point along matingDir
        const frontOffset = parseMmString(boundAttrs.MCAD_FRONT_OFFSET) ?? connectorProfile.frontFaceOffsetMm;
        const frontPoint: Point2D = {
          x: comp.x + matingDir.x * frontOffset,
          y: comp.y + matingDir.y * frontOffset,
        };
        const frontSignedOutward = dot2(
          { x: frontPoint.x - nearestEdge.start.x, y: frontPoint.y - nearestEdge.start.y },
          nearestEdge.outwardNormal,
        );

        // Only treat as an edge connector if within 16mm of board perimeter or explicitly tagged
        const isEdgeRelevant =
          Math.abs(centerSignedOutward) <= 16 ||
          Boolean(boundAttrs.MCAD_CONNECTOR) ||
          connectorProfile.connectorType === 'usb-c' ||
          connectorProfile.connectorType === 'micro-usb' ||
          connectorProfile.connectorType === 'side-switch' ||
          connectorProfile.connectorType === 'dc-jack' ||
          connectorProfile.connectorType === 'sd-card';

        if (isEdgeRelevant) {
          edgeConnectors.push({
            componentId: comp.id,
            designator: comp.designator,
            name: comp.name,
            footprint: comp.footprint,
            connectorType: connectorProfile.connectorType,
            side: comp.side,
            x: comp.x,
            y: comp.y,
            angleDeg: comp.angleDeg,
            matingDirection: matingDir,
            widthMm: comp.widthMm,
            bodyDepthMm: comp.depthMm,
            heightMm: comp.heightMm,
            protrusionMm: Number(frontSignedOutward.toFixed(3)),
            alignmentAngleDeg,
            nearestEdge,
            cutout: { ...connectorProfile.cutout },
          });
        }
      }
    }

    return {
      schemaVersion: '1.0',
      projectName: resolved.projectName,
      boardName,
      sourcePath: path.resolve(targetPath),
      sourceFormat: resolved.sourceFormat,
      units: 'mm',
      thicknessMm,
      outline,
      cutouts,
      bounds,
      mountingHoles,
      components,
      edgeConnectors,
      metadata: {
        parserVersion: PARSER_VERSION,
        docUuid: pcbSection.uuid || undefined,
        warnings,
        stats: {
          totalRecords: parsed.totalRecords,
          resolvedAtoms: pcbSection.atoms.length,
          footprintDocs: footprintMap.size,
        },
      },
    };
  }
}

function inferCategoryFromDesignator(designator: string): ComponentCategory {
  const d = designator.toUpperCase();
  if (/^(R|C|FB|D|LED)\d*/.test(d)) return 'passive';
  if (/^(L)\d*/.test(d)) return 'inductor';
  if (/^(U|IC|Q)\d*/.test(d)) return 'ic';
  if (/^(J|P|USB|CN|CON)\d*/.test(d)) return 'connector';
  if (/^(SW|KEY|BTN|S)\d*/.test(d)) return 'switch';
  if (/^(H|MH|MTG)\d*/.test(d)) return 'mechanical';
  return 'other';
}

function resolveConnectorProfile(
  comp: Component3D,
  dbConnector: ConnectorProfile | undefined,
): ConnectorProfile | undefined {
  const explicitType = comp.attrs.MCAD_CONNECTOR?.trim().toLowerCase();
  if (dbConnector && !explicitType) return dbConnector;
  if (!explicitType) return undefined;

  const known = lookupFootprintSpec(explicitType);
  if (known?.connector) return known.connector;

  const connectorType = (explicitType as ConnectorType) || 'other';
  return {
    connectorType,
    localMatingNormal: { x: 0, y: -1 },
    frontFaceOffsetMm: comp.depthMm / 2,
    cutout: {
      widthMm: Number((comp.widthMm + 0.8).toFixed(2)),
      heightMm: Number((comp.heightMm + 0.8).toFixed(2)),
      centerZOffsetMm: Number((comp.heightMm / 2).toFixed(2)),
      openTop: false,
      minProtrusionMm: 0,
      maxProtrusionMm: 4.0,
      plugClearanceDepthMm: 2.8,
      requiresWallCutout: true,
    },
  };
}
