import type { Mesh3D, MeshValidationReport, Triangle3D, Vec3 } from './types.js';

function sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function triNormal(t: Triangle3D): { nx: number; ny: number; nz: number; area2: number } {
  const e1 = sub(t.b, t.a);
  const e2 = sub(t.c, t.a);
  const c = cross(e1, e2);
  const len = Math.hypot(c.x, c.y, c.z);
  if (len < 1e-12) {
    return { nx: 0, ny: 0, nz: 0, area2: 0 };
  }
  return { nx: c.x / len, ny: c.y / len, nz: c.z / len, area2: len };
}

function vertexKey(v: Vec3): string {
  const kx = Math.round(v.x * 1e4);
  const ky = Math.round(v.y * 1e4);
  const kz = Math.round(v.z * 1e4);
  return `${kx},${ky},${kz}`;
}

/**
 * Validates triangle mesh integrity: finite vertices, non-degenerate faces,
 * positive signed volume, and exact 2-manifold directed half-edge pairing.
 */
export function validateMesh(mesh: Mesh3D): MeshValidationReport {
  const errors: string[] = [];
  let degenerateCount = 0;
  let nanCount = 0;
  let signedVol6 = 0;

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  const directedEdges = new Map<string, number>();
  const undirectedEdges = new Map<string, number>();

  for (const t of mesh.triangles) {
    const verts = [t.a, t.b, t.c];
    let bad = false;
    for (const v of verts) {
      if (!Number.isFinite(v.x) || !Number.isFinite(v.y) || !Number.isFinite(v.z)) {
        nanCount++;
        bad = true;
        break;
      }
      if (v.x < minX) minX = v.x;
      if (v.y < minY) minY = v.y;
      if (v.z < minZ) minZ = v.z;
      if (v.x > maxX) maxX = v.x;
      if (v.y > maxY) maxY = v.y;
      if (v.z > maxZ) maxZ = v.z;
    }
    if (bad) continue;

    const { area2 } = triNormal(t);
    if (area2 < 1e-8) {
      degenerateCount++;
      continue;
    }

    signedVol6 += dot(t.a, cross(t.b, t.c));

    const ka = vertexKey(t.a);
    const kb = vertexKey(t.b);
    const kc = vertexKey(t.c);
    const pairs: Array<[string, string]> = [
      [ka, kb],
      [kb, kc],
      [kc, ka],
    ];
    for (const [u, v] of pairs) {
      const dirKey = `${u}|${v}`;
      directedEdges.set(dirKey, (directedEdges.get(dirKey) ?? 0) + 1);
      const undirKey = u < v ? `${u}<>${v}` : `${v}<>${u}`;
      undirectedEdges.set(undirKey, (undirectedEdges.get(undirKey) ?? 0) + 1);
    }
  }

  let boundaryEdgeCount = 0;
  let nonManifoldEdgeCount = 0;

  for (const [dirKey, count] of directedEdges.entries()) {
    const [u, v] = dirKey.split('|');
    const twinCount = directedEdges.get(`${v}|${u}`) ?? 0;
    if (count !== 1) {
      nonManifoldEdgeCount += count;
    } else if (twinCount === 0) {
      boundaryEdgeCount++;
    }
  }

  for (const count of undirectedEdges.values()) {
    if (count > 2) nonManifoldEdgeCount++;
  }

  const signedVolumeMm3 = Number((signedVol6 / 6).toFixed(3));
  const watertight = boundaryEdgeCount === 0 && nonManifoldEdgeCount === 0 && mesh.triangles.length > 0;

  if (mesh.triangles.length === 0) errors.push('Mesh contains zero triangles');
  if (nanCount > 0) errors.push(`Mesh contains ${nanCount} non-finite vertices`);
  if (degenerateCount > 0) errors.push(`Mesh contains ${degenerateCount} degenerate triangles`);
  if (signedVolumeMm3 <= 0) errors.push(`Mesh signed volume must be positive, got ${signedVolumeMm3}`);
  if (!watertight) {
    errors.push(
      `Mesh is not watertight 2-manifold (boundaryEdges=${boundaryEdgeCount}, nonManifoldEdges=${nonManifoldEdgeCount})`,
    );
  }

  const hasVerts = Number.isFinite(minX);
  const bounds = hasVerts
    ? {
        minX: Number(minX.toFixed(3)),
        minY: Number(minY.toFixed(3)),
        minZ: Number(minZ.toFixed(3)),
        maxX: Number(maxX.toFixed(3)),
        maxY: Number(maxY.toFixed(3)),
        maxZ: Number(maxZ.toFixed(3)),
        sizeX: Number((maxX - minX).toFixed(3)),
        sizeY: Number((maxY - minY).toFixed(3)),
        sizeZ: Number((maxZ - minZ).toFixed(3)),
      }
    : { minX: 0, minY: 0, minZ: 0, maxX: 0, maxY: 0, maxZ: 0, sizeX: 0, sizeY: 0, sizeZ: 0 };

  return {
    valid: errors.length === 0,
    triangleCount: mesh.triangles.length,
    degenerateCount,
    nanCount,
    boundaryEdgeCount,
    nonManifoldEdgeCount,
    watertight,
    signedVolumeMm3,
    bounds,
    errors,
  };
}

