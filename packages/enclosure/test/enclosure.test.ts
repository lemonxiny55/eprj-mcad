import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { BoardGeometry } from '@eprj-mcad/parser';
import {
  computeAutoAlignTransform,
  computeSplitShellAutoMate,
  computeZOverlapRatio,
  exportEnclosureDxf,
  exportStlAscii,
  exportStlBinary,
  generateEnclosure,
  inspectStlBinaryBuffer,
  parseStl,
  transformMesh,
  transformShellInAssembly,
  type Triangle3D,
} from '../src/index.js';

function makeLShapedBoard(): BoardGeometry {
  return {
    schemaVersion: '1.0',
    projectName: 'ComplexLBoard',
    boardName: 'LBoard',
    sourcePath: 'memory://lboard',
    sourceFormat: 'board-json',
    units: 'mm',
    thicknessMm: 1.6,
    outline: [
      { x: 0, y: 0 },
      { x: 70, y: 0 },
      { x: 70, y: 30 },
      { x: 40, y: 30 },
      { x: 40, y: 55 },
      { x: 0, y: 55 },
    ],
    cutouts: [],
    bounds: { minX: 0, minY: 0, maxX: 70, maxY: 55, width: 70, height: 55 },
    mountingHoles: [
      { id: 'h1', designator: 'H1', x: 5, y: 5, drillDiameterMm: 2.2, padDiameterMm: 4.2, plated: false, spec: 'M2', source: 'pad' },
      { id: 'h2', designator: 'H2', x: 65, y: 5, drillDiameterMm: 2.2, padDiameterMm: 4.2, plated: false, spec: 'M2', source: 'pad' },
      { id: 'h3', designator: 'H3', x: 5, y: 50, drillDiameterMm: 2.2, padDiameterMm: 4.2, plated: false, spec: 'M2', source: 'pad' },
      { id: 'h4', designator: 'H4', x: 35, y: 50, drillDiameterMm: 2.2, padDiameterMm: 4.2, plated: false, spec: 'M2', source: 'pad' },
    ],
    components: [],
    edgeConnectors: [
      {
        componentId: 'j1',
        designator: 'J1',
        name: 'USB-C',
        footprint: 'USB-C-16P',
        connectorType: 'usb-c',
        side: 'top',
        x: 35,
        y: 3.1,
        angleDeg: 0,
        matingDirection: { x: 0, y: -1 },
        widthMm: 9.0,
        bodyDepthMm: 7.3,
        heightMm: 3.26,
        protrusionMm: 0.55,
        alignmentAngleDeg: 0,
        nearestEdge: {
          edgeIndex: 0,
          start: { x: 0, y: 0 },
          end: { x: 70, y: 0 },
          outwardNormal: { x: 0, y: -1 },
          edgeLengthMm: 70,
          distanceMm: 3.1,
          paramT: 0.5,
        },
        cutout: {
          widthMm: 9.6,
          heightMm: 4.0,
          centerZOffsetMm: 1.63,
          openTop: false,
          minProtrusionMm: 0.2,
          maxProtrusionMm: 3.2,
          plugClearanceDepthMm: 2.8,
          requiresWallCutout: true,
        },
      },
      {
        componentId: 'j2',
        designator: 'J2',
        name: 'RA-Header',
        footprint: 'HDR-M-2.54-1x4-RA',
        connectorType: 'pin-header',
        side: 'top',
        x: 68,
        y: 15,
        angleDeg: 90,
        matingDirection: { x: 1, y: 0 },
        widthMm: 10.16,
        bodyDepthMm: 2.54,
        heightMm: 3.2,
        protrusionMm: 2.0,
        alignmentAngleDeg: 0,
        nearestEdge: {
          edgeIndex: 1,
          start: { x: 70, y: 0 },
          end: { x: 70, y: 30 },
          outwardNormal: { x: 1, y: 0 },
          edgeLengthMm: 30,
          distanceMm: 2.0,
          paramT: 0.5,
        },
        cutout: {
          widthMm: 11.2,
          heightMm: 4.2,
          centerZOffsetMm: 1.6,
          openTop: true,
          minProtrusionMm: 0,
          maxProtrusionMm: 6.5,
          plugClearanceDepthMm: 4.0,
          requiresWallCutout: true,
        },
      },
    ],
    metadata: {
      parserVersion: '1.0.0',
      warnings: [],
      stats: { totalRecords: 0, resolvedAtoms: 0, footprintDocs: 0 },
    },
  };
}

