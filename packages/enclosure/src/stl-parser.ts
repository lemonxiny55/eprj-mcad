import type { BoardGeometry } from '@eprj-mcad/parser';
import type { Mesh3D, Triangle3D, Vec3 } from './types.js';

export interface MeshBounds3D {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
  sizeX: number;
  sizeY: number;
  sizeZ: number;
  center: Vec3;
}

export interface ParsedStlMesh extends Mesh3D {
  format: 'binary' | 'ascii';
  header: string;
  triangleCount: number;
  normals: Vec3[];
  bounds: MeshBounds3D;
}

export interface MeshTransform {
  offsetMm: Vec3;
  rotationDeg: Vec3;
  /** Optional rotation pivot in source mesh coordinates. Defaults to mesh AABB center. */
  pivotMm?: Vec3;
}

export interface AutoAlignResult {
  transform: MeshTransform;
  detectedSupportZMm: number;
  supportSource: 'standoff-pad' | 'inner-floor' | 'bottom-aabb';
  rotatedBounds: MeshBounds3D;
}

export type ShellRole = 'bottom' | 'top' | 'unknown';

export interface NamedShellMesh {
  id: string;
  name: string;
  rawMesh: ParsedStlMesh;
}

export interface PartingRimInfo {
  rimZMm: number;
  outerBandAreaMm2: number;
  spanXMm: number;
  spanYMm: number;
  source: 'outer-wall-rim' | 'aabb-fallback';
}

export interface SplitAutoMateOptions {
  /** Shared assembly rotation around mated assembly center (deg). Default: {0,0,0}. */
  rotationDeg?: Vec3;
  /** Optional vertical mating seam gap between bottomRimZ and topRimZ (mm). Default: 0. */
  seamGapMm?: number;
}

export interface SplitAutoMateResult {
  applied: boolean;
  zOverlapRatio: number;
  bottomShellId: string;
  bottomShellName: string;
  topShellId: string;
  topShellName: string;
  bottomSupportZMm: number;
  bottomSupportSource: AutoAlignResult['supportSource'];
  bottomRimRawZMm: number;
  bottomRimWorldZMm: number;
  topRimRawZMm: number;
  topRimWorldZMm: number;
  seamGapMm: number;
  groupTransform: MeshTransform;
  perShellLocalTransforms: Record<string, MeshTransform>;
}

/**
 * Computes the Z-interval overlap ratio in [0, 1] between two 3D bounding boxes.
 * Two independently exported split shells (both starting near Z=0) typically have ratio > 0.5.
 */
export function computeZOverlapRatio(a: MeshBounds3D, b: MeshBounds3D): number {
  const overlap = Math.max(0, Math.min(a.maxZ, b.maxZ) - Math.max(a.minZ, b.minZ));
  const minSpan = Math.min(a.sizeZ, b.sizeZ);
  if (minSpan <= 1e-4) return 0;
  return Number(Math.min(1, overlap / minSpan).toFixed(4));
}

/**
 * Detects the outer perimeter wall parting rim Z of a shell:
 * - For a bottom shell: highest significant upward-facing (nz > 0.9) horizontal plane along the outer perimeter wall.
 * - For a top shell: lowest significant downward-facing (nz < -0.9) horizontal plane along the outer perimeter wall
 *   (filtering out small interior boss tips or narrow inset step lips).
 */
