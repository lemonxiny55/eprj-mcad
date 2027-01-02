#!/usr/bin/env node
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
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
import { startViewerServer } from '@eprj-mcad/viewer';
import { runMcpServer } from './mcp-server.js';

interface ParsedArgs {
  command: string;
  positionals: string[];
  flags: Record<string, string | boolean>;
  multiFlags: Record<string, string[]>;
}

function parseArgv(argv: string[]): ParsedArgs {
  const command = argv[0] ?? 'help';
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};
  const multiFlags: Record<string, string[]> = {};

  const recordFlag = (key: string, value: string | boolean) => {
    flags[key] = value;
    if (typeof value === 'string') {
      if (!multiFlags[key]) multiFlags[key] = [];
      multiFlags[key].push(value);
    }
  };

  for (let i = 1; i < argv.length; i++) {
    const token = argv[i];
    if (token === '-o' || token === '--output') {
      recordFlag('output', argv[++i] ?? '');
    } else if (token.startsWith('--')) {
      const eq = token.indexOf('=');
      if (eq > 0) {
        recordFlag(token.slice(2, eq), token.slice(eq + 1));
      } else {
        const key = token.slice(2);
        const next = argv[i + 1];
        if (next && (!next.startsWith('-') || /^-\d/.test(next))) {
          recordFlag(key, next);
          i++;
        } else {
          recordFlag(key, true);
        }
      }
    } else {
      positionals.push(token);
    }
  }

  return { command, positionals, flags, multiFlags };
}

function parseShellPaths(multiFlags: Record<string, string[]>): string[] {
  const rawList = multiFlags.shell ?? [];
  const out: string[] = [];
  for (const item of rawList) {
    for (const part of item.split(',')) {
      const trimmed = part.trim();
      if (trimmed) out.push(trimmed);
    }
  }
  return out;
}

function flagNum(flags: Record<string, string | boolean>, key: string): number | undefined {
  const val = flags[key];
  if (typeof val !== 'string') return undefined;
  const n = Number(val);
  return Number.isFinite(n) ? n : undefined;
}

function parseVec3Flag(flags: Record<string, string | boolean>, key: string): Vec3 | undefined {
  const raw = flags[key];
  if (typeof raw !== 'string') return undefined;
  const parts = raw.split(',').map((s) => Number(s.trim()));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    throw new Error(`参数 --${key} 需要格式为 x,y,z 的三个数字（当前: '${raw}'）`);
  }
  return { x: parts[0], y: parts[1], z: parts[2] };
}

