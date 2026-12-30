import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseProject } from '../../packages/parser/dist/src/index.js';
import { formatReportText, runMechanicalChecks } from '../../packages/rules/dist/src/index.js';
import {
  exportEnclosureDxf,
  exportStlBinary,
  generateEnclosure,
  inspectStlBinaryBuffer,
} from '../../packages/enclosure/dist/src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export async function verifyCase2(outDir = path.resolve(__dirname, '../../out')) {
  const board = await parseProject(__dirname);
  const report = runMechanicalChecks(board, { maxHeightMm: 12.0 });

  assert.equal(report.passed, true, `Case 2 must pass all checks:\n${formatReportText(report)}`);
  assert.equal(report.summary.errorCount, 0);
  assert.equal(board.mountingHoles.length, 4);
  assert.ok(board.mountingHoles.every((h) => h.spec === 'M2'));
  assert.equal(board.edgeConnectors.length, 2);

  const enclosure = generateEnclosure(board, {
    wallThicknessMm: 2.0,
    bottomThicknessMm: 2.0,
    clearanceMm: 0.4,
    standoffHeightMm: 3.0,
    wallHeightAbovePcbMm: 10.5,
  });

  assert.equal(enclosure.validation.valid, true, enclosure.validation.errors.join('; '));
  assert.equal(enclosure.validation.watertight, true);
  assert.equal(enclosure.validation.boundaryEdgeCount, 0);
  assert.equal(enclosure.validation.nonManifoldEdgeCount, 0);
  assert.equal(enclosure.standoffs.length, 4);
  assert.equal(enclosure.cutouts.length, 2);

  await fs.mkdir(outDir, { recursive: true });
  const stlPath = path.join(outDir, 'case-2-typec-sensor-shell.stl');
  const dxfPath = path.join(outDir, 'case-2-typec-sensor-shell.dxf');
  const stlBuf = exportStlBinary(enclosure.mesh, 'eprj-mcad case-2-typec-sensor-shell');
  const dxfText = exportEnclosureDxf(board, enclosure);

  await fs.writeFile(stlPath, stlBuf);
  await fs.writeFile(dxfPath, dxfText, 'utf8');

  const stlStat = await fs.stat(stlPath);
  assert.ok(stlStat.size > 1000, 'Exported STL must be non-empty');
  assert.equal(inspectStlBinaryBuffer(stlBuf).validLength, true);
  assert.ok(dxfText.includes('AC1009') && dxfText.includes('CONNECTOR_CUTOUTS') && dxfText.includes('EOF'));

  return {
    caseId: 'case-2-typec-sensor-shell',
    passed: report.passed,
    stlPath,
    stlBytes: stlStat.size,
    dxfPath,
    triangles: enclosure.validation.triangleCount,
    volumeMm3: enclosure.validation.signedVolumeMm3,
    standoffs: enclosure.standoffs.length,
    cutouts: enclosure.cutouts.map((c) => `${c.designator}(${c.widthMm}x${c.heightMm}mm)`),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const res = await verifyCase2();
  console.log('[PASS] case-2-typec-sensor-shell:', JSON.stringify(res));
}