export function detectPartingRimZ(mesh: ParsedStlMesh, role: 'bottom' | 'top'): PartingRimInfo {
  const bx = mesh.bounds;
  const wallBand = Math.max(2.6, Math.min(bx.sizeX, bx.sizeY) * 0.048);

  interface RimBucket {
    outerBandArea: number;
    totalArea: number;
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
  }

  const buckets = new Map<number, RimBucket>();
  const wantUp = role === 'bottom';

  for (let i = 0; i < mesh.triangles.length; i++) {
    const n = mesh.normals[i];
    if (wantUp ? n.z < 0.9 : n.z > -0.9) continue;

    const t = mesh.triangles[i];
    const zAvg = (t.a.z + t.b.z + t.c.z) / 3;
    if (Math.max(Math.abs(t.a.z - zAvg), Math.abs(t.b.z - zAvg), Math.abs(t.c.z - zAvg)) > 0.12) {
      continue;
    }

    const area = computeTriArea(t.a, t.b, t.c);
    if (area < 1e-4) continue;

    const cx = (t.a.x + t.b.x + t.c.x) / 3;
    const cy = (t.a.y + t.b.y + t.c.y) / 3;
    const distEdge = Math.min(cx - bx.minX, bx.maxX - cx, cy - bx.minY, bx.maxY - cy);

    const key = Math.round(zAvg * 10);
    let b = buckets.get(key);
    if (!b) {
      b = { outerBandArea: 0, totalArea: 0, minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
      buckets.set(key, b);
    }
    b.totalArea += area;
    if (distEdge <= wallBand) {
      b.outerBandArea += area;
      if (cx < b.minX) b.minX = cx;
      if (cx > b.maxX) b.maxX = cx;
      if (cy < b.minY) b.minY = cy;
      if (cy > b.maxY) b.maxY = cy;
    }
  }

  let maxOuterArea = 0;
  for (const b of buckets.values()) {
    if (b.outerBandArea > maxOuterArea) maxOuterArea = b.outerBandArea;
  }

  const minPerimeterArea = Math.max(25, maxOuterArea * 0.35);
  const candidates: Array<{ z: number; b: RimBucket; spanX: number; spanY: number }> = [];

  for (const [key, b] of buckets.entries()) {
    if (b.outerBandArea < minPerimeterArea) continue;
    const spanX = Number.isFinite(b.minX) ? b.maxX - b.minX : 0;
    const spanY = Number.isFinite(b.minY) ? b.maxY - b.minY : 0;
    if (spanX >= bx.sizeX * 0.65 && spanY >= bx.sizeY * 0.65) {
      candidates.push({ z: key / 10, b, spanX, spanY });
    }
  }

  if (candidates.length > 0) {
    // Bottom shell: highest outer-wall rim; Top shell: lowest outer-wall rim (below inner ceiling)
    candidates.sort((a, b) => (wantUp ? b.z - a.z : a.z - b.z));
    const chosen = candidates[0];
    return {
      rimZMm: Number(chosen.z.toFixed(3)),
      outerBandAreaMm2: Number(chosen.b.outerBandArea.toFixed(1)),
      spanXMm: Number(chosen.spanX.toFixed(2)),
      spanYMm: Number(chosen.spanY.toFixed(2)),
      source: 'outer-wall-rim',
    };
  }

  return {
    rimZMm: Number((wantUp ? bx.maxZ : bx.minZ).toFixed(3)),
    outerBandAreaMm2: 0,
    spanXMm: bx.sizeX,
    spanYMm: bx.sizeY,
    source: 'aabb-fallback',
  };
}

function scoreTopVsBottom(name: string, mesh: ParsedStlMesh): number {
  // Positive score => more likely TOP shell; Negative score => more likely BOTTOM shell
  let score = 0;
  if (/(?:bottom|base|lower|tray|chassis|下壳|底壳|底座)/i.test(name)) score -= 10;
  if (/(?:top|upper|lid|cover|cap|bezel|上壳|顶盖|上盖)/i.test(name)) score += 10;

  // Geometric openness check: top lid has large upward top-outer area in upper 15% Z;
  // bottom shell has large upward inner-floor area in lower/mid Z and only a thin rim at maxZ.
  const bx = mesh.bounds;
  const planArea = Math.max(1, bx.sizeX * bx.sizeY);
  let upNearTop = 0;
  let upInInterior = 0;
  let dnNearTop = 0;

  for (let i = 0; i < mesh.triangles.length; i++) {
    const n = mesh.normals[i];
    const t = mesh.triangles[i];
    const zAvg = (t.a.z + t.b.z + t.c.z) / 3;
    const relZ = bx.sizeZ > 1e-4 ? (zAvg - bx.minZ) / bx.sizeZ : 0.5;
    const area = computeTriArea(t.a, t.b, t.c);
    if (n.z > 0.9) {
      if (relZ >= 0.85) upNearTop += area;
      else if (relZ >= 0.1 && relZ <= 0.72) upInInterior += area;
    } else if (n.z < -0.9 && relZ >= 0.55) {
      dnNearTop += area;
    }
  }

  // Solid closed top exterior (lid) => +score; large open bottom inner floor => -score
  if (upNearTop / planArea > 0.35) score += 3;
  if (dnNearTop / planArea > 0.25) score += 2;
  if (upInInterior / planArea > 0.35 && upNearTop / planArea < 0.3) score -= 4;

  return score;
}

/**
 * Automatically identifies bottom vs top shell in a 2-shell split enclosure,
 * aligns the bottom shell to PCB bottom & XY center, detects both outer parting rims,
 * and mates topRimZ flush onto bottomRimZ (+ optional seamGapMm).
 */
export function computeSplitShellAutoMate(
  shells: NamedShellMesh[],
  board: BoardGeometry,
  options: SplitAutoMateOptions = {},
): SplitAutoMateResult | null {
  if (shells.length !== 2) return null;

  const [s0, s1] = shells;
  const zOverlapRatio = computeZOverlapRatio(s0.rawMesh.bounds, s1.rawMesh.bounds);
  const score0 = scoreTopVsBottom(s0.name, s0.rawMesh);
  const score1 = scoreTopVsBottom(s1.name, s1.rawMesh);

  let bottomShell: NamedShellMesh;
  let topShell: NamedShellMesh;
  if (score0 <= score1) {
    bottomShell = s0;
    topShell = s1;
  } else {
    bottomShell = s1;
    topShell = s0;
  }

  const seamGapMm = Number((options.seamGapMm ?? 0).toFixed(3));
  const rotDeg = options.rotationDeg ?? { x: 0, y: 0, z: 0 };

  // 1. Detect parting rims in raw coordinates
  const bottomRim = detectPartingRimZ(bottomShell.rawMesh, 'bottom');
  const topRim = detectPartingRimZ(topShell.rawMesh, 'top');

  // 2. Align bottom shell to PCB bottom & XY center (with rotation applied cleanly via groupTransform later)
  const bottomAlignedUnrotated = computeAutoAlignTransform(bottomShell.rawMesh, board, { x: 0, y: 0, z: 0 });
  const bottomOffsetZ = bottomAlignedUnrotated.transform.offsetMm.z;
  const bottomRimWorldZ = Number((bottomRim.rimZMm + bottomOffsetZ).toFixed(3));

  // 3. Compute top shell's local mating offset in raw bottom-shell frame:
  //    - XY centers align top outer box to bottom outer box
  //    - Z shifts topRimZ directly onto bottomRimZ + seamGapMm
  const topLocalOffset: Vec3 = {
    x: Number((bottomShell.rawMesh.bounds.center.x - topShell.rawMesh.bounds.center.x).toFixed(3)),
    y: Number((bottomShell.rawMesh.bounds.center.y - topShell.rawMesh.bounds.center.y).toFixed(3)),
    z: Number((bottomRim.rimZMm - topRim.rimZMm + seamGapMm).toFixed(3)),
  };

  const bottomLocalTransform: MeshTransform = {
    offsetMm: { x: 0, y: 0, z: 0 },
    rotationDeg: { x: 0, y: 0, z: 0 },
    pivotMm: bottomShell.rawMesh.bounds.center,
  };
  const topLocalTransform: MeshTransform = {
    offsetMm: topLocalOffset,
    rotationDeg: { x: 0, y: 0, z: 0 },
    pivotMm: topShell.rawMesh.bounds.center,
  };

  // Build mated raw assembly so groupTransform rotates BOTH shells rigidly around their shared mated center
  const matedTopRaw = transformMesh(topShell.rawMesh, topLocalTransform);
  const matedCombined = combineParsedMeshes([bottomShell.rawMesh, matedTopRaw]);
  const sharedPivot = matedCombined.bounds.center;

  // Compute groupTransform with optional shared rotation around sharedPivot
  const groupTransform: MeshTransform =
    rotDeg.x === 0 && rotDeg.y === 0 && rotDeg.z === 0
      ? {
          offsetMm: { ...bottomAlignedUnrotated.transform.offsetMm },
          rotationDeg: { x: 0, y: 0, z: 0 },
          pivotMm: sharedPivot,
        }
      : computeAutoAlignTransform(matedCombined, board, rotDeg).transform;

  const topRimWorldZ = Number((bottomRimWorldZ + seamGapMm).toFixed(3));

  return {
    applied: true,
    zOverlapRatio,
    bottomShellId: bottomShell.id,
    bottomShellName: bottomShell.name,
    topShellId: topShell.id,
    topShellName: topShell.name,
    bottomSupportZMm: bottomAlignedUnrotated.detectedSupportZMm,
    bottomSupportSource: bottomAlignedUnrotated.supportSource,
    bottomRimRawZMm: bottomRim.rimZMm,
    bottomRimWorldZMm: bottomRimWorldZ,
    topRimRawZMm: topRim.rimZMm,
    topRimWorldZMm: topRimWorldZ,
    seamGapMm,
    groupTransform,
    perShellLocalTransforms: {
      [bottomShell.id]: bottomLocalTransform,
      [topShell.id]: topLocalTransform,
    },
  };
}

/**
 * Combines multiple parsed STL meshes in their original shared CAD coordinate space
 * so assembly-wide bounds and Auto-Align preserve exact relative offsets between split shells.
 */
export function combineParsedMeshes(meshes: ParsedStlMesh[]): ParsedStlMesh {
  const triangles: Triangle3D[] = [];
  const normals: Vec3[] = [];
  for (const m of meshes) {
    for (let i = 0; i < m.triangles.length; i++) {
      triangles.push(m.triangles[i]);
      normals.push(m.normals[i] ?? computeTriNormal(m.triangles[i].a, m.triangles[i].b, m.triangles[i].c));
    }
  }
  return {
    format: meshes[0]?.format ?? 'binary',
    header: `combined(${meshes.length})`,
    triangleCount: triangles.length,
    triangles,
    normals,
    bounds: computeMeshBounds({ triangles }),
  };
}

/**
 * Computes a single shared rigid-body Auto-Align transform for a multi-STL assembly,
 * preserving the original CAD relative coordinates between parts (e.g. top_case + bottom_case).
 */
export function computeAssemblyAutoAlignTransform(
  meshes: ParsedStlMesh[],
  board: BoardGeometry,
  rotationDeg: Vec3 = { x: 0, y: 0, z: 0 },
): AutoAlignResult {
  if (meshes.length === 0) {
    return {
      transform: {
        offsetMm: { x: 0, y: 0, z: 0 },
        rotationDeg: { ...rotationDeg },
        pivotMm: { x: 0, y: 0, z: 0 },
      },
      detectedSupportZMm: 0,
      supportSource: 'bottom-aabb',
      rotatedBounds: computeMeshBounds({ triangles: [] }),
    };
  }
  if (meshes.length === 1) {
    return computeAutoAlignTransform(meshes[0], board, rotationDeg);
  }
  const combined = combineParsedMeshes(meshes);
  return computeAutoAlignTransform(combined, board, rotationDeg);
}

/**
 * Applies an individual shell's local fine-tuning transform (around its own center)
 * followed by the shared assembly group transform (around the shared assembly pivot).
 */
export function transformShellInAssembly(
  rawMesh: ParsedStlMesh,
  localTransform: MeshTransform,
  groupTransform: MeshTransform,
): ParsedStlMesh {
  const hasLocal =
    localTransform.offsetMm.x !== 0 ||
    localTransform.offsetMm.y !== 0 ||
    localTransform.offsetMm.z !== 0 ||
    localTransform.rotationDeg.x !== 0 ||
    localTransform.rotationDeg.y !== 0 ||
    localTransform.rotationDeg.z !== 0;

  const afterLocal = hasLocal
    ? transformMesh(rawMesh, {
        offsetMm: localTransform.offsetMm,
        rotationDeg: localTransform.rotationDeg,
        pivotMm: localTransform.pivotMm ?? rawMesh.bounds.center,
      })
    : rawMesh;

  return transformMesh(afterLocal, groupTransform);
}

function computeTriNormal(a: Vec3, b: Vec3, c: Vec3): Vec3 {
  const e1x = b.x - a.x;
  const e1y = b.y - a.y;
  const e1z = b.z - a.z;
  const e2x = c.x - a.x;
  const e2y = c.y - a.y;
  const e2z = c.z - a.z;
  const nx = e1y * e2z - e1z * e2y;
  const ny = e1z * e2x - e1x * e2z;
  const nz = e1x * e2y - e1y * e2x;
  const len = Math.hypot(nx, ny, nz);
  if (len < 1e-12) return { x: 0, y: 0, z: 0 };
  return { x: nx / len, y: ny / len, z: nz / len };
}

function computeTriArea(a: Vec3, b: Vec3, c: Vec3): number {
  const e1x = b.x - a.x;
  const e1y = b.y - a.y;
  const e1z = b.z - a.z;
  const e2x = c.x - a.x;
  const e2y = c.y - a.y;
  const e2z = c.z - a.z;
  const cx = e1y * e2z - e1z * e2y;
  const cy = e1z * e2x - e1x * e2z;
  const cz = e1x * e2y - e1y * e2x;
  return 0.5 * Math.hypot(cx, cy, cz);
}

export function computeMeshBounds(mesh: Mesh3D): MeshBounds3D {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (const t of mesh.triangles) {
    for (const v of [t.a, t.b, t.c]) {
      if (v.x < minX) minX = v.x;
      if (v.y < minY) minY = v.y;
      if (v.z < minZ) minZ = v.z;
      if (v.x > maxX) maxX = v.x;
      if (v.y > maxY) maxY = v.y;
      if (v.z > maxZ) maxZ = v.z;
    }
  }

  if (!Number.isFinite(minX)) {
    return {
      minX: 0,
      minY: 0,
      minZ: 0,
      maxX: 0,
      maxY: 0,
      maxZ: 0,
      sizeX: 0,
      sizeY: 0,
      sizeZ: 0,
      center: { x: 0, y: 0, z: 0 },
    };
  }

  return {
    minX: Number(minX.toFixed(4)),
    minY: Number(minY.toFixed(4)),
    minZ: Number(minZ.toFixed(4)),
    maxX: Number(maxX.toFixed(4)),
    maxY: Number(maxY.toFixed(4)),
    maxZ: Number(maxZ.toFixed(4)),
    sizeX: Number((maxX - minX).toFixed(4)),
    sizeY: Number((maxY - minY).toFixed(4)),
    sizeZ: Number((maxZ - minZ).toFixed(4)),
    center: {
      x: Number(((minX + maxX) * 0.5).toFixed(4)),
      y: Number(((minY + maxY) * 0.5).toFixed(4)),
      z: Number(((minZ + maxZ) * 0.5).toFixed(4)),
    },
  };
}

function isBinaryStlBuffer(buf: Buffer): boolean {
  if (buf.length < 84) return false;
  const triCount = buf.readUInt32LE(80);
  if (triCount > 0 && 84 + triCount * 50 === buf.length) {
    return true;
  }
  // Check for non-printable binary bytes in payload if trailing padding exists
  const headText = buf.subarray(0, Math.min(256, buf.length)).toString('ascii');
  if (!/^\s*solid\b/i.test(headText)) {
    return triCount > 0 && buf.length >= 84 + triCount * 50;
  }
  return false;
}

function parseBinaryStl(buf: Buffer): ParsedStlMesh {
  const header = buf.subarray(0, 80).toString('ascii').replace(/\0+$/, '').trim();
  const triCount = buf.readUInt32LE(80);
  const available = Math.min(triCount, Math.floor((buf.length - 84) / 50));

  const triangles: Triangle3D[] = [];
  const normals: Vec3[] = [];
  let offset = 84;

  for (let i = 0; i < available; i++) {
    const nx = buf.readFloatLE(offset);
    const ny = buf.readFloatLE(offset + 4);
    const nz = buf.readFloatLE(offset + 8);

    const a: Vec3 = {
      x: buf.readFloatLE(offset + 12),
      y: buf.readFloatLE(offset + 16),
      z: buf.readFloatLE(offset + 20),
    };
    const b: Vec3 = {
      x: buf.readFloatLE(offset + 24),
      y: buf.readFloatLE(offset + 28),
      z: buf.readFloatLE(offset + 32),
    };
    const c: Vec3 = {
      x: buf.readFloatLE(offset + 36),
      y: buf.readFloatLE(offset + 40),
      z: buf.readFloatLE(offset + 44),
    };
    offset += 50;

    if (
      !Number.isFinite(a.x) || !Number.isFinite(a.y) || !Number.isFinite(a.z) ||
      !Number.isFinite(b.x) || !Number.isFinite(b.y) || !Number.isFinite(b.z) ||
      !Number.isFinite(c.x) || !Number.isFinite(c.y) || !Number.isFinite(c.z)
    ) {
      continue;
    }

    const nLen = Math.hypot(nx, ny, nz);
    const normal =
      Number.isFinite(nLen) && nLen > 1e-6
        ? { x: nx / nLen, y: ny / nLen, z: nz / nLen }
        : computeTriNormal(a, b, c);

    triangles.push({ a, b, c });
    normals.push(normal);
  }

  if (triangles.length === 0) {
    throw new Error('Binary STL contains no valid triangles');
  }

  const mesh: Mesh3D = { triangles };
  return {
    format: 'binary',
    header,
    triangleCount: triangles.length,
    triangles,
    normals,
    bounds: computeMeshBounds(mesh),
  };
}

function parseAsciiStl(text: string): ParsedStlMesh {
  const headerMatch = text.match(/^\s*solid\s+([^\r\n]*)/i);
  const header = headerMatch ? headerMatch[1].trim() : '';

  const triangles: Triangle3D[] = [];
  const normals: Vec3[] = [];
  const lines = text.split(/\r?\n/);

  let currentNormal: Vec3 | null = null;
  let verts: Vec3[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith('facet normal')) {
      const parts = line.split(/\s+/);
      if (parts.length >= 5) {
        const nx = Number(parts[2]);
        const ny = Number(parts[3]);
        const nz = Number(parts[4]);
        const len = Math.hypot(nx, ny, nz);
        currentNormal = Number.isFinite(len) && len > 1e-6 ? { x: nx / len, y: ny / len, z: nz / len } : null;
      }
      verts = [];
    } else if (line.startsWith('vertex')) {
      const parts = line.split(/\s+/);
      if (parts.length >= 4) {
        const x = Number(parts[1]);
        const y = Number(parts[2]);
        const z = Number(parts[3]);
        if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
          verts.push({ x, y, z });
        }
      }
    } else if (line.startsWith('endfacet')) {
      if (verts.length >= 3) {
        // Fan-triangulate if an ASCII facet accidentally holds > 3 vertices
        for (let k = 1; k < verts.length - 1; k++) {
          const a = verts[0];
          const b = verts[k];
          const c = verts[k + 1];
          triangles.push({ a, b, c });
          normals.push(currentNormal ?? computeTriNormal(a, b, c));
        }
      }
      verts = [];
      currentNormal = null;
    }
  }

  if (triangles.length === 0) {
    throw new Error('ASCII STL contains no valid facet triangles');
  }

  const mesh: Mesh3D = { triangles };
  return {
    format: 'ascii',
    header,
    triangleCount: triangles.length,
    triangles,
    normals,
    bounds: computeMeshBounds(mesh),
  };
}

