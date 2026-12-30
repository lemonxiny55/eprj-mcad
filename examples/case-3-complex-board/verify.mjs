import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseProject } from '../../packages/parser/dist/src/index.js';
import { runMechanicalChecks } from '../../packages/rules/dist/src/index.js';
import {
  exportEnclosureDxf,
  exportStlBinary,
  generateEnclosure,
  inspectStlBinaryBuffer,
} from '../../packages/enclosure/dist/src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export async function verifyCase3(outDir = path.resolve(__dirname, '../../out')) {
  const board = await parseProject(__dirname);

  // Verify 7-vertex chamfered concave L-polygon & 5 mounting holes
  assert.equal(board.outline.length, 7, 'Complex board must retain 7-vertex chamfered L-outline');
  assert.equal(board.mountingHoles.length, 5);

  // At default maxHeight=12mm: expect 2 HEIGHT_LIMIT_EXCEEDED (CE1, L1) + 1 EDGE_CONNECTOR_RECESS (J1)
  const report12 = runMechanicalChecks(board, { maxHeightMm: 12.0 });
  assert.equal(report12.passed, false);
  const heightErrs = report12.violations.filter((v) => v.ruleId === 'HEIGHT_LIMIT_EXCEEDED');
  const recessErrs = report12.violations.filter((v) => v.ruleId === 'EDGE_CONNECTOR_RECESS');
  assert.equal(heightErrs.length, 2, `Expected 2 height violations, got ${heightErrs.length}`);
  assert.deepEqual(heightErrs.map((v) => v.designator).sort(), ['CE1', 'L1']);
  assert.equal(recessErrs.length, 1, `Expected 1 recessed connector error on J1, got ${recessErrs.length}`);
  assert.equal(recessErrs[0].designator, 'J1');

  // Raising maxHeight to 16mm clears both height errors (leaving only J1 recess error)
  const report16 = runMechanicalChecks(board, { maxHeightMm: 16.0 });
  assert.equal(report16.violations.filter((v) => v.ruleId === 'HEIGHT_LIMIT_EXCEEDED').length, 0);

  // Generate watertight enclosure STL on the 7-vertex concave chamfered L-board
  const enclosure = generateEnclosure(board, {
    wallThicknessMm: 2.2,
    bottomThicknessMm: 2.2,
    clearanceMm: 0.4,
    standoffHeightMm: 3.0,
    wallHeightAbovePcbMm: 15.5,
  });

  assert.equal(enclosure.validation.valid, true, enclosure.validation.errors.join('; '));
  assert.equal(enclosure.validation.watertight, true);
  assert.equal(enclosure.validation.boundaryEdgeCount, 0);
  assert.equal(enclosure.validation.nonManifoldEdgeCount, 0);
  assert.equal(enclosure.standoffs.length, 5);

  await fs.mkdir(outDir, { recursive: true });
  const stlPath = path.join(outDir, 'case-3-complex-board.stl');
  const dxfPath = path.join(outDir, 'case-3-complex-board.dxf');
  const stlBuf = exportStlBinary(enclosure.mesh, 'eprj-mcad case-3-complex-board');
  const dxfText = exportEnclosureDxf(board, enclosure);

  await fs.writeFile(stlPath, stlBuf);
  await fs.writeFile(dxfPath, dxfText, 'utf8');

  const stlStat = await fs.stat(stlPath);
  assert.ok(stlStat.size > 1000);
  assert.equal(inspectStlBinaryBuffer(stlBuf).validLength, true);

  return {
    caseId: 'case-3-complex-board',
    outlineVertices: board.outline.length,
    errorsAt12mm: report12.summary.errorCount,
    heightViolations: heightErrs.map((v) => `${v.designator}(${v.actualMm}mm)`),
    recessViolations: recessErrs.map((v) => `${v.designator}(${v.actualMm}mm)`),
    stlPath,
    stlBytes: stlStat.size,
    dxfPath,
    triangles: enclosure.validation.triangleCount,
    volumeMm3: enclosure.validation.signedVolumeMm3,
    standoffs: enclosure.standoffs.length,
    cutouts: enclosure.cutouts.length,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const res = await verifyCase3();
  console.log('[PASS] case-3-complex-board:', JSON.stringify(res));
}
