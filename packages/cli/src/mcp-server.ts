import { promises as fs } from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { parseProject, type ParseOptions } from '@eprj-mcad/parser';
import { formatReportText, runMechanicalChecks, type ExternalShellInput, type RuleConfig } from '@eprj-mcad/rules';
import {
  combineParsedMeshes,
  computeAssemblyAutoAlignTransform,
  computeSplitShellAutoMate,
  computeZOverlapRatio,
  exportEnclosureDxf,
  exportStlAscii,
  exportStlBinary,
  generateEnclosure,
  parseStl,
  transformMesh,
  transformShellInAssembly,
  type EnclosureConfig,
  type SplitAutoMateResult,
  type Vec3,
} from '@eprj-mcad/enclosure';

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

const TOOLS = [
  {
    name: 'check_mechanical_interference',
    description:
      'Parse an EasyEDA Pro (.eprj3 / .epcb2) project and run deterministic ECAD-MCAD mechanical checks: M2/M2.5/M3/M4 screw head keepout collision with minimum escape vector, edge connector normal alignment & recess plug collision, and enclosure cavity height/outline envelope checks.',
    inputSchema: {
      type: 'object',
      properties: {
        projectPath: {
          type: 'string',
          description: 'Path to the .eprj3 project directory, .eprj3 manifest, .epcb2 file, or .board.json file.',
        },
        maxHeightMm: {
          type: 'number',
          description: 'Maximum allowed top-side component height inside the enclosure cavity (mm). Default: 12.',
        },
        enclosureWallThicknessMm: {
          type: 'number',
          description: 'Assumed enclosure wall thickness (mm) for edge connector recess check. Default: 2.0.',
        },
        enclosureClearanceMm: {
          type: 'number',
          description: 'Assumed assembly clearance between PCB outline and inner wall (mm). Default: 0.4.',
        },
        screwSafetyMarginMm: {
          type: 'number',
          description: 'Extra radial safety margin beyond screw head radius (mm). Default: 0.5.',
        },
        includeWasher: {
          type: 'boolean',
          description: 'Use standard flat washer outer diameter instead of screw head diameter. Default: false.',
        },
        strict: {
          type: 'boolean',
          description: 'Treat warnings as check failures. Default: false.',
        },
        offline: {
          type: 'boolean',
          description: 'Disable online LCSC 3D OBJ model fetching (use local models/, cache, and procedural fallback only). Default: false.',
        },
        modelsDir: {
          type: 'string',
          description: 'Optional local directory containing .obj component 3D models.',
        },
      },
      required: ['projectPath'],
    },
  },
  {
    name: 'generate_enclosure_stl',
    description:
      'Generate a watertight 2-manifold 3D-printable parametric bottom enclosure (.stl) and optional 2D cutout drawing (.dxf) from an EasyEDA Pro (.eprj3 / .epcb2) project, including mounting standoffs and edge-connector wall cutouts.',
    inputSchema: {
      type: 'object',
      properties: {
        projectPath: {
          type: 'string',
          description: 'Path to the .eprj3 project directory or .epcb2 file.',
        },
        outputStlPath: {
          type: 'string',
          description: 'Destination path for the generated .stl file.',
        },
        outputDxfPath: {
          type: 'string',
          description: 'Optional destination path for the 2D R12 .dxf cutout & contour drawing.',
        },
        wallThicknessMm: { type: 'number', description: 'Shell wall thickness (mm). Default: 2.0.' },
        bottomThicknessMm: { type: 'number', description: 'Bottom plate thickness (mm). Default: 2.0.' },
        clearanceMm: { type: 'number', description: 'PCB-to-wall assembly clearance (mm). Default: 0.4.' },
        standoffHeightMm: { type: 'number', description: 'Mounting standoff height beneath PCB (mm). Default: 3.0.' },
        wallHeightAbovePcbMm: { type: 'number', description: 'Inner wall height above PCB top surface (mm). Default: 10.0.' },
        ascii: { type: 'boolean', description: 'Export ASCII STL instead of Binary STL. Default: false.' },
      },
      required: ['projectPath', 'outputStlPath'],
    },
  },
  {
    name: 'check_external_shell_interference',
    description:
      'Import an external 3D enclosure STL (Binary or ASCII), auto-align (or apply explicit offset/rotation) to an EasyEDA Pro (.eprj3 / .epcb2) PCB, and execute exact BVH + 13-axis SAT 3D Triangle-vs-OBB collision detection returning penetrating components, max penetration depth, colliding triangle indices, and escape advice.',
    inputSchema: {
      type: 'object',
      properties: {
        projectPath: {
          type: 'string',
          description: 'Path to the .eprj3 project directory, .epcb2 file, or .board.json file.',
        },
        shellStlPath: {
          type: 'string',
          description: 'Path to a single external Binary or ASCII .stl enclosure file (optional if shellStlPaths is provided).',
        },
        shellStlPaths: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional list of multiple external .stl enclosure paths for joint multi-shell assembly inspection.',
        },
        offsetMm: {
          type: 'object',
          description: 'Optional explicit rigid-body translation offset { x, y, z } in mm. Omit for automatic alignment.',
          properties: {
            x: { type: 'number' },
            y: { type: 'number' },
            z: { type: 'number' },
          },
        },
        rotationDeg: {
          type: 'object',
          description: 'Optional XYZ Euler rotation { x, y, z } in degrees around mesh center. Default: {0,0,0}.',
          properties: {
            x: { type: 'number' },
            y: { type: 'number' },
            z: { type: 'number' },
          },
        },
        clearanceMm: {
          type: 'number',
          description: '3D assembly safety clearance around component OBBs (mm). Default: 0.2.',
        },
        autoAlign: {
          type: 'boolean',
          description: 'Force auto-alignment before adding optional offsetMm delta. Defaults to true when offsetMm is omitted.',
        },
        autoMate: {
          type: 'boolean',
          description: 'Force split-shell Auto-Mate (mating topRimZ to bottomRimZ). Automatically enabled for 2 shells with >50% Z overlap.',
        },
        keepRelative: {
          type: 'boolean',
          description: 'Keep original CAD relative coordinates between multiple STLs instead of Auto-Mate.',
        },
        seamGapMm: {
          type: 'number',
          description: 'Optional vertical seam gap (mm) between bottomRimZ and topRimZ in Auto-Mate mode. Default: 0.',
        },
        offline: {
          type: 'boolean',
          description: 'Disable online LCSC 3D OBJ model fetching. Default: false.',
        },
        modelsDir: {
          type: 'string',
          description: 'Optional local directory containing .obj component 3D models.',
        },
        obbOnly: {
          type: 'boolean',
          description: 'Use Stage-1 OBB collision only instead of Stage-2 real 3D mesh Tri-vs-Tri SAT. Default: false.',
        },
      },
      required: ['projectPath'],
    },
  },
];