/**
 * Parses either a Binary STL or ASCII STL buffer/string into a normalized triangle mesh with normals and AABB.
 */
export function parseStl(input: Buffer | Uint8Array | string): ParsedStlMesh {
  if (typeof input === 'string') {
    return parseAsciiStl(input);
  }
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (buf.length < 15) {
    throw new Error(`STL data is too short (${buf.length} bytes)`);
  }
  if (isBinaryStlBuffer(buf)) {
    return parseBinaryStl(buf);
  }
  return parseAsciiStl(buf.toString('utf8'));
}

function buildRotationMatrixXYZ(rotDeg: Vec3): [
  number, number, number,
  number, number, number,
  number, number, number,
] {
  const rx = (rotDeg.x * Math.PI) / 180;
  const ry = (rotDeg.y * Math.PI) / 180;
  const rz = (rotDeg.z * Math.PI) / 180;

  const cx = Math.cos(rx);
  const sx = Math.sin(rx);
  const cy = Math.cos(ry);
  const sy = Math.sin(ry);
  const cz = Math.cos(rz);
  const sz = Math.sin(rz);

  // R = Rz * Ry * Rx (apply X, then Y, then Z)
  const m00 = cz * cy;
  const m01 = cz * sy * sx - sz * cx;
  const m02 = cz * sy * cx + sz * sx;

  const m10 = sz * cy;
  const m11 = sz * sy * sx + cz * cx;
  const m12 = sz * sy * cx - cz * sx;

  const m20 = -sy;
  const m21 = cy * sx;
  const m22 = cy * cx;

  return [m00, m01, m02, m10, m11, m12, m20, m21, m22];
}