function printHelp(): void {
  console.log(`eprj-mcad v0.3.0 — 嘉立创 EDA (.eprj3) 双向 ECAD-MCAD 机电协同预检与参数化外壳工具

用法:
  eprj-mcad check <project> [选项]                                    运行确定性机电预检（支持多个 --shell 联合 3D 碰撞检测）
  eprj-mcad shell <project> -o <stl> [选项]                           正向生成水密 3D 打印外壳 (.stl) 与二维开孔图纸 (.dxf)
  eprj-mcad preview <project> [--shell a.stl --shell b.stl] [选项]    启动本地双向 Three.js 3D 干涉可视化工作台
  eprj-mcad mcp                                                       启动 MCP stdio Server

常用选项:
  --shell <path.stl>       导入外部 3D 外壳 STL（可重复传入或用逗号分隔多个分体壳体，如 --shell top.stl --shell bottom.stl）
  --auto-mate              强制开启分体上下壳自动合缝（加载 2 壳且原始 Z 重叠 > 50% 时默认自动触发）
  --keep-relative          强制保留多 STL 导出时的 CAD 原始相对坐标（禁用自动合缝）
  --seam-gap <mm>          分体自动合缝时上壳相对底壳分型面的额外合缝间隙 (默认 0)
  --offset <x,y,z>         外部 STL 整体空间偏移 (mm)，不传则自动对齐；与 --auto-align 同用则叠加微调
  --rot <rx,ry,rz>         外部 STL 绕整体中心欧拉旋转角度 (度，默认 0,0,0)
  --auto-align             强制启用外部 STL 整体联合自动对齐（再叠加 --offset）
  --max-height <mm>        顶面内腔限高 (默认 12.0)
  --wall-thickness <mm>    外壳壁厚 (默认 2.0)
  --bottom-thickness <mm>  外壳底板厚度 (默认 2.0)
  --clearance <mm>         装配间隙（正向默认 0.4mm；外部 STL 碰撞检测默认 0.2mm）
  --standoff-height <mm>   定位孔螺丝柱高度 (默认 3.0)
  --wall-height <mm>       PCB 顶面以上外壳侧墙高度 (默认 10.0)
  --screw-margin <mm>      螺帽外径安全余量 (默认 0.5)
  --washer                 按含平垫片外径计算螺帽禁布区
  --offline                离线模式：禁用 LCSC 在线 3D 模型拉取，仅使用本地 models/、本地缓存与程序化降级
  --models-dir <dir>       额外指定本地 .obj 器件 3D 模型目录
  --cache-dir <dir>        覆盖 3D 模型磁盘缓存目录（默认 ~/.eprj-mcad/models-cache）
  --obb-only               外部 STL 检测仅使用 OBB 粗筛（默认对已加载 3D 实模启用两阶段 Tri-Tri SAT）
  --dxf <path>             在 shell 命令中同步导出二维开孔 .dxf
  --ascii                  导出 ASCII STL（默认二进制 STL）
  --json                   以 JSON 格式输出结构化结果
  --strict                 存在 Warning 时也返回非零退出码
  --port <port>            preview 本地服务端口 (默认 4173)
  --no-open                preview 模式不自动拉起浏览器
`);
}