function writeMessage(obj: unknown): void {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

function numOpt(args: Record<string, unknown>, key: string): number | undefined {
  const v = args[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function vec3Opt(raw: unknown): Vec3 | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  const x = typeof o.x === 'number' && Number.isFinite(o.x) ? o.x : 0;
  const y = typeof o.y === 'number' && Number.isFinite(o.y) ? o.y : 0;
  const z = typeof o.z === 'number' && Number.isFinite(o.z) ? o.z : 0;
  return { x, y, z };
}

function parseOptsFromArgs(args: Record<string, unknown>): ParseOptions {
  const opts: ParseOptions = {};
  if (args.offline === true) opts.offline = true;
  if (typeof args.modelsDir === 'string' && args.modelsDir.trim()) opts.modelsDir = args.modelsDir.trim();
  if (typeof args.cacheDir === 'string' && args.cacheDir.trim()) opts.cacheDir = args.cacheDir.trim();
  return opts;
}

async function handleToolCall(name: string, args: Record<string, unknown>): Promise<unknown> {
  if (name === 'check_mechanical_interference') {
    const projectPath = String(args.projectPath ?? '');
    if (!projectPath) throw new Error('projectPath is required');
    const board = await parseProject(projectPath, parseOptsFromArgs(args));
    const cfg: Partial<RuleConfig> = {
      maxHeightMm: numOpt(args, 'maxHeightMm'),
      enclosureWallThicknessMm: numOpt(args, 'enclosureWallThicknessMm'),
      enclosureClearanceMm: numOpt(args, 'enclosureClearanceMm'),
      screwSafetyMarginMm: numOpt(args, 'screwSafetyMarginMm'),
      includeWasher: typeof args.includeWasher === 'boolean' ? args.includeWasher : undefined,
      strict: typeof args.strict === 'boolean' ? args.strict : undefined,
    };
    const cleanCfg = Object.fromEntries(Object.entries(cfg).filter(([, v]) => v !== undefined)) as Partial<RuleConfig>;
    const report = runMechanicalChecks(board, cleanCfg);
    return {
      content: [
        { type: 'text', text: formatReportText(report) },
        { type: 'text', text: JSON.stringify(report, null, 2) },
      ],
      isError: false,
    };
  }

  if (name === 'generate_enclosure_stl') {
    const projectPath = String(args.projectPath ?? '');
    const outputStlPath = String(args.outputStlPath ?? '');
    if (!projectPath || !outputStlPath) {
      throw new Error('projectPath and outputStlPath are required');
    }

    const board = await parseProject(projectPath);
    const rawCfg: Partial<EnclosureConfig> = {
      wallThicknessMm: numOpt(args, 'wallThicknessMm'),
      bottomThicknessMm: numOpt(args, 'bottomThicknessMm'),
      clearanceMm: numOpt(args, 'clearanceMm'),
      standoffHeightMm: numOpt(args, 'standoffHeightMm'),
      wallHeightAbovePcbMm: numOpt(args, 'wallHeightAbovePcbMm'),
    };
    const cleanCfg = Object.fromEntries(Object.entries(rawCfg).filter(([, v]) => v !== undefined)) as Partial<EnclosureConfig>;
    const enclosure = generateEnclosure(board, cleanCfg);

    const absStl = path.resolve(outputStlPath);
    await fs.mkdir(path.dirname(absStl), { recursive: true });
    const useAscii = Boolean(args.ascii);
    if (useAscii) {
      await fs.writeFile(absStl, exportStlAscii(enclosure.mesh, board.projectName), 'utf8');
    } else {
      await fs.writeFile(absStl, exportStlBinary(enclosure.mesh, `eprj-mcad ${board.projectName}`));
    }

    let absDxf: string | null = null;
    if (typeof args.outputDxfPath === 'string' && args.outputDxfPath.trim()) {
      absDxf = path.resolve(args.outputDxfPath);
      await fs.mkdir(path.dirname(absDxf), { recursive: true });
      await fs.writeFile(absDxf, exportEnclosureDxf(board, enclosure), 'utf8');
    }

    const summary = {
      outputStlPath: absStl,
      outputDxfPath: absDxf,
      format: useAscii ? 'ascii-stl' : 'binary-stl',
      pcbBottomZMm: enclosure.pcbBottomZMm,
      totalHeightMm: enclosure.totalHeightMm,
      standoffs: enclosure.standoffs,
      cutouts: enclosure.cutouts,
      validation: enclosure.validation,
    };

    return {
      content: [{ type: 'text', text: JSON.stringify(summary, null, 2) }],
      isError: !enclosure.validation.valid,
    };
  }

  if (name === 'check_external_shell_interference') {
    const projectPath = String(args.projectPath ?? '');
    const pathList: string[] = [];
    if (Array.isArray(args.shellStlPaths)) {
      for (const p of args.shellStlPaths) {
        if (typeof p === 'string' && p.trim()) pathList.push(p.trim());
      }
    }
    if (typeof args.shellStlPath === 'string' && args.shellStlPath.trim()) {
      for (const part of args.shellStlPath.split(',')) {
        if (part.trim()) pathList.push(part.trim());
      }
    }
    if (!projectPath || pathList.length === 0) {
      throw new Error('projectPath and shellStlPath (or shellStlPaths) are required');
    }

    const board = await parseProject(projectPath, parseOptsFromArgs(args));
    const useComponentMeshCollision = args.obbOnly !== true;
    const loaded = await Promise.all(
      pathList.map(async (p, idx) => {
        const absShell = path.resolve(p);
        const stlBuf = await fs.readFile(absShell);
        return { id: `shell-${idx + 1}`, name: path.basename(absShell), rawMesh: parseStl(stlBuf) };
      }),
    );

    const rawMeshes = loaded.map((l) => l.rawMesh);
    const rot = vec3Opt(args.rotationDeg) ?? { x: 0, y: 0, z: 0 };
    const explicitOffset = vec3Opt(args.offsetMm);
    const clearanceMm = numOpt(args, 'clearanceMm') ?? 0.2;
    const seamGapMm = numOpt(args, 'seamGapMm') ?? 0;
    const useAutoAlign = typeof args.autoAlign === 'boolean' ? args.autoAlign : !explicitOffset;
    const keepRelative = args.keepRelative === true;
    const forceAutoMate = args.autoMate === true;

    let appliedOffset: Vec3;
    let supportSource = 'manual';
    let autoMateRes: SplitAutoMateResult | null = null;
    let shellInputs: ExternalShellInput[];

    const shouldAutoMate =
      loaded.length === 2 &&
      !keepRelative &&
      (forceAutoMate ||
        (useAutoAlign && computeZOverlapRatio(rawMeshes[0].bounds, rawMeshes[1].bounds) > 0.5));

    if (shouldAutoMate) {
      autoMateRes = computeSplitShellAutoMate(loaded, board, { rotationDeg: rot, seamGapMm });
    }

    if (autoMateRes) {
      supportSource = `auto-mate(${autoMateRes.bottomSupportSource})`;
      appliedOffset = explicitOffset
        ? {
            x: Number((autoMateRes.groupTransform.offsetMm.x + explicitOffset.x).toFixed(3)),
            y: Number((autoMateRes.groupTransform.offsetMm.y + explicitOffset.y).toFixed(3)),
            z: Number((autoMateRes.groupTransform.offsetMm.z + explicitOffset.z).toFixed(3)),
          }
        : autoMateRes.groupTransform.offsetMm;
      const appliedGroup = {
        offsetMm: appliedOffset,
        rotationDeg: rot,
        pivotMm: autoMateRes.groupTransform.pivotMm,
      };
      shellInputs = loaded.map((item) => ({
        shellId: item.id,
        shellName: item.name,
        clearanceMm,
        useComponentMeshCollision,
        mesh: transformShellInAssembly(
          item.rawMesh,
          autoMateRes!.perShellLocalTransforms[item.id] ?? {
            offsetMm: { x: 0, y: 0, z: 0 },
            rotationDeg: { x: 0, y: 0, z: 0 },
            pivotMm: item.rawMesh.bounds.center,
          },
          appliedGroup,
        ),
      }));
    } else {
      const sharedPivot =
        rawMeshes.length === 1 ? rawMeshes[0].bounds.center : combineParsedMeshes(rawMeshes).bounds.center;

      if (useAutoAlign) {
        const aligned = computeAssemblyAutoAlignTransform(rawMeshes, board, rot);
        supportSource = aligned.supportSource;
        appliedOffset = explicitOffset
          ? {
              x: Number((aligned.transform.offsetMm.x + explicitOffset.x).toFixed(3)),
              y: Number((aligned.transform.offsetMm.y + explicitOffset.y).toFixed(3)),
              z: Number((aligned.transform.offsetMm.z + explicitOffset.z).toFixed(3)),
            }
          : aligned.transform.offsetMm;
      } else {
        appliedOffset = explicitOffset ?? { x: 0, y: 0, z: 0 };
      }

      shellInputs = loaded.map((item) => ({
        shellId: item.id,
        shellName: item.name,
        clearanceMm,
        useComponentMeshCollision,
        mesh: transformMesh(item.rawMesh, {
          offsetMm: appliedOffset,
          rotationDeg: rot,
          pivotMm: sharedPivot,
        }),
      }));
    }

    const report = runMechanicalChecks(
      board,
      {},
      shellInputs.length === 1 ? shellInputs[0] : shellInputs,
    );

    const payload = {
      ...report,
      appliedTransform: {
        offsetMm: appliedOffset,
        rotationDeg: rot,
        supportSource,
      },
      ...(autoMateRes
        ? {
            autoMate: {
              bottomShellName: autoMateRes.bottomShellName,
              topShellName: autoMateRes.topShellName,
              zOverlapRatio: autoMateRes.zOverlapRatio,
              bottomRimRawZMm: autoMateRes.bottomRimRawZMm,
              bottomRimWorldZMm: Number((autoMateRes.bottomRimRawZMm + appliedOffset.z).toFixed(3)),
              topRimRawZMm: autoMateRes.topRimRawZMm,
              topRimWorldZMm: Number((autoMateRes.bottomRimRawZMm + appliedOffset.z + seamGapMm).toFixed(3)),
              seamGapMm,
            },
          }
        : {}),
    };

    return {
      content: [
        { type: 'text', text: formatReportText(report) },
        { type: 'text', text: JSON.stringify(payload, null, 2) },
      ],
      isError: false,
    };
  }

  throw new Error(`Unknown MCP tool: ${name}`);
}

export async function runMcpServer(): Promise<void> {
  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    let req: JsonRpcRequest;
    try {
      req = JSON.parse(trimmed) as JsonRpcRequest;
    } catch {
      writeMessage({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error' },
      });
      continue;
    }

    if (req.id === undefined) continue;

    try {
      if (req.method === 'initialize') {
        writeMessage({
          jsonrpc: '2.0',
          id: req.id,
          result: {
            protocolVersion: '2024-11-05',
            capabilities: { tools: {} },
            serverInfo: { name: 'eprj-mcad-mcp', version: '0.3.0' },
          },
        });
      } else if (req.method === 'ping') {
        writeMessage({ jsonrpc: '2.0', id: req.id, result: {} });
      } else if (req.method === 'tools/list') {
        writeMessage({ jsonrpc: '2.0', id: req.id, result: { tools: TOOLS } });
      } else if (req.method === 'tools/call') {
        const params = req.params ?? {};
        const toolName = String(params.name ?? '');
        const toolArgs = (params.arguments && typeof params.arguments === 'object'
          ? params.arguments
          : {}) as Record<string, unknown>;
        const result = await handleToolCall(toolName, toolArgs);
        writeMessage({ jsonrpc: '2.0', id: req.id, result });
      } else {
        writeMessage({
          jsonrpc: '2.0',
          id: req.id,
          error: { code: -32601, message: `Method not found: ${req.method}` },
        });
      }
    } catch (err) {
      writeMessage({
        jsonrpc: '2.0',
        id: req.id,
        error: {
          code: -32000,
          message: err instanceof Error ? err.message : String(err),
        },
      });
    }
  }
}