function applyRotMat(m: readonly number[], v: Vec3): Vec3 {
  return {
    x: m[0] * v.x + m[1] * v.y + m[2] * v.z,
    y: m[3] * v.x + m[4] * v.y + m[5] * v.z,
    z: m[6] * v.x + m[7] * v.y + m[8] * v.z,
  };
}

/**
 * Applies rigid-body rotation (XYZ Euler degrees around pivot, default mesh AABB center)
 * followed by world-space translation offsetMm.
 */
export function transformMesh(mesh: ParsedStlMesh | Mesh3D, transform: MeshTransform): ParsedStlMesh {
  const srcBounds = 'bounds' in mesh ? mesh.bounds : computeMeshBounds(mesh);
  const pivot = transform.pivotMm ?? srcBounds.center;
  const rotMat = buildRotationMatrixXYZ(transform.rotationDeg);
  const { x: ox, y: oy, z: oz } = transform.offsetMm;

  const xformPt = (p: Vec3): Vec3 => {
    const rel = { x: p.x - pivot.x, y: p.y - pivot.y, z: p.z - pivot.z };
    const r = applyRotMat(rotMat, rel);
    return {
      x: r.x + pivot.x + ox,
      y: r.y + pivot.y + oy,
      z: r.z + pivot.z + oz,
    };
  };

  const triangles: Triangle3D[] = new Array(mesh.triangles.length);
  const normals: Vec3[] = new Array(mesh.triangles.length);
  const srcNormals = 'normals' in mesh ? mesh.normals : null;

  for (let i = 0; i < mesh.triangles.length; i++) {
    const t = mesh.triangles[i];
    const a = xformPt(t.a);
    const b = xformPt(t.b);
    const c = xformPt(t.c);
    triangles[i] = { a, b, c };
    normals[i] = srcNormals ? applyRotMat(rotMat, srcNormals[i]) : computeTriNormal(a, b, c);
  }

  return {
    format: 'format' in mesh ? mesh.format : 'binary',
    header: 'header' in mesh ? mesh.header : '',
    triangleCount: triangles.length,
    triangles,
    normals,
    bounds: computeMeshBounds({ triangles }),
  };
}

