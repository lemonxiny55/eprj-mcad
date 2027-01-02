import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { exportStlBinary, inspectStlBinaryBuffer, type Triangle3D } from '@eprj-mcad/enclosure';
import { startViewerServer } from '@eprj-mcad/viewer';
import { runCli } from '../src/cli.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../../..');

describe('eprj-mcad CLI, Viewer API, and MCP Server', () => {
  it('runs check on case-1 broken (exit 1) and fixed (exit 0), and generates valid STL+DXF for case-2', async () => {
    const case1Broken = path.join(REPO_ROOT, 'examples/case-1-screw-collision');
    const case1Fixed = path.join(REPO_ROOT, 'examples/case-1-screw-collision/fixed');
    const case2 = path.join(REPO_ROOT, 'examples/case-2-typec-sensor-shell');

    const codeBroken = await runCli(['check', case1Broken, '--json']);
    assert.equal(codeBroken, 1);

    const codeFixed = await runCli(['check', case1Fixed, '--json']);
    assert.equal(codeFixed, 0);

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'eprj-mcad-cli-'));
    try {
      const stlPath = path.join(tmpDir, 'sensor.stl');
      const dxfPath = path.join(tmpDir, 'sensor.dxf');
      const codeShell = await runCli(['shell', case2, '-o', stlPath, '--dxf', dxfPath, '--json']);
      assert.equal(codeShell, 0);

      const stlBuf = await fs.readFile(stlPath);
      const info = inspectStlBinaryBuffer(stlBuf);
      assert.equal(info.validLength, true);
      assert.ok(info.triangleCount > 200);

      const dxfText = await fs.readFile(dxfPath, 'utf8');
      assert.ok(dxfText.includes('AC1009'));
      assert.ok(dxfText.includes('CONNECTOR_CUTOUTS'));
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('runs check --shell on case-4 collision STL (exit 1), fixed STL (exit 0), and offset clearance (exit 0)', async () => {
    const case4 = path.join(REPO_ROOT, 'examples/case-4-external-shell-collision');
    const brokenStl = path.join(case4, 'external-shell-collision.stl');
    const fixedStl = path.join(case4, 'external-shell-fixed.stl');

    const codeBroken = await runCli(['check', case4, '--shell', brokenStl, '--clearance', '0.2', '--json']);
    assert.equal(codeBroken, 1);

    const codeFixed = await runCli(['check', case4, '--shell', fixedStl, '--clearance', '0.2', '--json']);
    assert.equal(codeFixed, 0);

    // Explicit manual alignment (--offset 0,0,-2) on fixed STL passes (exit 0), while misaligned rotation (--rot 0,0,90) fails (exit 1)
    const codeManualOk = await runCli([
      'check',
      case4,
      '--shell',
      fixedStl,
      '--offset',
      '0,0,-2',
      '--rot',
      '0,0,0',
      '--clearance',
      '0.2',
      '--json',
    ]);
    assert.equal(codeManualOk, 0);

    const codeMisaligned = await runCli([
      'check',
      case4,
      '--shell',
      fixedStl,
      '--rot',
      '0,0,90',
      '--clearance',
      '0.2',
      '--json',
    ]);
    assert.equal(codeMisaligned, 1);
  });

  it('serves live 3D viewer HTTP endpoints for both parametric and external STL inspection modes', async () => {
    const case2 = path.join(REPO_ROOT, 'examples/case-2-typec-sensor-shell');
    const case4 = path.join(REPO_ROOT, 'examples/case-4-external-shell-collision');
    const brokenStl = path.join(case4, 'external-shell-collision.stl');

    // Mode 1: Parametric mode
    const handle = await startViewerServer({ projectPath: case2, port: 0 });
    try {
      const htmlRes = await fetch(`${handle.url}/`);
      assert.equal(htmlRes.status, 200);
      const html = await htmlRes.text();
      assert.ok(html.includes('eprj-mcad'));
      assert.ok(html.includes('data-silk-mode="conflicts"'));
      assert.ok(html.includes('data-silk-mode="all"'));
      assert.ok(html.includes('data-silk-mode="off"'));
      assert.ok(html.includes('toggle-collision-markers'));
      assert.ok(html.includes('leader-svg'));

      const sceneRes = await fetch(`${handle.url}/api/scene?maxHeight=12`);
      assert.equal(sceneRes.status, 200);
      const scene = (await sceneRes.json()) as {
        initialMode: string;
        report: { passed: boolean };
        enclosure: { validation: { watertight: boolean }; positions: number[] };
      };
      assert.equal(scene.initialMode, 'parametric');
      assert.equal(scene.report.passed, true);
      assert.equal(scene.enclosure.validation.watertight, true);
      assert.ok(scene.enclosure.positions.length > 900);

      const stlRes = await fetch(`${handle.url}/api/enclosure.stl`);
      assert.equal(stlRes.status, 200);
      const stlBuf = Buffer.from(await stlRes.arrayBuffer());
      assert.equal(inspectStlBinaryBuffer(stlBuf).validLength, true);

      const dxfRes = await fetch(`${handle.url}/api/enclosure.dxf`);
      assert.equal(dxfRes.status, 200);
      assert.ok((await dxfRes.text()).includes('ENCLOSURE_OUTER'));
    } finally {
      await handle.close();
    }

    // Mode 2: External STL preloaded + POST upload + live offset adjustment
    const extHandle = await startViewerServer({
      projectPath: case4,
      port: 0,
      externalShellPath: brokenStl,
    });
    try {
      const initRes = await fetch(`${extHandle.url}/api/scene`);
      const initJson = (await initRes.json()) as { initialMode: string; externalShellLoaded: boolean };
      assert.equal(initJson.initialMode, 'external');
      assert.equal(initJson.externalShellLoaded, true);

      const extRes = await fetch(`${extHandle.url}/api/external-scene`);
      assert.equal(extRes.status, 200);
      const extJson = (await extRes.json()) as {
        loaded: boolean;
        report: { passed: boolean; summary: { errorCount: number }; violations: Array<{ designator?: string; maxPenetrationMm?: number; focusPoint: { x: number; y: number; z: number } }> };
        externalShell: {
          supportSource: string;
          transform: { offsetMm: { x: number; y: number; z: number } };
          collidingTriangleIndices: number[];
        };
      };
      assert.equal(extJson.loaded, true);
      assert.equal(extJson.externalShell.supportSource, 'inner-floor');
      assert.equal(extJson.externalShell.transform.offsetMm.z, -2);
      assert.equal(extJson.report.passed, false);
      assert.equal(extJson.report.summary.errorCount, 2);
      assert.ok(extJson.externalShell.collidingTriangleIndices.length > 10);
      assert.ok(extJson.report.violations.every((v) => v.focusPoint && (v.maxPenetrationMm ?? 0) > 0));

      // Upload fixed STL via POST /api/external-shell -> 0 collisions!
      const fixedBuf = await fs.readFile(path.join(case4, 'external-shell-fixed.stl'));
      const uploadRes = await fetch(`${extHandle.url}/api/external-shell?clearance=0.2`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-Filename': 'external-shell-fixed.stl',
        },
        body: fixedBuf,
      });
      assert.equal(uploadRes.status, 200);
      const uploadedJson = (await uploadRes.json()) as {
        report: { passed: boolean; summary: { errorCount: number } };
        externalShell: { collidingTriangleIndices: number[] };
      };
      assert.equal(uploadedJson.report.passed, true);
      assert.equal(uploadedJson.externalShell.collidingTriangleIndices.length, 0);
    } finally {
      await extHandle.close();
    }
  });

  it('responds to MCP stdio JSON-RPC initialize, tools/list, check_mechanical_interference, and check_external_shell_interference', async () => {
    const cliEntry = path.join(REPO_ROOT, 'packages/cli/dist/src/cli.js');
    const case1Broken = path.join(REPO_ROOT, 'examples/case-1-screw-collision');
    const case4 = path.join(REPO_ROOT, 'examples/case-4-external-shell-collision');
    const brokenStl = path.join(case4, 'external-shell-collision.stl');

    const child = spawn(process.execPath, [cliEntry, 'mcp'], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const responses: Array<Record<string, unknown>> = [];
    const done = new Promise<void>((resolve, reject) => {
      let buf = '';
      child.stdout.on('data', (chunk: Buffer) => {
        buf += chunk.toString('utf8');
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        for (const l of lines) {
          if (!l.trim()) continue;
          responses.push(JSON.parse(l));
          if (responses.length === 4) {
            child.stdin.end();
            resolve();
          }
        }
      });
      child.on('error', reject);
      setTimeout(() => reject(new Error('MCP test timed out')), 8000);
    });

    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })}\n`);
    child.stdin.write(
      `${JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'check_mechanical_interference', arguments: { projectPath: case1Broken } },
      })}\n`,
    );
    child.stdin.write(
      `${JSON.stringify({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: {
          name: 'check_external_shell_interference',
          arguments: { projectPath: case4, shellStlPath: brokenStl, clearanceMm: 0.2 },
        },
      })}\n`,
    );

    await done;
    assert.equal(responses.length, 4);
    const listResult = responses[1].result as { tools: Array<{ name: string }> };
    assert.deepEqual(
      listResult.tools.map((t) => t.name),
      ['check_mechanical_interference', 'generate_enclosure_stl', 'check_external_shell_interference'],
    );
    const call1 = responses[2].result as { content: Array<{ text: string }> };
    const report1 = JSON.parse(call1.content[1].text) as { passed: boolean; summary: { errorCount: number } };
    assert.equal(report1.passed, false);
    assert.equal(report1.summary.errorCount, 2);

    const call2 = responses[3].result as { content: Array<{ text: string }> };
    const report2 = JSON.parse(call2.content[1].text) as {
      passed: boolean;
      summary: { errorCount: number };
      externalShell: { collidingTriangleCount: number };
    };
    assert.equal(report2.passed, false);
    assert.equal(report2.summary.errorCount, 2);
    assert.ok(report2.externalShell.collidingTriangleCount > 10);
  });

  it('supports multi-STL append upload, joint assembly auto-align, individual hide/tweak/delete, and multi --shell CLI', async () => {
    const case4 = path.join(REPO_ROOT, 'examples/case-4-external-shell-collision');

    const makeBoxTris = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): Triangle3D[] => {
      const tris: Triangle3D[] = [];
      const q = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }, c: { x: number; y: number; z: number }, d: { x: number; y: number; z: number }) => {
        tris.push({ a, b, c }, { a, b: c, c: d });
      };
      q({ x: x0, y: y0, z: z1 }, { x: x1, y: y0, z: z1 }, { x: x1, y: y1, z: z1 }, { x: x0, y: y1, z: z1 });
      q({ x: x0, y: y1, z: z0 }, { x: x1, y: y1, z: z0 }, { x: x1, y: y0, z: z0 }, { x: x0, y: y0, z: z0 });
      q({ x: x0, y: y0, z: z0 }, { x: x1, y: y0, z: z0 }, { x: x1, y: y0, z: z1 }, { x: x0, y: y0, z: z1 });
      q({ x: x1, y: y1, z: z0 }, { x: x0, y: y1, z: z0 }, { x: x0, y: y1, z: z1 }, { x: x1, y: y1, z: z1 });
      q({ x: x0, y: y1, z: z0 }, { x: x0, y: y0, z: z0 }, { x: x0, y: y0, z: z1 }, { x: x0, y: y1, z: z1 });
      q({ x: x1, y: y0, z: z0 }, { x: x1, y: y1, z: z0 }, { x: x1, y: y1, z: z1 }, { x: x1, y: y0, z: z1 });
      return tris;
    };

    // Split assembly in shared CAD coordinates:
    // bottom_case.stl: floor z=[0,2] + side skirts around 56x38 PCB (0 collisions when seated at z=-2)
    const bottomTris: Triangle3D[] = [
      ...makeBoxTris(-2.6, 58.6, -2.6, 40.6, 0, 2.0),
      ...makeBoxTris(-2.6, -0.6, -0.6, 40.6, 2.0, 9.0),
      ...makeBoxTris(56.6, 58.6, -0.6, 40.6, 2.0, 9.0),
      ...makeBoxTris(-0.6, 56.6, 38.6, 40.6, 2.0, 9.0),
    ];
    // top_case.stl: ceiling z=[16.5,18.5] + low internal rib z=[11.2,16.5] crashing into CE1 & J2!
    const topTris: Triangle3D[] = [
      ...makeBoxTris(-2.6, 58.6, -2.6, 40.6, 16.5, 18.5),
      ...makeBoxTris(18.0, 49.0, 19.0, 24.5, 11.2, 16.5),
    ];

    const bottomBuf = exportStlBinary({ triangles: bottomTris }, 'bottom_case');
    const topBuf = exportStlBinary({ triangles: topTris }, 'top_case');

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'eprj-mcad-multi-stl-'));
    try {
      const bottomPath = path.join(tmpDir, 'bottom_case.stl');
      const topPath = path.join(tmpDir, 'top_case.stl');
      await fs.writeFile(bottomPath, bottomBuf);
      await fs.writeFile(topPath, topBuf);

      // 1. CLI multi --shell (repeated flag & comma-separated)
      const codeRepeated = await runCli(['check', case4, '--shell', bottomPath, '--shell', topPath, '--json']);
      assert.equal(codeRepeated, 1);

      const codeComma = await runCli(['check', case4, '--shell', `${bottomPath},${topPath}`, '--json']);
      assert.equal(codeComma, 1);

      const codeBottomOnly = await runCli(['check', case4, '--shell', bottomPath, '--json']);
      assert.equal(codeBottomOnly, 0);

      // 2. Viewer server multi-STL REST API: append -> joint collision -> hide -> individual lift -> delete -> clear
      const handle = await startViewerServer({ projectPath: case4, port: 0 });
      try {
        // Append bottom_case.stl -> 0 collisions, aligned via inner-floor (-2mm)
        const r1 = await fetch(`${handle.url}/api/external-shells?clearance=0.2`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream', 'X-Filename': 'bottom_case.stl' },
          body: bottomBuf,
        });
        assert.equal(r1.status, 200);
        const j1 = (await r1.json()) as {
          addedIds: string[];
          report: { passed: boolean };
          groupTransform: { offsetMm: { z: number } };
          externalShells: Array<{ id: string; name: string; collidingTriangleIndices: number[] }>;
        };
        assert.equal(j1.externalShells.length, 1);
        assert.equal(j1.report.passed, true);
        assert.equal(j1.groupTransform.offsetMm.z, -2);

        // Append top_case.stl -> preserves original CAD relative Z spacing! Only top_case collides with CE1 & J2
        const r2 = await fetch(`${handle.url}/api/external-shells?clearance=0.2`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            files: [{ filename: 'top_case.stl', base64: topBuf.toString('base64') }],
          }),
        });
        assert.equal(r2.status, 200);
        const j2 = (await r2.json()) as {
          addedIds: string[];
          report: { passed: boolean; violations: Array<{ designator?: string; shellName?: string }> };
          groupTransform: { offsetMm: { z: number } };
          externalShells: Array<{ id: string; name: string; visible: boolean; collidingTriangleIndices: number[] }>;
        };
        assert.equal(j2.externalShells.length, 2);
        assert.equal(j2.groupTransform.offsetMm.z, -2, 'Joint Auto-Align must keep shared Z=-2 without collapsing top onto bottom');
        assert.equal(j2.report.passed, false);
        assert.equal(j2.report.violations.length, 2);
        assert.ok(j2.report.violations.every((v) => v.shellName === 'top_case.stl'));
        assert.equal(j2.externalShells[0].collidingTriangleIndices.length, 0);
        assert.ok(j2.externalShells[1].collidingTriangleIndices.length > 0);

        const topId = j2.addedIds[0];

        // Hide top_case.stl -> collisions drop to 0 immediately
        const rHide = await fetch(`${handle.url}/api/external-shells/${encodeURIComponent(topId)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ visible: false }),
        });
        const jHide = (await rHide.json()) as { report: { passed: boolean; violations: unknown[] } };
        assert.equal(jHide.report.passed, true);
        assert.equal(jHide.report.violations.length, 0);

        // Show top_case.stl & lift ONLY top_case.stl by +4mm (bottom stays seated!) -> 0 collisions!
        const rLift = await fetch(`${handle.url}/api/external-shells/${encodeURIComponent(topId)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ visible: true, offsetMm: { x: 0, y: 0, z: 4 } }),
        });
        const jLift = (await rLift.json()) as { report: { passed: boolean } };
        assert.equal(jLift.report.passed, true);

        // Delete ONLY top_case.stl -> 1 shell (bottom_case.stl) remains, 0 collisions
        const rDel = await fetch(`${handle.url}/api/external-shells/${encodeURIComponent(topId)}`, {
          method: 'DELETE',
        });
        const jDel = (await rDel.json()) as {
          report: { passed: boolean };
          externalShells: Array<{ name: string }>;
        };
        assert.equal(jDel.externalShells.length, 1);
        assert.equal(jDel.externalShells[0].name, 'bottom_case.stl');
        assert.equal(jDel.report.passed, true);

        // Clear ALL shells
        const rClear = await fetch(`${handle.url}/api/external-shells`, { method: 'DELETE' });
        const jClear = (await rClear.json()) as { loaded: boolean; externalShells: unknown[] };
        assert.equal(jClear.loaded, false);
        assert.equal(jClear.externalShells.length, 0);
      } finally {
        await handle.close();
      }
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('auto-triggers Split-Shell Auto-Mate when 2 overlapping independent STLs are imported, avoiding false PCB collision', async () => {
    const case4 = path.join(REPO_ROOT, 'examples/case-4-external-shell-collision');

    const makeBoxTris = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): Triangle3D[] => {
      const tris: Triangle3D[] = [];
      const q = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }, c: { x: number; y: number; z: number }, d: { x: number; y: number; z: number }) => {
        tris.push({ a, b, c }, { a, b: c, c: d });
      };
      q({ x: x0, y: y0, z: z1 }, { x: x1, y: y0, z: z1 }, { x: x1, y: y1, z: z1 }, { x: x0, y: y1, z: z1 });
      q({ x: x0, y: y1, z: z0 }, { x: x1, y: y1, z: z0 }, { x: x1, y: y0, z: z0 }, { x: x0, y: y0, z: z0 });
      q({ x: x0, y: y0, z: z0 }, { x: x1, y: y0, z: z0 }, { x: x1, y: y0, z: z1 }, { x: x0, y: y0, z: z1 });
      q({ x: x1, y: y1, z: z0 }, { x: x0, y: y1, z: z0 }, { x: x0, y: y1, z: z1 }, { x: x1, y: y1, z: z1 });
      q({ x: x0, y: y1, z: z0 }, { x: x0, y: y0, z: z0 }, { x: x0, y: y0, z: z1 }, { x: x0, y: y1, z: z1 });
      q({ x: x1, y: y0, z: z0 }, { x: x1, y: y1, z: z0 }, { x: x1, y: y1, z: z1 }, { x: x1, y: y0, z: z1 });
      return tris;
    };

    // Independent print-bed exports (BOTH start at Z=0 => 100% Z overlap!):
    // bottom_case.stl: floor [0..2], walls [2..10] (outer rim at Z=10 -> PCB world Z=8.0) with USB-C front gap
    const bottomBuf = exportStlBinary({
      triangles: [
        ...makeBoxTris(-2.6, 58.6, -2.6, 40.6, 0, 2.0),
        ...makeBoxTris(-2.6, -0.6, -0.6, 40.6, 2.0, 10.0),
        ...makeBoxTris(56.6, 58.6, -0.6, 40.6, 2.0, 10.0),
        ...makeBoxTris(-0.6, 56.6, 38.6, 40.6, 2.0, 10.0),
        ...makeBoxTris(-2.6, 22.5, -2.6, -0.6, 2.0, 10.0),
        ...makeBoxTris(33.5, 58.6, -2.6, -0.6, 2.0, 10.0),
        ...makeBoxTris(22.5, 33.5, -2.6, -0.6, 8.2, 10.0),
      ],
    });

    // top_case_ok.stl: exported independently at Z=[0..8] (bottom rim Z=0, ceiling [6..8])
    // Mated onto bottomRimWorldZ=8 => inner ceiling lands at 8+6=14mm (clears CE1 12.1mm & J2 10.1mm -> PASS!)
    const topOkBuf = exportStlBinary({
      triangles: [
        ...makeBoxTris(-2.6, 58.6, -2.6, 40.6, 6.0, 8.0),
        ...makeBoxTris(-2.6, -0.6, -2.6, 40.6, 0.0, 6.0),
        ...makeBoxTris(56.6, 58.6, -2.6, 40.6, 0.0, 6.0),
        ...makeBoxTris(-0.6, 56.6, -2.6, -0.6, 0.0, 6.0),
        ...makeBoxTris(-0.6, 56.6, 38.6, 40.6, 0.0, 6.0),
      ],
    });

    // top_case_rib.stl: same Z=[0..8] lid + internal rib dipping to Z=2.0 (lands at 8+2=10mm -> hits CE1 12.1mm & J2 10.1mm!)
    const topRibBuf = exportStlBinary({
      triangles: [
        ...makeBoxTris(-2.6, 58.6, -2.6, 40.6, 6.0, 8.0),
        ...makeBoxTris(-2.6, -0.6, -2.6, 40.6, 0.0, 6.0),
        ...makeBoxTris(56.6, 58.6, -2.6, 40.6, 0.0, 6.0),
        ...makeBoxTris(-0.6, 56.6, -2.6, -0.6, 0.0, 6.0),
        ...makeBoxTris(-0.6, 56.6, 38.6, 40.6, 0.0, 6.0),
        ...makeBoxTris(18.0, 49.0, 19.0, 24.5, 2.0, 6.0),
      ],
    });

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'eprj-mcad-automate-'));
    try {
      const botPath = path.join(tmpDir, 'bottom_case.stl');
      const topOkPath = path.join(tmpDir, 'top_case_ok.stl');
      const topRibPath = path.join(tmpDir, 'top_case_rib.stl');
      await fs.writeFile(botPath, bottomBuf);
      await fs.writeFile(topOkPath, topOkBuf);
      await fs.writeFile(topRibPath, topRibBuf);

      // Clean overlapping split pair: Auto-Mate triggers automatically -> 0 collisions (exit 0)!
      const codeAutoOk = await runCli(['check', case4, '--shell', botPath, '--shell', topOkPath, '--json']);
      assert.equal(codeAutoOk, 0);

      // Forcing --keep-relative leaves top_case_ok overlapping PCB -> fails (exit 1)!
      const codeKeepRelFail = await runCli([
        'check',
        case4,
        '--shell',
        botPath,
        '--shell',
        topOkPath,
        '--keep-relative',
        '--json',
      ]);
      assert.equal(codeKeepRelFail, 1);

      // Colliding rib overlapping split pair: Auto-Mate catches CE1 & J2 rib hit (exit 1), NOT false PCB collision!
      const handle = await startViewerServer({
        projectPath: case4,
        port: 0,
        externalShellPaths: [botPath, topRibPath],
      });
      try {
        const res = await fetch(`${handle.url}/api/external-scene`);
        const json = (await res.json()) as {
          alignMode: string;
          autoMate: { bottomRimRawZMm: number; topRimRawZMm: number; topRimWorldZMm: number; zOverlapRatio: number };
          report: { passed: boolean; violations: Array<{ designator?: string; shellName?: string }> };
        };
        assert.equal(json.alignMode, 'auto-mate');
        assert.ok(json.autoMate.zOverlapRatio > 0.9);
        assert.equal(json.autoMate.bottomRimRawZMm, 10);
        assert.equal(json.autoMate.topRimRawZMm, 0);
        assert.equal(json.autoMate.topRimWorldZMm, 8);
        assert.equal(json.report.passed, false);
        assert.deepEqual(json.report.violations.map((v) => v.designator).sort(), ['CE1', 'J2']);
        assert.ok(json.report.violations.every((v) => v.shellName === 'top_case_rib.stl'));

        // Raising seamGap by +3mm via API lifts top lid cleanly -> 0 collisions!
        const rGap = await fetch(`${handle.url}/api/external-scene?seamGap=3`);
        const jGap = (await rGap.json()) as { report: { passed: boolean } };
        assert.equal(jGap.report.passed, true);
      } finally {
        await handle.close();
      }
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('serves compact binary E3DM 3D component models via GET /api/models/:assetKey offline without bloating /api/scene', async () => {
    const case2 = path.join(REPO_ROOT, 'examples/case-2-typec-sensor-shell');
    const handle = await startViewerServer({
      projectPath: case2,
      port: 0,
      parseOptions: { offline: true },
    });
    try {
      const sceneRes = await fetch(`${handle.url}/api/scene`);
      assert.equal(sceneRes.status, 200);
      const sceneJson = (await sceneRes.json()) as {
        board: {
          components: Array<{ designator: string; modelAssetKey?: string; modelSource?: string }>;
          modelAssets?: unknown;
          modelAssetMeta?: Record<string, { triangleCount: number; materialCount: number }>;
          metadata?: { modelLoadingStats?: { localObj: number; uniqueAssets: number } };
        };
      };
      // Heavy vertex arrays must be stripped from JSON scene payload
      assert.equal(sceneJson.board.modelAssets, undefined);
      assert.equal(sceneJson.board.metadata?.modelLoadingStats?.localObj, 9);
      assert.ok((sceneJson.board.metadata?.modelLoadingStats?.uniqueAssets ?? 0) >= 8);

      const usb = sceneJson.board.components.find((c) => c.designator === 'J1');
      assert.ok(usb?.modelAssetKey);
      assert.equal(usb.modelSource, 'local-obj');

      const binRes = await fetch(`${handle.url}/api/models/${encodeURIComponent(usb.modelAssetKey)}`);
      assert.equal(binRes.status, 200);
      const buf = await binRes.arrayBuffer();
      assert.ok(buf.byteLength > 64);
      const view = new DataView(buf);
      const magic = String.fromCharCode(
        view.getUint8(0),
        view.getUint8(1),
        view.getUint8(2),
        view.getUint8(3),
      );
      assert.equal(magic, 'E3DM');
      const headerLen = view.getUint32(4, true);
      const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, headerLen)).trim()) as {
        triangleCount: number;
        materials: unknown[];
        groups: unknown[];
      };
      assert.ok(header.triangleCount > 20);
      assert.ok(header.materials.length >= 3);
      assert.ok(header.groups.length >= 3);
      const expectedBytes = 8 + headerLen + header.triangleCount * 9 * 4 * 2;
      assert.equal(buf.byteLength, expectedBytes);

      const missingRes = await fetch(`${handle.url}/api/models/nonexistent-asset`);
      assert.equal(missingRes.status, 404);
    } finally {
      await handle.close();
    }
  });
});
