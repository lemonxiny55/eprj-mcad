import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { BoardGeometry } from '@eprj-mcad/parser';
import {
  checkExternalShellCollision,
  runMechanicalChecks,
  testTriangleVsObb3D,
  testTriangleVsTriangleClearance3D,
} from '../src/index.js';

function makeBaseBoard(): BoardGeometry {
  return {
    schemaVersion: '1.0',
    projectName: 'UnitTestBoard',
    boardName: 'Main',
    sourcePath: 'memory://test',
    sourceFormat: 'board-json',
    units: 'mm',
    thicknessMm: 1.6,
    outline: [
      { x: 0, y: 0 },
      { x: 60, y: 0 },
      { x: 60, y: 40 },
      { x: 0, y: 40 },
    ],
    cutouts: [],
    bounds: { minX: 0, minY: 0, maxX: 60, maxY: 40, width: 60, height: 40 },
    mountingHoles: [
      {
        id: 'h1',
        designator: 'H1',
        x: 5,
        y: 5,
        drillDiameterMm: 3.2,
        padDiameterMm: 5.8,
        plated: false,
        spec: 'M3',
        source: 'pad',
      },
    ],
    components: [],
    edgeConnectors: [],
    metadata: {
      parserVersion: '1.0.0',
      warnings: [],
      stats: { totalRecords: 0, resolvedAtoms: 0, footprintDocs: 0 },
    },
  };
}