/**
 * Deterministically aligns an external STL enclosure to a PCB:
 * 1. Centers shell XY AABB on PCB outline bounds center.
 * 2. Detects PCB seating Z reference (preferring upward-facing standoff pads aligned with
 *    mounting holes, then dominant upward-facing inner cavity floor in lower half, then minZ)
 *    and seats it flush against PCB bottom (z = 0).
 */
export function computeAutoAlignTransform(
  mesh: ParsedStlMesh,
  board: BoardGeometry,
  rotationDeg: Vec3 = { x: 0, y: 0, z: 0 },
): AutoAlignResult {
  const rotated = transformMesh(mesh, {
    offsetMm: { x: 0, y: 0, z: 0 },
    rotationDeg,
    pivotMm: mesh.bounds.center,
  });

  const rb = rotated.bounds;
  const pcbCenterX = (board.bounds.minX + board.bounds.maxX) * 0.5;
  const pcbCenterY = (board.bounds.minY + board.bounds.maxY) * 0.5;
  const offsetX = Number((pcbCenterX - rb.center.x).toFixed(3));
  const offsetY = Number((pcbCenterY - rb.center.y).toFixed(3));

  const xyAligned = transformMesh(rotated, {
    offsetMm: { x: offsetX, y: offsetY, z: 0 },
    rotationDeg: { x: 0, y: 0, z: 0 },
  });

  const floorCutoffZ = rb.minZ + rb.sizeZ * 0.72;
  const standoffCeilingZ = rb.maxZ - 0.5;
  const totalPlanArea = Math.max(1, rb.sizeX * rb.sizeY);

  // Bucket upward-facing horizontal triangles by 0.1mm Z slices
  const floorBuckets = new Map<number, number>();
  const holePadBuckets = new Map<number, number>();

  for (let i = 0; i < xyAligned.triangles.length; i++) {
    const n = xyAligned.normals[i];
    if (n.z < 0.92) continue;

    const t = xyAligned.triangles[i];
    const zAvg = (t.a.z + t.b.z + t.c.z) / 3;
    if (zAvg <= rb.minZ + 0.15 || zAvg >= standoffCeilingZ) continue;
    // Must be flat horizontal triangle
    if (Math.max(Math.abs(t.a.z - zAvg), Math.abs(t.b.z - zAvg), Math.abs(t.c.z - zAvg)) > 0.08) {
      continue;
    }

    const area = computeTriArea(t.a, t.b, t.c);
    if (area < 1e-4) continue;
    const bucket = Math.round(zAvg * 10);
    if (zAvg < floorCutoffZ) {
      floorBuckets.set(bucket, (floorBuckets.get(bucket) ?? 0) + area);
    }

    // Check if triangle centroid sits near any PCB mounting hole (standoff support top)
    if (board.mountingHoles.length > 0 && zAvg <= rb.minZ + rb.sizeZ * 0.86) {
      const cx = (t.a.x + t.b.x + t.c.x) / 3;
      const cy = (t.a.y + t.b.y + t.c.y) / 3;
      for (const h of board.mountingHoles) {
        const dist = Math.hypot(cx - h.x, cy - h.y);
        if (dist <= Math.max(4.5, h.padDiameterMm * 1.1)) {
          holePadBuckets.set(bucket, (holePadBuckets.get(bucket) ?? 0) + area);
          break;
        }
      }
    }
  }

  let detectedSupportZMm = rb.minZ;
  let supportSource: AutoAlignResult['supportSource'] = 'bottom-aabb';

  // First find dominant inner cavity floor
  let bestFloorBucket = -1;
  let bestFloorArea = 0;
  for (const [bucket, area] of floorBuckets.entries()) {
    if (area > bestFloorArea) {
      bestFloorArea = area;
      bestFloorBucket = bucket;
    }
  }

  if (bestFloorBucket >= 0 && bestFloorArea >= totalPlanArea * 0.12) {
    detectedSupportZMm = bestFloorBucket / 10;
    supportSource = 'inner-floor';
  }

  // Prefer standoff top pads sitting above the inner floor if aligned with mounting holes
  let bestPadBucket = -1;
  let bestPadArea = 0;
  for (const [bucket, area] of holePadBuckets.entries()) {
    const zVal = bucket / 10;
    if (zVal > detectedSupportZMm + 0.3 && area > bestPadArea) {
      bestPadArea = area;
      bestPadBucket = bucket;
    }
  }

  if (bestPadBucket >= 0 && bestPadArea >= 6.0) {
    detectedSupportZMm = bestPadBucket / 10;
    supportSource = 'standoff-pad';
  }

  const offsetZ = Number((-detectedSupportZMm).toFixed(3));

  return {
    transform: {
      offsetMm: { x: offsetX, y: offsetY, z: offsetZ },
      rotationDeg: { ...rotationDeg },
      pivotMm: mesh.bounds.center,
    },
    detectedSupportZMm: Number(detectedSupportZMm.toFixed(3)),
    supportSource,
    rotatedBounds: rb,
  };
}
