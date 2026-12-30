import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseProject } from '../../packages/parser/dist/src/index.js';
import { formatReportText, runMechanicalChecks } from '../../packages/rules/dist/src/index.js';
import {
  computeAutoAlignTransform,
  parseStl,
  transformMesh,
} from '../../packages/enclosure/dist/src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export async function verifyCase4() {
  const board = await parseProject(__dirname);

  // 0. PCB itself must pass standard mechanical rules cleanly
  const baseReport = runMechanicalChecks(board);
  assert.equal(baseReport.passed, true, `Case 4 base PCB must pass normal rules:\n${formatReportText(baseReport)}`);

  // 1. Broken external STL with low internal reinforcing rib must hit CE1 & J2 via exact SAT
  const brokenStlBuf = await fs.readFile(path.join(__dirname, 'external-shell-collision.stl'));
  const brokenMeshRaw = parseStl(brokenStlBuf);
  const brokenAlign = computeAutoAlignTransform(brokenMeshRaw, board);
  assert.equal(brokenAlign.supportSource, 'inner-floor');
  const brokenMeshAligned = transformMesh(brokenMeshRaw, brokenAlign.transform);

  const brokenReport = runMechanicalChecks(board, {}, {
    mesh: brokenMeshAligned,
    clearanceMm: 0.2,
    shellName: 'external-shell-collision.stl',
  });

  assert.equal(brokenReport.passed, false, 'Case 4 collision STL must fail EXTERNAL_SHELL_COLLISION');
  const extViolations = brokenReport.violations.filter((v) => v.ruleId === 'EXTERNAL_SHELL_COLLISION');
  assert.equal(extViolations.length, 2, `Expected 2 colliding components (CE1, J2), got ${extViolations.length}`);
  const hitDesignators = extViolations.map((v) => v.designator).sort();
  assert.deepEqual(hitDesignators, ['CE1', 'J2']);

  for (const v of extViolations) {
    assert.ok((v.collidingTriangleIndices?.length ?? 0) > 0, `${v.designator} must report colliding triangle indices`);
    assert.ok((v.maxPenetrationMm ?? 0) > 0.5, `${v.designator} must report penetration depth`);
  }
  assert.ok((brokenReport.externalShell?.collidingTriangleCount ?? 0) > 10);

  // 2. Fixed external STL (rib raised to clear CE1 & J2) must pass with 0 collisions & 0 colliding triangles
  const fixedStlBuf = await fs.readFile(path.join(__dirname, 'external-shell-fixed.stl'));
  const fixedMeshRaw = parseStl(fixedStlBuf);
  const fixedAlign = computeAutoAlignTransform(fixedMeshRaw, board);
  const fixedMeshAligned = transformMesh(fixedMeshRaw, fixedAlign.transform);

  const fixedReport = runMechanicalChecks(board, {}, {
    mesh: fixedMeshAligned,
    clearanceMm: 0.2,
    shellName: 'external-shell-fixed.stl',
  });

  assert.equal(fixedReport.passed, true, `Case 4 fixed STL must pass cleanly:\n${formatReportText(fixedReport)}`);
  assert.equal(fixedReport.summary.errorCount, 0);
  assert.equal(fixedReport.externalShell?.collidingTriangleCount, 0);

  return {
    caseId: 'case-4-external-shell-collision',
    shellTriangles: brokenMeshRaw.triangleCount,
    brokenErrors: extViolations.length,
    detectedComponents: hitDesignators,
    collidingTriangles: brokenReport.externalShell?.collidingTriangleCount ?? 0,
    fixedErrors: fixedReport.summary.errorCount,
    fixedCollidingTriangles: fixedReport.externalShell?.collidingTriangleCount ?? 0,
    queryTimeMs: Number(
      ((brokenReport.externalShell?.bvhBuildMs ?? 0) + (brokenReport.externalShell?.queryMs ?? 0)).toFixed(2),
    ),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const res = await verifyCase4();
  console.log('[PASS] case-4-external-shell-collision:', JSON.stringify(res));
}