describe('@eprj-mcad/enclosure', () => {
  it('generates a strictly watertight 2-manifold STL for concave L-shaped PCB with window + open-top cutouts and 4 hollow standoffs', () => {
    const board = makeLShapedBoard();
    const res = generateEnclosure(board, {
      wallThicknessMm: 2.0,
      bottomThicknessMm: 2.0,
      clearanceMm: 0.4,
      standoffHeightMm: 3.0,
      wallHeightAbovePcbMm: 10.0,
    });

    assert.equal(res.validation.errors.join('; '), '');
    assert.equal(res.validation.valid, true);
    assert.equal(res.validation.watertight, true);
    assert.equal(res.validation.boundaryEdgeCount, 0);
    assert.equal(res.validation.nonManifoldEdgeCount, 0);
    assert.equal(res.validation.degenerateCount, 0);
    assert.ok(res.validation.signedVolumeMm3 > 5000);
    assert.equal(res.standoffs.length, 4);
    assert.equal(res.cutouts.length, 2);

    const binStl = exportStlBinary(res.mesh);
    const inspected = inspectStlBinaryBuffer(binStl);
    assert.equal(inspected.validLength, true);
    assert.equal(inspected.triangleCount, res.mesh.triangles.length);

    const asciiStl = exportStlAscii(res.mesh);
    assert.ok(asciiStl.startsWith('solid '));
    assert.ok(asciiStl.includes('endsolid '));

    const dxf = exportEnclosureDxf(board, res);
    assert.ok(dxf.includes('AC1009'));
    assert.ok(dxf.includes('ENCLOSURE_OUTER'));
    assert.ok(dxf.includes('CONNECTOR_CUTOUTS'));
    assert.ok(dxf.includes('EOF'));
  });

  it('parses Binary and ASCII STL, transforms rigid body, and auto-aligns standoff support plane to PCB bottom', () => {
    const board = makeLShapedBoard();
    const res = generateEnclosure(board, {
      wallThicknessMm: 2.0,
      bottomThicknessMm: 2.0,
      clearanceMm: 0.4,
      standoffHeightMm: 3.0,
      wallHeightAbovePcbMm: 10.0,
    });

    const binParsed = parseStl(exportStlBinary(res.mesh, 'bin-test'));
    const asciiParsed = parseStl(exportStlAscii(res.mesh, 'ascii-test'));
    assert.equal(binParsed.format, 'binary');
    assert.equal(asciiParsed.format, 'ascii');
    assert.equal(binParsed.triangleCount, res.mesh.triangles.length);
    assert.equal(asciiParsed.triangleCount, res.mesh.triangles.length);
    assert.ok(Math.abs(binParsed.bounds.sizeZ - 16.6) < 0.05);

    // Shift raw STL arbitrarily off-center and verify auto-align snaps XY center & Z standoff top (5.0mm) back to PCB
    const shifted = transformMesh(binParsed, {
      offsetMm: { x: 120, y: -45, z: 30 },
      rotationDeg: { x: 0, y: 0, z: 0 },
    });
    const aligned = computeAutoAlignTransform(shifted, board);
    assert.equal(aligned.supportSource, 'standoff-pad');
    assert.ok(Math.abs(aligned.detectedSupportZMm - 35.0) < 0.15);

    const seated = transformMesh(shifted, aligned.transform);
    assert.ok(Math.abs(seated.bounds.minZ - -5.0) < 0.15);
    assert.ok(Math.abs(seated.bounds.center.x - 35.0) < 0.15);
    assert.ok(Math.abs(seated.bounds.center.y - 27.5) < 0.15);
  });

  it('auto-mates two overlapping split shells (independent Z=0 origins) flush at outer parting rims', () => {
    const board = makeLShapedBoard();
    // Build rectangular bottom shell (Z: 0..10, inner floor Z=2, top outer rim Z=10)
    // and independently exported top lid (Z: 0..7, bottom outer rim Z=0, ceiling top Z=7)
    const boxTris = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): Triangle3D[] => {
      const t: Triangle3D[] = [];
      const q = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }, c: { x: number; y: number; z: number }, d: { x: number; y: number; z: number }) => {
        t.push({ a, b, c }, { a, b: c, c: d });
      };
      q({ x: x0, y: y0, z: z1 }, { x: x1, y: y0, z: z1 }, { x: x1, y: y1, z: z1 }, { x: x0, y: y1, z: z1 });
      q({ x: x0, y: y1, z: z0 }, { x: x1, y: y1, z: z0 }, { x: x1, y: y0, z: z0 }, { x: x0, y: y0, z: z0 });
      q({ x: x0, y: y0, z: z0 }, { x: x1, y: y0, z: z0 }, { x: x1, y: y0, z: z1 }, { x: x0, y: y0, z: z1 });
      q({ x: x1, y: y1, z: z0 }, { x: x0, y: y1, z: z0 }, { x: x0, y: y1, z: z1 }, { x: x1, y: y1, z: z1 });
      q({ x: x0, y: y1, z: z0 }, { x: x0, y: y0, z: z0 }, { x: x0, y: y0, z: z1 }, { x: x0, y: y1, z: z1 });
      q({ x: x1, y: y0, z: z0 }, { x: x1, y: y1, z: z0 }, { x: x1, y: y1, z: z1 }, { x: x1, y: y0, z: z1 });
      return t;
    };

    const bottomMesh = parseStl(
      exportStlBinary({
        triangles: [
          ...boxTris(0, 74, 0, 59, 0, 2.0), // floor
          ...boxTris(0, 2, 2, 57, 2, 10.0), // left wall
          ...boxTris(72, 74, 2, 57, 2, 10.0), // right wall
          ...boxTris(0, 74, 0, 2, 2, 10.0), // front wall
          ...boxTris(0, 74, 57, 59, 2, 10.0), // back wall
        ],
      }),
    );

    const topMesh = parseStl(
      exportStlBinary({
        triangles: [
          ...boxTris(0, 74, 0, 59, 5.0, 7.0), // ceiling
          ...boxTris(0, 2, 2, 57, 0.0, 5.0), // left skirt
          ...boxTris(72, 74, 2, 57, 0.0, 5.0), // right skirt
          ...boxTris(0, 74, 0, 2, 0.0, 5.0), // front skirt
          ...boxTris(0, 74, 57, 59, 0.0, 5.0), // back skirt
        ],
      }),
    );

    // Both start at Z=0 => 100% Z overlap
    assert.ok(computeZOverlapRatio(bottomMesh.bounds, topMesh.bounds) > 0.9);

    // Even with generic filenames ('partA.stl', 'partB.stl'), geometric openness detects bottom vs top!
    const mated = computeSplitShellAutoMate(
      [
        { id: 'a', name: 'partA.stl', rawMesh: topMesh },
        { id: 'b', name: 'partB.stl', rawMesh: bottomMesh },
      ],
      board,
      { seamGapMm: 0.2 },
    );
    assert.ok(mated && mated.applied);
    assert.equal(mated.bottomShellId, 'b');
    assert.equal(mated.topShellId, 'a');
    assert.equal(mated.bottomRimRawZMm, 10);
    assert.equal(mated.topRimRawZMm, 0);
    assert.equal(mated.bottomRimWorldZMm, 8); // 10 - 2 (inner floor)
    assert.equal(mated.topRimWorldZMm, 8.2); // 8 + 0.2 seamGap

    const topWorld = transformShellInAssembly(topMesh, mated.perShellLocalTransforms.a, mated.groupTransform);
    assert.ok(Math.abs(topWorld.bounds.minZ - 8.2) < 0.05);
    assert.ok(Math.abs(topWorld.bounds.maxZ - 15.2) < 0.05);
  });
});