/**
 * Exports Mesh3D as a standard binary STL Buffer (80-byte header + uint32 count + 50 bytes/triangle).
 */
export function exportStlBinary(mesh: Mesh3D, headerText = 'eprj-mcad parametric enclosure'): Buffer {
  const count = mesh.triangles.length;
  const buf = Buffer.alloc(84 + count * 50);
  buf.write(headerText.slice(0, 79), 0, 'ascii');
  buf.writeUInt32LE(count, 80);

  let offset = 84;
  for (const t of mesh.triangles) {
    const n = triNormal(t);
    buf.writeFloatLE(n.nx, offset);
    buf.writeFloatLE(n.ny, offset + 4);
    buf.writeFloatLE(n.nz, offset + 8);

    buf.writeFloatLE(t.a.x, offset + 12);
    buf.writeFloatLE(t.a.y, offset + 16);
    buf.writeFloatLE(t.a.z, offset + 20);

    buf.writeFloatLE(t.b.x, offset + 24);
    buf.writeFloatLE(t.b.y, offset + 28);
    buf.writeFloatLE(t.b.z, offset + 32);

    buf.writeFloatLE(t.c.x, offset + 36);
    buf.writeFloatLE(t.c.y, offset + 40);
    buf.writeFloatLE(t.c.z, offset + 44);

    buf.writeUInt16LE(0, offset + 48);
    offset += 50;
  }

  return buf;
}

/**
 * Exports Mesh3D as standard ASCII STL string.
 */
export function exportStlAscii(mesh: Mesh3D, solidName = 'eprj_mcad_enclosure'): string {
  const safeName = solidName.replace(/[^A-Za-z0-9_-]/g, '_');
  const lines: string[] = [`solid ${safeName}`];
  for (const t of mesh.triangles) {
    const n = triNormal(t);
    lines.push(`  facet normal ${n.nx.toFixed(6)} ${n.ny.toFixed(6)} ${n.nz.toFixed(6)}`);
    lines.push(`    outer loop`);
    lines.push(`      vertex ${t.a.x.toFixed(5)} ${t.a.y.toFixed(5)} ${t.a.z.toFixed(5)}`);
    lines.push(`      vertex ${t.b.x.toFixed(5)} ${t.b.y.toFixed(5)} ${t.b.z.toFixed(5)}`);
    lines.push(`      vertex ${t.c.x.toFixed(5)} ${t.c.y.toFixed(5)} ${t.c.z.toFixed(5)}`);
    lines.push(`    endloop`);
    lines.push(`  endfacet`);
  }
  lines.push(`endsolid ${safeName}`);
  return `${lines.join('\n')}\n`;
}

/**
 * Parses a binary STL Buffer back into triangle count and bounding checks for round-trip verification.
 */
export function inspectStlBinaryBuffer(buf: Buffer): {
  header: string;
  triangleCount: number;
  expectedByteLength: number;
  validLength: boolean;
} {
  if (buf.length < 84) {
    return { header: '', triangleCount: 0, expectedByteLength: 84, validLength: false };
  }
  const header = buf.subarray(0, 80).toString('ascii').replace(/\0+$/, '').trim();
  const triangleCount = buf.readUInt32LE(80);
  const expectedByteLength = 84 + triangleCount * 50;
  return {
    header,
    triangleCount,
    expectedByteLength,
    validLength: buf.length === expectedByteLength && triangleCount > 0,
  };
}
