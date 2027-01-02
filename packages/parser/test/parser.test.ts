import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildConservativeVoxelShell,
  decodeSinglePolygonMil,
  MM_TO_MIL,
  parse3DModelTransform,
  parseEasyEdaLog,
  parseEasyEdaObj,
  parseProject,
  signedArea,
  transformObjToLocalAsset,
} from '../src/index.js';

describe('@eprj-mcad/parser', () => {
  it('resolves final-consistency ticket/client conflicts and deletions in EasyEDA log streams', () => {
    const log = [
      '{"type":"DOCHEAD","ticket":1}||{"docType":"PCB","client":"1f0f511a4641034c","uuid":"81ace96648894616","updateTime":1777537222142,"version":"1777537222142"}|',
      '{"type":"META","ticket":1,"id":"META"}||{"board":"1111222233334444","parent":"","title":"TestBoard","source":"","zIndex":null,"folder":""}|',
      '{"type":"PAD","ticket":2,"id":"aaaa1111bbbb2222"}||{"centerX":100,"centerY":100}|',
      '{"type":"PAD","ticket":5,"id":"aaaa1111bbbb2222"}||{"centerX":250,"centerY":300}|',
      '{"type":"PAD","ticket":3,"id":"cccc3333dddd4444"}||{"centerX":500,"centerY":500}|',
      '{"type":"PAD","ticket":6,"id":"cccc3333dddd4444"}||',
    ].join('\n');

    const parsed = parseEasyEdaLog(log);
    assert.equal(parsed.sections.length, 1);
    const pads = parsed.sections[0].atoms.filter((a) => a.type === 'PAD');
    assert.equal(pads.length, 1);
    assert.equal(pads[0].id, 'aaaa1111bbbb2222');
    assert.equal(pads[0].data?.centerX, 250);
  });

  it('decodes EasyEDA rectangle, circle, and L/ARC polygons in mil to mm accurately', () => {
    const rectMm = decodeSinglePolygonMil(['R', 0, 40 * MM_TO_MIL, 60 * MM_TO_MIL, 40 * MM_TO_MIL, 0, 0]);
    assert.equal(rectMm.length, 4);
    assert.ok(Math.abs(signedArea(rectMm) - 60 * 40) < 0.05);

    const lPoly = decodeSinglePolygonMil([
      0, 0, 'L', 50 * MM_TO_MIL, 0, 50 * MM_TO_MIL, 20 * MM_TO_MIL, 30 * MM_TO_MIL, 20 * MM_TO_MIL,
      30 * MM_TO_MIL, 40 * MM_TO_MIL, 0, 40 * MM_TO_MIL, 0, 0,
    ]);
    assert.equal(lPoly.length, 6);
    // Area of L-shape: 50*20 + 30*20 = 1600 mm^2
    assert.ok(Math.abs(signedArea(lPoly) - 1600) < 0.1);
  });

  it('parses an .eprj3 folder project into BoardGeometry IR with outline, holes, components, and edge connectors', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'eprj-mcad-parser-'));
    try {
      await fs.mkdir(path.join(tmpDir, 'pcb'), { recursive: true });
      await fs.writeFile(
        path.join(tmpDir, 'demo.eprj3'),
        JSON.stringify({ title: 'DemoSensor', version: '3.0' }),
      );

      const m = (mm: number) => Number((mm * MM_TO_MIL).toFixed(4));
      const epcb2 = [
        '{"type":"DOCHEAD","ticket":1}||{"docType":"PCB","client":"1f0f511a4641034c","uuid":"81ace96648894616","updateTime":1777537222142,"version":"1777537222142"}|',
        '{"type":"CANVAS","ticket":1,"id":"CANVAS"}||{"originX":0,"originY":0,"unit":"mm","gridXSize":10,"gridYSize":10,"snapXSize":1,"snapYSize":1,"altSnapXSize":0.1,"altSnapYSize":0.1,"gridType":"GRID","multiGridType":"GRID","multiGridRatio":10,"highlightValue":0.5,"layerBrightness":"NORMAL"}|',
        '{"type":"META","ticket":1,"id":"META"}||{"board":"1111222233334444","parent":"","title":"SensorPCB","source":"","zIndex":null,"folder":""}|',
        `{"type":"BOARD","ticket":2,"id":"BOARD"}||{"path":[["R",0,${m(30)},${m(50)},${m(30)},0,0]]}|`,
        '{"type":"LAYER_PHYS","ticket":2,"id":"[\\"LAYER_PHYS\\",361]"}||{"material":"FR-4","thickness":16,"permittivity":4.5,"lossTangent":0.02,"isKeepIsland":false,"zIndex":1}|',
        `{"type":"PAD","ticket":3,"id":"1000000000000001"}||{"partitionId":null,"groupId":0,"layerId":12,"locked":false,"zIndex":-1,"netName":"","num":"H1","centerX":${m(4)},"centerY":${m(4)},"padAngle":0,"hole":{"holeType":"ROUND","width":${m(3.2)},"height":${m(3.2)}},"defaultPad":{"padType":"ELLIPSE","width":${m(5.6)},"height":${m(5.6)}},"specialPad":[],"padOffsetX":0,"padOffsetY":0,"relativeAngle":0,"plated":false,"padType":"NORMAL","topSolderExpansion":null,"bottomSolderExpansion":null,"topPasteExpansion":null,"bottomPasteExpansion":null,"connectMode":null,"spokeSpace":null,"spokeWidth":null,"spokeAngle":null,"padLen":0}|`,
        `{"type":"COMPONENT","ticket":4,"id":"2000000000000001"}||{"partitionId":null,"groupId":0,"layerId":1,"locked":false,"zIndex":-1,"x":${m(25)},"y":${m(3.2)},"angle":0,"attrs":{"DeviceName":"USB-C-16P","Devices":"[]","Footprints":"[]"},"footprintPrimitives":true}|`,
        '{"type":"ATTR","ticket":5,"id":"2000000000000001a1"}||{"locked":false,"zIndex":null,"layerId":3,"parentId":"2000000000000001","x":null,"y":null,"key":"Designator","value":"J1","keyVisible":false,"valueVisible":true,"fontFamily":"default","fontSize":40,"strokeWidth":6,"bold":false,"italic":false,"origin":"CENTER_MIDDLE","angle":0,"reverse":false,"expansion":0,"mirror":false}|',
        '{"type":"ATTR","ticket":6,"id":"2000000000000001a2"}||{"locked":false,"zIndex":null,"layerId":3,"parentId":"2000000000000001","x":null,"y":null,"key":"Footprint","value":"USB-C-16P","keyVisible":false,"valueVisible":false,"fontFamily":"default","fontSize":40,"strokeWidth":6,"bold":false,"italic":false,"origin":"CENTER_MIDDLE","angle":0,"reverse":false,"expansion":0,"mirror":false}',
      ].join('\n');

      await fs.writeFile(path.join(tmpDir, 'pcb', 'SensorPCB.epcb2'), epcb2);
      const board = await parseProject(tmpDir);

      assert.equal(board.projectName, 'DemoSensor');
      assert.equal(board.boardName, 'SensorPCB');
      assert.equal(board.thicknessMm, 1.6);
      assert.ok(Math.abs(board.bounds.width - 50) < 0.05);
      assert.ok(Math.abs(board.bounds.height - 30) < 0.05);
      assert.equal(board.mountingHoles.length, 1);
      assert.equal(board.mountingHoles[0].spec, 'M3');
      assert.equal(board.components.length, 1);
      assert.equal(board.edgeConnectors.length, 1);
      assert.equal(board.edgeConnectors[0].connectorType, 'usb-c');
      // Center at y=3.2, frontFaceOffset=3.65 toward -Y => protrusion = +0.45mm beyond y=0 edge!
      assert.ok(Math.abs(board.edgeConnectors[0].protrusionMm - 0.45) < 0.05);
      assert.equal(board.edgeConnectors[0].alignmentAngleDeg, 0);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('parses EasyEDA inline-MTL OBJ, applies 3D Model Transform (sizeZ=0, rotZ, negative offZ), and builds conservative voxel proxy', () => {
    // 10x6x12mm box with 2 inline materials (metal + housing), quad faces
    const obj = [
      'v -5 -3 0',
      'v 5 -3 0',
      'v 5 3 0',
      'v -5 3 0',
      'v -5 -3 12',
      'v 5 -3 12',
      'v 5 3 12',
      'v -5 3 12',
      'newmtl housing',
      'Kd 0.15 0.15 0.18',
      'd 1.0',
      'endmtl',
      'newmtl metal',
      'Kd 0.85 0.85 0.88',
      'endmtl',
      'usemtl housing',
      'f 1 2 3 4',
      'f 5 6 7 8',
      'usemtl metal',
      'f 1 2 6 5',
      'f 2 3 7 6',
      'f 3 4 8 7',
      'f 4 1 5 8',
    ].join('\n');

    const raw = parseEasyEdaObj(obj);
    assert.equal(raw.triangleCount, 12);
    assert.equal(raw.materials.length, 2);
    assert.equal(raw.groups.length, 2);
    assert.ok(raw.materials[1].metallicHint > 0.7, 'Bright neutral material should infer metallic PBR hint');

    // sizeX=10mm (393.7008 mil), sizeY=6mm (236.2205 mil), sizeZ=0 (preserve native Z=12mm!),
    // rotZ=90 deg (swaps X=6mm, Y=10mm), offX=+1mm, offY=-2mm, offZ=-3mm (pins below top surface!)
    const m = (mm: number) => (mm * MM_TO_MIL).toFixed(4);
    const tf = parse3DModelTransform(`${m(10)},${m(6)},0,90,0,0,${m(1)},${m(-2)},${m(-3)}`);
    assert.ok(tf && tf.kind === 'tuple9');
    assert.equal(tf.sizeZMm, 0);

    const asset = transformObjToLocalAsset(raw, tf, { x: 0, y: 0 }, {
      key: 'test-part',
      title: 'TestPart',
      source: 'local-obj',
    });
    assert.ok(Math.abs((asset.boundsMm.maxX - asset.boundsMm.minX) - 6.0) < 0.05);
    assert.ok(Math.abs((asset.boundsMm.maxY - asset.boundsMm.minY) - 10.0) < 0.05);
    assert.ok(Math.abs(asset.boundsMm.minZ - -3.0) < 0.05);
    assert.ok(Math.abs(asset.boundsMm.maxZ - 9.0) < 0.05);
    assert.equal(asset.collisionProxyKind, 'exact');

    // Verify voxel shell stays conservative and bounded
    const voxelTris = buildConservativeVoxelShell(asset.positions, asset.boundsMm, 12);
    assert.ok(voxelTris.length >= 108, 'Conservative voxel shell must generate outer boundary triangles');
  });

  it('loads DEVICE 3D Model bindings + local models/<uuid>.obj offline and extracts exact topHeightMm & bottomProtrusionMm', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'eprj-mcad-3d-'));
    try {
      await fs.mkdir(path.join(tmpDir, 'pcb'), { recursive: true });
      await fs.mkdir(path.join(tmpDir, 'models'), { recursive: true });
      await fs.writeFile(path.join(tmpDir, 'real3d.eprj3'), JSON.stringify({ name: 'Real3DTest' }));

      // Write a 15.6 x 14.0 x 19.45 mm key switch OBJ in models/<uuid>.obj
      const modelUuid = 'f66d7f13040d44b7a3a26d79ac1b1f05';
      const obj = [
        'v -7.8 -7.0 0',
        'v 7.8 -7.0 0',
        'v 7.8 7.0 0',
        'v -7.8 7.0 0',
        'v -7.8 -7.0 19.45',
        'v 7.8 -7.0 19.45',
        'v 7.8 7.0 19.45',
        'v -7.8 7.0 19.45',
        'newmtl switch_body',
        'Kd 0.25 0.25 0.28',
        'endmtl',
        'usemtl switch_body',
        'f 1 2 3 4',
        'f 5 6 7 8',
        'f 1 2 6 5',
        'f 2 3 7 6',
        'f 3 4 8 7',
        'f 4 1 5 8',
      ].join('\n');
      await fs.writeFile(path.join(tmpDir, 'models', `${modelUuid}.obj`), obj, 'utf8');

      const m = (mm: number) => Number((mm * MM_TO_MIL).toFixed(4));
      const epcb2 = [
        '{"type":"DOCHEAD","ticket":1}||{"docType":"DEVICE","client":"1f0f511a4641034c","uuid":"90b99649cd95dfc8","updateTime":1777537222142,"version":"1777537222142"}|',
        `{"type":"META","ticket":1,"id":"META"}||{"title":"CPG1511F01S05","source":"","tags":[],"images":[],"attributes":{"Footprint":"73aa28bc206d0eef","3D Model":"${modelUuid}","3D Model Title":"KEY-TH_L15.6-W14.0-H15.3","3D Model Transform":"614.172,551.18,0,90,0,0,25,-150,-137.795","Supplier Part":"C400225"}}|`,
        '{"type":"DOCHEAD","ticket":1}||{"docType":"PCB","client":"1f0f511a4641034c","uuid":"81ace96648894616","updateTime":1777537222142,"version":"1777537222142"}|',
        '{"type":"CANVAS","ticket":1,"id":"CANVAS"}||{"originX":0,"originY":0,"unit":"mm","gridXSize":10,"gridYSize":10,"snapXSize":1,"snapYSize":1,"altSnapXSize":0.1,"altSnapYSize":0.1,"gridType":"GRID","multiGridType":"GRID","multiGridRatio":10,"highlightValue":0.5,"layerBrightness":"NORMAL"}|',
        '{"type":"META","ticket":1,"id":"META"}||{"board":"1111222233334444","parent":"","title":"KeyPCB","source":"","zIndex":null,"folder":""}|',
        `{"type":"BOARD","ticket":2,"id":"BOARD"}||{"path":[["R",0,${m(40)},${m(50)},${m(40)},0,0]]}|`,
        '{"type":"LAYER_PHYS","ticket":2,"id":"[\\"LAYER_PHYS\\",361]"}||{"material":"FR-4","thickness":16,"permittivity":4.5,"lossTangent":0.02,"isKeepIsland":false,"zIndex":1}|',
        `{"type":"COMPONENT","ticket":3,"id":"6ac031259b03fad8"}||{"partitionId":null,"groupId":0,"layerId":1,"locked":false,"zIndex":-1,"x":${m(25)},"y":${m(20)},"angle":0,"attrs":{"DeviceName":"{\\"name\\":\\"CPG1511F01S05\\",\\"uuid\\":\\"90b99649cd95dfc8\\",\\"source\\":\\"\\"}"},"footprintPrimitives":true}|`,
        '{"type":"ATTR","ticket":4,"id":"6ac031259b03fad8a1"}||{"locked":false,"zIndex":null,"layerId":3,"parentId":"6ac031259b03fad8","x":null,"y":null,"key":"Designator","value":"K1","keyVisible":false,"valueVisible":true,"fontFamily":"default","fontSize":40,"strokeWidth":6,"bold":false,"italic":false,"origin":"CENTER_MIDDLE","angle":0,"reverse":false,"expansion":0,"mirror":false}|',
        '{"type":"ATTR","ticket":5,"id":"6ac031259b03fad8a2"}||{"locked":false,"zIndex":null,"layerId":3,"parentId":"6ac031259b03fad8","x":null,"y":null,"key":"Device","value":"90b99649cd95dfc8","keyVisible":false,"valueVisible":false,"fontFamily":"default","fontSize":40,"strokeWidth":6,"bold":false,"italic":false,"origin":"CENTER_MIDDLE","angle":0,"reverse":false,"expansion":0,"mirror":false}',
      ].join('\n');

      await fs.writeFile(path.join(tmpDir, 'pcb', 'KeyPCB.epcb2'), epcb2, 'utf8');
      const board = await parseProject(tmpDir, { offline: true });

      assert.equal(board.components.length, 1);
      const k1 = board.components[0];
      assert.equal(k1.designator, 'K1');
      assert.equal(k1.modelSource, 'local-obj');
      assert.equal(k1.heightSource, '3d-model');
      assert.equal(k1.sizeSource, '3d-model');
      // 19.45mm total height with offZ = -137.795 mil (-3.50mm) => topHeight = 15.95mm, bottomProtrusion = 3.50 - 1.60 = 1.90mm!
      assert.ok(Math.abs((k1.topHeightMm ?? 0) - 15.95) < 0.05, `Expected topHeight ~15.95, got ${k1.topHeightMm}`);
      assert.ok(Math.abs((k1.bottomProtrusionMm ?? 0) - 1.9) < 0.05, `Expected bottomProtrusion ~1.90, got ${k1.bottomProtrusionMm}`);
      assert.ok(Math.abs((k1.bodyCenterOffsetMm?.x ?? 0) - 0.635) < 0.02);
      assert.ok(Math.abs((k1.bodyCenterOffsetMm?.y ?? 0) - -3.81) < 0.02);
      assert.equal(board.metadata.modelLoadingStats?.localObj, 1);
      assert.equal(board.metadata.modelLoadingStats?.uniqueAssets, 1);
      assert.ok(board.modelAssets && k1.modelAssetKey && board.modelAssets[k1.modelAssetKey]);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('decodes EasyEDA inline-MTL d=0.0 as opaque (1.0) while preserving standard Wavefront dissolve', () => {
    const easyEdaObj = [
      'newmtl shield',
      'Kd 0.85 0.85 0.85',
      'Ks 0.68 0.68 0.68',
      'd 0.0',
      'endmtl',
      'newmtl lens',
      'Kd 0.9 0.9 0.9',
      'd 0.35',
      'endmtl',
      'v 0 0 0',
      'v 1 0 0',
      'v 0 1 0',
      'usemtl shield',
      'f 1 2 3',
      'usemtl lens',
      'f 1 2 3',
    ].join('\n');
    const parsedEasy = parseEasyEdaObj(easyEdaObj);
    const shieldMat = parsedEasy.materials.find((m) => m.name === 'shield');
    const lensMat = parsedEasy.materials.find((m) => m.name === 'lens');
    assert.ok(shieldMat && Math.abs(shieldMat.opacity - 1.0) < 1e-6);
    assert.ok(shieldMat && shieldMat.metallicHint >= 0.8);
    assert.ok(lensMat && Math.abs(lensMat.opacity - 0.65) < 1e-6);

    const stdObj = [
      'newmtl body',
      'Kd 0.2 0.2 0.2',
      'd 1.0',
      'newmtl glass',
      'Kd 0.8 0.9 1.0',
      'd 0.45',
      'v 0 0 0',
      'v 1 0 0',
      'v 0 1 0',
      'usemtl body',
      'f 1 2 3',
      'usemtl glass',
      'f 1 2 3',
    ].join('\n');
    const parsedStd = parseEasyEdaObj(stdObj);
    const bodyMat = parsedStd.materials.find((m) => m.name === 'body');
    const glassMat = parsedStd.materials.find((m) => m.name === 'glass');
    assert.ok(bodyMat && Math.abs(bodyMat.opacity - 1.0) < 1e-6);
    assert.ok(glassMat && Math.abs(glassMat.opacity - 0.45) < 1e-6);
  });

  it('resolves 100% offline local-obj 3D models across all 5 built-in competition example boards', async () => {
    const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
    const exampleDirs = [
      'examples/case-1-screw-collision',
      'examples/case-1-screw-collision/fixed',
      'examples/case-2-typec-sensor-shell',
      'examples/case-3-complex-board',
      'examples/case-4-external-shell-collision',
    ];
    for (const rel of exampleDirs) {
      const board = await parseProject(path.join(repoRoot, rel), { offline: true });
      const stats = board.metadata.modelLoadingStats;
      assert.ok(stats, `${rel} must report modelLoadingStats`);
      assert.equal(stats.localObj, board.components.length, `${rel}: expected 100% localObj offline`);
      assert.equal(stats.procedural, 0, `${rel}: expected 0 procedural fallbacks`);
      assert.equal(stats.box, 0, `${rel}: expected 0 box fallbacks`);
      assert.equal(stats.failedFetches, 0, `${rel}: expected 0 network fetch failures offline`);
      assert.ok(board.components.every((c) => c.modelSource === 'local-obj' && c.heightSource === '3d-model'));
    }
  });
});