describe('@eprj-mcad/rules', () => {
  it('detects M3 screw head collision and provides exact escape vector that clears the violation', () => {
    const board = makeBaseBoard();
    // M3 keepout radius = 6.0/2 + 0.5 = 3.5mm around (5,5)
    // Place 0603 capacitor (1.6 x 0.8) at (7.5, 5.0) => nearest edge at x=6.7 => dist=1.7mm < 3.5mm!
    board.components.push({
      id: 'c1',
      designator: 'C1',
      name: '100nF',
      value: '100nF',
      footprint: '0603',
      side: 'top',
      x: 7.5,
      y: 5.0,
      angleDeg: 0,
      widthMm: 1.6,
      depthMm: 0.8,
      heightMm: 0.55,
      sizeSource: 'footprint-db',
      heightSource: 'footprint-db',
      category: 'passive',
      attrs: {},
    });

    const report1 = runMechanicalChecks(board);
    assert.equal(report1.passed, false);
    assert.equal(report1.violations.length, 1);
    assert.equal(report1.violations[0].ruleId, 'SCREW_KEEPOUT');
    const delta = report1.violations[0].suggestedDeltaMm!;
    assert.ok(delta.x > 1.8);

    // Apply exact suggested escape vector -> must pass cleanly!
    board.components[0].x += delta.x;
    board.components[0].y += delta.y;
    const report2 = runMechanicalChecks(board);
    assert.equal(report2.passed, true);
    assert.equal(report2.violations.length, 0);
  });

  it('flags deeply recessed USB-C connector and misaligned connector', () => {
    const board = makeBaseBoard();
    board.edgeConnectors.push({
      componentId: 'j1',
      designator: 'J1',
      name: 'USB-C',
      footprint: 'USB-C-16P',
      connectorType: 'usb-c',
      side: 'top',
      x: 30,
      y: 5.0,
      angleDeg: 0,
      matingDirection: { x: 0, y: -1 },
      widthMm: 9.0,
      bodyDepthMm: 7.3,
      heightMm: 3.26,
      protrusionMm: -1.35, // Recessed 1.35mm inside edge!
      alignmentAngleDeg: 0,
      nearestEdge: {
        edgeIndex: 0,
        start: { x: 0, y: 0 },
        end: { x: 60, y: 0 },
        outwardNormal: { x: 0, y: -1 },
        edgeLengthMm: 60,
        distanceMm: 5.0,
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
    });

    const report = runMechanicalChecks(board, {
      enclosureWallThicknessMm: 2.0,
      enclosureClearanceMm: 0.4,
    });
    assert.equal(report.passed, false);
    assert.equal(report.violations[0].ruleId, 'EDGE_CONNECTOR_RECESS');
    assert.ok((report.violations[0].suggestedDeltaMm?.y ?? 0) < -1.0);
  });

  it('flags components exceeding maxHeightMm cavity envelope', () => {
    const board = makeBaseBoard();
    board.components.push({
      id: 'ce1',
      designator: 'CE1',
      name: '470uF',
      value: '470uF/25V',
      footprint: 'CAP-ELEC-10x14.5',
      side: 'top',
      x: 30,
      y: 20,
      angleDeg: 0,
      widthMm: 10,
      depthMm: 10,
      heightMm: 14.5,
      sizeSource: 'footprint-db',
      heightSource: 'footprint-db',
      category: 'electrolytic',
      attrs: {},
    });

    const report = runMechanicalChecks(board, { maxHeightMm: 12.0 });
    assert.equal(report.passed, false);
    assert.equal(report.violations[0].ruleId, 'HEIGHT_LIMIT_EXCEEDED');
    assert.equal(report.violations[0].overlapMm, 2.5);
  });

  it('distinguishes rotated OBB non-collision vs penetration using exact 13-axis SAT', () => {
    const obb = { cx: 10, cy: 10, cz: 5, hx: 2, hy: 2, hz: 2, angleDeg: 45 };
    // World AABB spans [10 - 2.828, 10 + 2.828] in X/Y, but corner (12.6, 12.6) is OUTSIDE the 45°-rotated diamond!
    const nearCornerTri = {
      a: { x: 12.2, y: 12.2, z: 4 },
      b: { x: 13.0, y: 12.2, z: 4 },
      c: { x: 12.2, y: 13.0, z: 6 },
    };
    assert.equal(testTriangleVsObb3D(nearCornerTri, obb), null, 'Triangle inside world AABB but outside rotated OBB must not collide');

    // Horizontal ceiling plate slicing through Z = 6.2 (penetrates top face Z=7.0 by 0.8mm)
    const ceilingTri = {
      a: { x: 0, y: 0, z: 6.2 },
      b: { x: 20, y: 0, z: 6.2 },
      c: { x: 10, y: 20, z: 6.2 },
    };
    const hit = testTriangleVsObb3D(ceilingTri, obb);
    assert.ok(hit && hit.intersects);
    assert.ok(Math.abs(hit.penetrationMm - 0.8) < 0.05, `Expected ~0.8mm penetration, got ${hit.penetrationMm}`);
    assert.ok(hit.escapeAxisWorld.z > 0.9);
  });

  it('runs BVH-accelerated EXTERNAL_SHELL_COLLISION on a 4000-triangle mesh in milliseconds with exact hit indices', () => {
    const board = makeBaseBoard();
    board.components.push({
      id: 'ce1',
      designator: 'CE1',
      name: '470uF',
      value: '470uF',
      footprint: 'CAP-ELEC-10x10.5',
      side: 'top',
      x: 30,
      y: 20,
      angleDeg: 0,
      widthMm: 10,
      depthMm: 10,
      heightMm: 10.5, // top at z = 1.6 + 10.5 = 12.1mm
      sizeSource: 'footprint-db',
      heightSource: 'footprint-db',
      category: 'electrolytic',
      attrs: {},
    });

    // Build a 45x45 grid (4050 triangles) ceiling at z = 10.0mm (penetrates CE1 top 12.1+0.2=12.3 by 2.3mm)
    const triangles = [];
    const nx = 45;
    const ny = 45;
    for (let ix = 0; ix < nx; ix++) {
      for (let iy = 0; iy < ny; iy++) {
        const x0 = (ix / nx) * 60;
        const x1 = ((ix + 1) / nx) * 60;
        const y0 = (iy / ny) * 40;
        const y1 = ((iy + 1) / ny) * 40;
        const z = 10.0;
        triangles.push(
          { a: { x: x0, y: y0, z }, b: { x: x1, y: y0, z }, c: { x: x1, y: y1, z } },
          { a: { x: x0, y: y0, z }, b: { x: x1, y: y1, z }, c: { x: x0, y: y1, z } },
        );
      }
    }
    assert.equal(triangles.length, 4050);

    const res = checkExternalShellCollision(board, { triangles }, { clearanceMm: 0.2, shellName: 'dense-lid.stl' });
    assert.equal(res.violations.length, 1);
    assert.equal(res.violations[0].ruleId, 'EXTERNAL_SHELL_COLLISION');
    assert.equal(res.violations[0].designator, 'CE1');
    assert.ok((res.violations[0].collidingTriangleIndices?.length ?? 0) > 20);
    assert.ok((res.violations[0].collidingTriangleIndices?.length ?? 0) < 400);
    assert.ok(Math.abs((res.violations[0].maxPenetrationMm ?? 0) - 2.3) < 0.1);
    assert.ok(res.summary.bvhBuildMs + res.summary.queryMs < 100, '4050-tri BVH+SAT must complete in < 100ms');

    // Lift ceiling above 13.0mm -> zero collisions!
    const lifted = {
      triangles: triangles.map((t) => ({
        a: { ...t.a, z: 13.5 },
        b: { ...t.b, z: 13.5 },
        c: { ...t.c, z: 13.5 },
      })),
    };
    const clearRes = checkExternalShellCollision(board, lifted, { clearanceMm: 0.2 });
    assert.equal(clearRes.violations.length, 0);
    assert.equal(clearRes.summary.collidingTriangleCount, 0);
  });

  it('uses Stage-2 Tri-vs-Tri SAT on stepped real 3D component meshes to avoid OBB false positives while catching real hits', () => {
    const makeBoxPos = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): number[] => {
      const tris: number[] = [];
      const q = (
        a: [number, number, number],
        b: [number, number, number],
        c: [number, number, number],
        d: [number, number, number],
      ) => {
        tris.push(...a, ...b, ...c, ...a, ...c, ...d);
      };
      q([x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]);
      q([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]);
      q([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]);
      q([x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]);
      q([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]);
      q([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]);
      return tris;
    };

    // Stepped key switch: wide base 14x14x6mm + narrow central stem 4x4x[6..15]mm
    const switchPos = [
      ...makeBoxPos(-7, 7, -7, 7, 0, 6),
      ...makeBoxPos(-2, 2, -2, 2, 6, 15),
    ];

    const board = makeBaseBoard();
    board.modelAssets = {
      'stepped-switch': {
        key: 'stepped-switch',
        title: 'SteppedSwitch',
        source: 'local-obj',
        positions: switchPos,
        normals: new Array(switchPos.length).fill(0),
        materials: [{ name: 'body', diffuse: [0.3, 0.3, 0.35], opacity: 1, metallicHint: 0.1, roughnessHint: 0.6 }],
        groups: [{ materialIndex: 0, startTriangle: 0, triangleCount: switchPos.length / 9 }],
        triangleCount: switchPos.length / 9,
        boundsMm: { minX: -7, maxX: 7, minY: -7, maxY: 7, minZ: 0, maxZ: 15 },
        collisionPositions: switchPos,
        collisionTriangleCount: switchPos.length / 9,
        collisionProxyKind: 'exact',
      },
    };
    board.components.push({
      id: 'k1',
      designator: 'K1',
      name: 'MXSwitch',
      value: '',
      footprint: 'KEY-TH',
      side: 'top',
      x: 30,
      y: 20,
      angleDeg: 0,
      widthMm: 14,
      depthMm: 14,
      heightMm: 15,
      topHeightMm: 15,
      bottomProtrusionMm: 0,
      sizeSource: '3d-model',
      heightSource: '3d-model',
      modelAssetKey: 'stepped-switch',
      modelSource: 'local-obj',
      category: 'switch',
      attrs: {},
    });

    // Top plate at world z = 10.6mm (9mm above PCB top, above wide base 6mm, surrounding stem 4x4 with a 7x7 cutout!)
    const posToTris = (arr: number[]) => {
      const out = [];
      for (let i = 0; i < arr.length; i += 9) {
        out.push({
          a: { x: arr[i], y: arr[i + 1], z: arr[i + 2] },
          b: { x: arr[i + 3], y: arr[i + 4], z: arr[i + 5] },
          c: { x: arr[i + 6], y: arr[i + 7], z: arr[i + 8] },
        });
      }
      return out;
    };
    // Plate with cutout window [26.5..33.5] x [16.5..23.5] around stem [28..32] x [18..22] (1.5mm radial clearance!)
    const windowPlateTris = [
      ...posToTris(makeBoxPos(20, 26.5, 10, 30, 10.6, 12.0)),
      ...posToTris(makeBoxPos(33.5, 40, 10, 30, 10.6, 12.0)),
      ...posToTris(makeBoxPos(26.5, 33.5, 10, 16.5, 10.6, 12.0)),
      ...posToTris(makeBoxPos(26.5, 33.5, 23.5, 30, 10.6, 12.0)),
    ];

    // Stage 1 OBB-only falsely collides because the 14x14x15 box intersects the window frame!
    const obbOnly = checkExternalShellCollision(
      board,
      { triangles: windowPlateTris },
      { clearanceMm: 0.2, useComponentMeshCollision: false, checkPcbBoard: false },
    );
    assert.equal(obbOnly.violations.length, 1);
    assert.equal(obbOnly.summary.collisionMode, 'obb-only');

    // Stage 2 real 3D mesh Tri-vs-Tri SAT sees stem passing cleanly through cutout -> 0 collisions!
    const meshExact = checkExternalShellCollision(
      board,
      { triangles: windowPlateTris },
      { clearanceMm: 0.2, useComponentMeshCollision: true, checkPcbBoard: false },
    );
    assert.equal(meshExact.violations.length, 0);
    assert.equal(meshExact.summary.collisionMode, 'two-stage-mesh');
    assert.equal(meshExact.summary.meshRefinedComponents, 1);

    // Now add a real colliding rib spanning across and slicing straight into the stem [28..32] x [18..22] -> MUST catch!
    const hitBarTris = posToTris(makeBoxPos(24, 36, 19, 21, 12.0, 14.0));
    const meshHit = checkExternalShellCollision(
      board,
      { triangles: hitBarTris },
      { clearanceMm: 0.2, useComponentMeshCollision: true, checkPcbBoard: false },
    );
    assert.equal(meshHit.violations.length, 1);
    assert.equal(meshHit.violations[0].designator, 'K1');

    // Direct clearance distance verification on parallel triangles 0.12mm apart (< 0.2mm clearance -> hit) vs 0.5mm (-> clear)
    const tA = { a: { x: 0, y: 0, z: 0 }, b: { x: 2, y: 0, z: 0 }, c: { x: 0, y: 2, z: 0 } };
    const tClose = { a: { x: 0, y: 0, z: 0.12 }, b: { x: 2, y: 0, z: 0.12 }, c: { x: 0, y: 2, z: 0.12 } };
    const tFar = { a: { x: 0, y: 0, z: 0.5 }, b: { x: 2, y: 0, z: 0.5 }, c: { x: 0, y: 2, z: 0.5 } };
    const closeHit = testTriangleVsTriangleClearance3D(tClose, tA, 0.2);
    assert.ok(closeHit && closeHit.intersects && Math.abs(closeHit.distanceMm - 0.12) < 0.01);
    assert.equal(testTriangleVsTriangleClearance3D(tFar, tA, 0.2), null);
  });

  it('flags through-hole pins protruding below PCB bottom beyond maxBottomHeightMm', () => {
    const board = makeBaseBoard();
    board.components.push({
      id: 'h_pin',
      designator: 'J3',
      name: 'PinHeader',
      value: '',
      footprint: 'HDR-TH_4P',
      side: 'top',
      x: 30,
      y: 20,
      angleDeg: 0,
      widthMm: 10.16,
      depthMm: 2.54,
      heightMm: 8.54,
      topHeightMm: 8.54,
      bottomProtrusionMm: 3.6, // exceeds default maxBottomHeightMm (3.0mm)!
      sizeSource: '3d-model',
      heightSource: '3d-model',
      modelSource: 'local-obj',
      category: 'connector',
      attrs: {},
    });

    const report = runMechanicalChecks(board, { maxHeightMm: 12.0, maxBottomHeightMm: 3.0 });
    assert.equal(report.passed, false);
    assert.equal(report.violations.length, 1);
    assert.equal(report.violations[0].side, 'bottom');
    assert.equal(report.violations[0].ruleId, 'HEIGHT_LIMIT_EXCEEDED');
  });
});
