import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  decodeSinglePolygonMil,
  MM_TO_MIL,
  parseEasyEdaLog,
  parseProject,
  signedArea,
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
});
