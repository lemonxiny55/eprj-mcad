import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyCase1 } from '../examples/case-1-screw-collision/verify.mjs';
import { verifyCase2 } from '../examples/case-2-typec-sensor-shell/verify.mjs';
import { verifyCase3 } from '../examples/case-3-complex-board/verify.mjs';
import { verifyCase4 } from '../examples/case-4-external-shell-collision/verify.mjs';
import { parseProject } from '../packages/parser/dist/src/index.js';
import {
  exportEnclosureDxf,
  exportStlBinary,
  generateEnclosure,
  inspectStlBinaryBuffer,
} from '../packages/enclosure/dist/src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'out');

async function main() {
  console.log('====================================================================');
  console.log(' eprj-mcad v0.3.0 双向 ECAD-MCAD 自动化端到端验收 (npm run verify)');
  console.log('====================================================================');

  await fs.mkdir(OUT_DIR, { recursive: true });

  // Case 1: Screw collision (broken vs fixed) + also export STL for fixed board
  const c1 = await verifyCase1();
  const c1FixedBoard = await parseProject(path.join(ROOT, 'examples/case-1-screw-collision/fixed'));
  const c1Enc = generateEnclosure(c1FixedBoard);
  assert.equal(c1Enc.validation.valid, true, c1Enc.validation.errors.join('; '));
  const c1StlPath = path.join(OUT_DIR, 'case-1-fixed-shell.stl');
  const c1DxfPath = path.join(OUT_DIR, 'case-1-fixed-shell.dxf');
  const c1StlBuf = exportStlBinary(c1Enc.mesh, 'eprj-mcad case-1-fixed');
  await fs.writeFile(c1StlPath, c1StlBuf);
  await fs.writeFile(c1DxfPath, exportEnclosureDxf(c1FixedBoard, c1Enc), 'utf8');
  assert.equal(inspectStlBinaryBuffer(c1StlBuf).validLength, true);
  console.log(
    `[PASS] Case 1 (螺帽碰撞对照): 原版检出 ${c1.brokenErrors} 个红灯 (${c1.detectedComponents.join(', ')}) -> 修复版 ${c1.fixedErrors} 错误 | 外壳 STL=${c1StlBuf.length}B (${c1Enc.validation.triangleCount} tris, 水密流形)`,
  );

  // Case 2: Type-C + OLED + Side Switch + M2 Sensor Shell
  const c2 = await verifyCase2(OUT_DIR);
  console.log(
    `[PASS] Case 2 (Type-C 传感器外壳): 预检全绿 | STL=${c2.stlBytes}B (${c2.triangles} tris, 体积 ${(c2.volumeMm3 / 1000).toFixed(2)} cm³) | M2螺丝柱=${c2.standoffs} | 开孔=${c2.cutouts.join(', ')}`,
  );

  // Case 3: Irregular 7-vertex chamfered concave L-board + tall parts + recessed Type-C
  const c3 = await verifyCase3(OUT_DIR);
  console.log(
    `[PASS] Case 3 (异形多孔混排板): ${c3.outlineVertices} 顶点凹多边形 | 12mm限高检出 ${c3.errorsAt12mm} 错误 [限高:${c3.heightViolations.join(', ')}; 接口内缩:${c3.recessViolations.join(', ')}] | STL=${c3.stlBytes}B (${c3.triangles} tris, 螺丝柱=${c3.standoffs}, 水密流形)`,
  );

  // Case 4: Bidirectional external STL 3D Triangle-vs-OBB SAT assembly collision check
  const c4 = await verifyCase4();
  console.log(
    `[PASS] Case 4 (外部 STL 3D 装配检测): 外部壳 ${c4.shellTriangles} 面 | 碰撞版精准检出 ${c4.brokenErrors} 器件 (${c4.detectedComponents.join(', ')}, 命中 ${c4.collidingTriangles} 三角面, BVH+SAT ${c4.queryTimeMs}ms) -> 修正版 ${c4.fixedErrors} 冲突 (${c4.fixedCollidingTriangles} 碰撞面)`,
  );

  console.log('--------------------------------------------------------------------');
  console.log(`全部 4 个双向 ECAD-MCAD 案例验收通过！正向外壳产物位于: ${OUT_DIR}`);
  console.log('====================================================================');
}

main().catch((err) => {
  console.error('[VERIFY FAILED]', err);
  process.exit(1);
});
