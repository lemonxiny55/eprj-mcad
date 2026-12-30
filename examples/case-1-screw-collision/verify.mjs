import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseProject } from '../../packages/parser/dist/src/index.js';
import { formatReportText, runMechanicalChecks } from '../../packages/rules/dist/src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export async function verifyCase1() {
  // 1. Broken board must detect both M3 screw head collisions (C1 0603 + U1 SOT-23)
  const brokenBoard = await parseProject(__dirname);
  const brokenReport = runMechanicalChecks(brokenBoard);
  assert.equal(brokenReport.passed, false, 'Case 1 broken board must fail mechanical check');
  const screwErrs = brokenReport.violations.filter((v) => v.ruleId === 'SCREW_KEEPOUT');
  assert.equal(screwErrs.length, 2, `Expected 2 SCREW_KEEPOUT errors, got ${screwErrs.length}`);
  const hitDesignators = screwErrs.map((v) => v.designator).sort();
  assert.deepEqual(hitDesignators, ['C1', 'U1']);
  for (const err of screwErrs) {
    assert.ok(err.suggestedDeltaMm, `${err.designator} must include minimum escape vector`);
    assert.ok(Math.hypot(err.suggestedDeltaMm.x, err.suggestedDeltaMm.y) > 1.5);
  }

  // 2. Fixed board must pass with zero errors & zero warnings
  const fixedBoard = await parseProject(path.join(__dirname, 'fixed'));
  const fixedReport = runMechanicalChecks(fixedBoard);
  assert.equal(fixedReport.passed, true, `Case 1 fixed board must pass:\n${formatReportText(fixedReport)}`);
  assert.equal(fixedReport.summary.errorCount, 0);
  assert.equal(fixedReport.summary.warningCount, 0);

  return {
    caseId: 'case-1-screw-collision',
    brokenErrors: brokenReport.summary.errorCount,
    fixedErrors: fixedReport.summary.errorCount,
    detectedComponents: hitDesignators,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const res = await verifyCase1();
  console.log('[PASS] case-1-screw-collision:', JSON.stringify(res));
}