function openBrowser(url: string): void {
  try {
    if (process.platform === 'win32') {
      spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch {
    // Non-fatal in headless environments
  }
}

function buildParseOptions(flags: Record<string, string | boolean>): ParseOptions {
  const opts: ParseOptions = {};
  if (flags.offline === true) opts.offline = true;
  if (typeof flags['models-dir'] === 'string' && flags['models-dir'].trim()) {
    opts.modelsDir = flags['models-dir'].trim();
  }
  if (typeof flags['cache-dir'] === 'string' && flags['cache-dir'].trim()) {
    opts.cacheDir = flags['cache-dir'].trim();
  }
  return opts;
}

function buildRuleConfig(flags: Record<string, string | boolean>, hasExternalShell: boolean): Partial<RuleConfig> {
  const cfg: Partial<RuleConfig> = {};
  const maxHeight = flagNum(flags, 'max-height');
  const wall = flagNum(flags, 'wall-thickness');
  const clearance = flagNum(flags, 'clearance');
  const screwMargin = flagNum(flags, 'screw-margin');
  if (maxHeight !== undefined) cfg.maxHeightMm = maxHeight;
  if (wall !== undefined) cfg.enclosureWallThicknessMm = wall;
  if (clearance !== undefined && !hasExternalShell) {
    cfg.enclosureClearanceMm = clearance;
  }
  if (screwMargin !== undefined) cfg.screwSafetyMarginMm = screwMargin;
  if (flags.washer === true) cfg.includeWasher = true;
  if (flags.strict === true) cfg.strict = true;
  return cfg;
}

function buildEnclosureConfig(flags: Record<string, string | boolean>): Partial<EnclosureConfig> {
  const cfg: Partial<EnclosureConfig> = {};
  const wall = flagNum(flags, 'wall-thickness');
  const bottom = flagNum(flags, 'bottom-thickness');
  const clearance = flagNum(flags, 'clearance');
  const standoff = flagNum(flags, 'standoff-height');
  const wallHeight = flagNum(flags, 'wall-height');
  if (wall !== undefined) cfg.wallThicknessMm = wall;
  if (bottom !== undefined) cfg.bottomThicknessMm = bottom;
  if (clearance !== undefined) cfg.clearanceMm = clearance;
  if (standoff !== undefined) cfg.standoffHeightMm = standoff;
  if (wallHeight !== undefined) cfg.wallHeightAbovePcbMm = wallHeight;
  return cfg;
}

export async function runCli(argv: string[]): Promise<number> {
  const { command, positionals, flags, multiFlags } = parseArgv(argv);

  if (command === 'help' || command === '--help' || command === '-h') {
    printHelp();
    return 0;
  }

  if (command === 'mcp') {
    await runMcpServer();
    return 0;
  }

  const projectPath = positionals[0];
  if (!projectPath) {
    console.error(`错误: 命令 '${command}' 需要指定 <project> 路径。运行 'eprj-mcad --help' 查看用法。`);
    return 2;
  }

  const shellPaths = parseShellPaths(multiFlags);

  if (command === 'check') {
    const board = await parseProject(projectPath, buildParseOptions(flags));
    const ruleCfg = buildRuleConfig(flags, shellPaths.length > 0);
    const useComponentMeshCollision = flags['obb-only'] !== true;

    if (shellPaths.length > 0) {
      const loaded = await Promise.all(
        shellPaths.map(async (sp, idx) => {
          const absShell = path.resolve(sp);
          const stlBuf = await fs.readFile(absShell);
          return {
            id: `shell-${idx + 1}`,
            name: path.basename(absShell),
            rawMesh: parseStl(stlBuf),
          };
        }),
      );

      const rawMeshes = loaded.map((l) => l.rawMesh);
      const rot = parseVec3Flag(flags, 'rot') ?? { x: 0, y: 0, z: 0 };
      const explicitOffset = parseVec3Flag(flags, 'offset');
      const extClearance = flagNum(flags, 'clearance') ?? 0.2;
      const seamGapMm = flagNum(flags, 'seam-gap') ?? 0;
      const forceAutoAlign = flags['auto-align'] === true;
      const forceAutoMate = flags['auto-mate'] === true;
      const keepRelative = flags['keep-relative'] === true;

      let finalOffset: Vec3;
      let alignMode = 'manual';
      let autoMateResult: SplitAutoMateResult | null = null;
      let shellInputs: ExternalShellInput[];

      const shouldAutoMate =
        loaded.length === 2 &&
        !keepRelative &&
        (forceAutoMate ||
          ((!explicitOffset || forceAutoAlign) &&
            computeZOverlapRatio(rawMeshes[0].bounds, rawMeshes[1].bounds) > 0.5));

      if (shouldAutoMate) {
        autoMateResult = computeSplitShellAutoMate(loaded, board, {
          rotationDeg: rot,
          seamGapMm,
        });
      }

      if (autoMateResult) {
        alignMode = `auto-mate(${autoMateResult.bottomSupportSource})`;
        finalOffset = explicitOffset
          ? {
              x: Number((autoMateResult.groupTransform.offsetMm.x + explicitOffset.x).toFixed(3)),
              y: Number((autoMateResult.groupTransform.offsetMm.y + explicitOffset.y).toFixed(3)),
              z: Number((autoMateResult.groupTransform.offsetMm.z + explicitOffset.z).toFixed(3)),
            }
          : autoMateResult.groupTransform.offsetMm;

        const appliedGroup = {
          offsetMm: finalOffset,
          rotationDeg: rot,
          pivotMm: autoMateResult.groupTransform.pivotMm,
        };
        shellInputs = loaded.map((item) => ({
          shellId: item.id,
          shellName: item.name,
          clearanceMm: extClearance,
          useComponentMeshCollision,
          mesh: transformShellInAssembly(
            item.rawMesh,
            autoMateResult!.perShellLocalTransforms[item.id] ?? {
              offsetMm: { x: 0, y: 0, z: 0 },
              rotationDeg: { x: 0, y: 0, z: 0 },
              pivotMm: item.rawMesh.bounds.center,
            },
            appliedGroup,
          ),
        }));
      } else {
        const sharedPivot =
          rawMeshes.length === 1
            ? rawMeshes[0].bounds.center
            : combineParsedMeshes(rawMeshes).bounds.center;

        if (!explicitOffset || forceAutoAlign) {
          const aligned = computeAssemblyAutoAlignTransform(rawMeshes, board, rot);
          alignMode = `auto-align(${aligned.supportSource})`;
          finalOffset = explicitOffset
            ? {
                x: Number((aligned.transform.offsetMm.x + explicitOffset.x).toFixed(3)),
                y: Number((aligned.transform.offsetMm.y + explicitOffset.y).toFixed(3)),
                z: Number((aligned.transform.offsetMm.z + explicitOffset.z).toFixed(3)),
              }
            : aligned.transform.offsetMm;
        } else {
          finalOffset = explicitOffset;
        }

        shellInputs = loaded.map((item) => ({
          shellId: item.id,
          shellName: item.name,
          clearanceMm: extClearance,
          useComponentMeshCollision,
          mesh: transformMesh(item.rawMesh, {
            offsetMm: finalOffset,
            rotationDeg: rot,
            pivotMm: sharedPivot,
          }),
        }));
      }

      const report = runMechanicalChecks(
        board,
        ruleCfg,
        shellInputs.length === 1 ? shellInputs[0] : shellInputs,
      );

      if (flags.json === true) {
        console.log(
          JSON.stringify(
            {
              ...report,
              appliedTransform: {
                offsetMm: finalOffset,
                rotationDeg: rot,
                alignMode,
              },
              ...(autoMateResult
                ? {
                    autoMate: {
                      bottomShellName: autoMateResult.bottomShellName,
                      topShellName: autoMateResult.topShellName,
                      zOverlapRatio: autoMateResult.zOverlapRatio,
                      bottomSupportZMm: autoMateResult.bottomSupportZMm,
                      bottomSupportSource: autoMateResult.bottomSupportSource,
                      bottomRimRawZMm: autoMateResult.bottomRimRawZMm,
                      bottomRimWorldZMm: Number(
                        (autoMateResult.bottomRimRawZMm + finalOffset.z).toFixed(3),
                      ),
                      topRimRawZMm: autoMateResult.topRimRawZMm,
                      topRimWorldZMm: Number(
                        (autoMateResult.bottomRimRawZMm + finalOffset.z + seamGapMm).toFixed(3),
                      ),
                      seamGapMm,
                    },
                  }
                : {}),
            },
            null,
            2,
          ),
        );
      } else {
        console.log(formatReportText(report));
        if (autoMateResult) {
          const bRimW = Number((autoMateResult.bottomRimRawZMm + finalOffset.z).toFixed(3));
          const tRimW = Number((bRimW + seamGapMm).toFixed(3));
          console.log(
            `分体合缝 : 底[${autoMateResult.bottomShellName}] (支撑面 ${autoMateResult.bottomSupportZMm}mm ${autoMateResult.bottomSupportSource}, bottomRimZ=${autoMateResult.bottomRimRawZMm}→${bRimW}mm) ↔ 上[${autoMateResult.topShellName}] (topRimZ=${autoMateResult.topRimRawZMm}→${tRimW}mm, 间隙 ${seamGapMm}mm) | 原始Z重叠 ${Math.round(autoMateResult.zOverlapRatio * 100)}%`,
          );
        }
        console.log(
          `对齐姿态 : ${alignMode} | offset=(${finalOffset.x}, ${finalOffset.y}, ${finalOffset.z})mm | rot=(${rot.x}°, ${rot.y}°, ${rot.z}°)`,
        );
      }
      return report.passed ? 0 : 1;
    }

    const report = runMechanicalChecks(board, ruleCfg);
    if (flags.json === true) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(formatReportText(report));
    }
    return report.passed ? 0 : 1;
  }

  if (command === 'shell') {
    const outStl = typeof flags.output === 'string' && flags.output ? flags.output : 'enclosure.stl';
    const board = await parseProject(projectPath, buildParseOptions(flags));
    const enclosure = generateEnclosure(board, buildEnclosureConfig(flags));
    if (!enclosure.validation.valid) {
      console.error(`外壳网格自检失败: ${enclosure.validation.errors.join('; ')}`);
      return 1;
    }

    const absStl = path.resolve(outStl);
    await fs.mkdir(path.dirname(absStl), { recursive: true });
    const useAscii = flags.ascii === true;
    if (useAscii) {
      await fs.writeFile(absStl, exportStlAscii(enclosure.mesh, board.projectName), 'utf8');
    } else {
      await fs.writeFile(absStl, exportStlBinary(enclosure.mesh, `eprj-mcad ${board.projectName}`));
    }

    let absDxf: string | null = null;
    if (typeof flags.dxf === 'string' && flags.dxf.trim()) {
      absDxf = path.resolve(flags.dxf);
      await fs.mkdir(path.dirname(absDxf), { recursive: true });
      await fs.writeFile(absDxf, exportEnclosureDxf(board, enclosure), 'utf8');
    }

    const resultSummary = {
      projectName: board.projectName,
      boardName: board.boardName,
      outputStl: absStl,
      outputDxf: absDxf,
      format: useAscii ? 'ascii-stl' : 'binary-stl',
      totalHeightMm: enclosure.totalHeightMm,
      standoffCount: enclosure.standoffs.length,
      cutoutCount: enclosure.cutouts.length,
      validation: enclosure.validation,
    };

    if (flags.json === true) {
      console.log(JSON.stringify(resultSummary, null, 2));
    } else {
      console.log(`[OK] 参数化外壳已生成: ${absStl}`);
      if (absDxf) console.log(`[OK] 二维开孔图纸已生成: ${absDxf}`);
      console.log(
        `     外形包络: ${enclosure.validation.bounds.sizeX} × ${enclosure.validation.bounds.sizeY} × ${enclosure.validation.bounds.sizeZ} mm | 三角面: ${enclosure.validation.triangleCount} | 水密流形: ${enclosure.validation.watertight ? 'PASS' : 'FAIL'}`,
      );
      console.log(
        `     螺丝柱: ${enclosure.standoffs.length} 个 | 板边接口开孔: ${enclosure.cutouts.length} 处 (${enclosure.cutouts.map((c) => c.designator).join(', ') || '无'})`,
      );
    }
    return 0;
  }

  if (command === 'preview') {
    const port = flagNum(flags, 'port') ?? 4173;
    const extOffset = parseVec3Flag(flags, 'offset');
    const extRot = parseVec3Flag(flags, 'rot');
    const extClearance = shellPaths.length > 0 ? (flagNum(flags, 'clearance') ?? 0.2) : undefined;
    const extSeamGap = flagNum(flags, 'seam-gap');
    const extAlignMode =
      flags['keep-relative'] === true
        ? 'keep-relative'
        : flags['auto-mate'] === true
          ? 'auto-mate'
          : 'auto';

    const handle = await startViewerServer({
      projectPath,
      port,
      parseOptions: buildParseOptions(flags),
      ruleConfig: buildRuleConfig(flags, shellPaths.length > 0),
      enclosureConfig: buildEnclosureConfig(flags),
      useComponentMeshCollision: flags['obb-only'] !== true,
      externalShellPaths: shellPaths.length > 0 ? shellPaths : undefined,
      externalAlignMode: extAlignMode,
      externalSeamGapMm: extSeamGap,
      externalOffsetMm: extOffset,
      externalRotationDeg: extRot,
      externalClearanceMm: extClearance,
    });
    const shellLabel =
      shellPaths.length > 0
        ? `外部 STL 模式 (${shellPaths.map((s) => path.basename(s)).join(', ')})`
        : '参数化外壳模式';
    console.log(`[eprj-mcad preview] 双向 3D 工作台已启动 (${shellLabel}): ${handle.url}`);
    console.log(`按 Ctrl+C 退出服务。`);
    if (flags['no-open'] !== true) {
      openBrowser(handle.url);
    }
    await new Promise<void>((resolve) => {
      process.on('SIGINT', () => {
        void handle.close().then(resolve);
      });
      process.on('SIGTERM', () => {
        void handle.close().then(resolve);
      });
    });
    return 0;
  }

  console.error(`未知命令: '${command}'。运行 'eprj-mcad --help' 查看支持的命令。`);
  return 2;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]).endsWith('cli.js');
if (isMain) {
  runCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      console.error(`[eprj-mcad error] ${err instanceof Error ? err.message : String(err)}`);
      process.exitCode = 1;
    });
}
