import http from 'node:http';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseProject, type BoardGeometry, type ComponentModelAsset, type ParseOptions } from '@eprj-mcad/parser';
import {
  runMechanicalChecks,
  type ExternalShellCollisionSummary,
  type ExternalShellInput,
  type RuleConfig,
} from '@eprj-mcad/rules';
import {
  combineParsedMeshes,
  computeAssemblyAutoAlignTransform,
  computeSplitShellAutoMate,
  computeZOverlapRatio,
  exportEnclosureDxf,
  exportStlBinary,
  generateEnclosure,
  parseStl,
  transformShellInAssembly,
  type EnclosureConfig,
  type MeshTransform,
  type ParsedStlMesh,
  type SplitAutoMateResult,
  type Vec3,
} from '@eprj-mcad/enclosure';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export interface ViewerServerOptions {
  projectPath: string;
  port?: number;
  host?: string;
  parseOptions?: ParseOptions;
  ruleConfig?: Partial<RuleConfig>;
  enclosureConfig?: Partial<EnclosureConfig>;
  useComponentMeshCollision?: boolean;
  /** Legacy single external .stl path (backward compatible). */
  externalShellPath?: string;
  /** Multiple external .stl paths to preload as a joint assembly. */
  externalShellPaths?: string[];
  /** Alignment mode for multi-STL assemblies. Default: 'auto' (triggers auto-mate when 2 shells have >50% Z overlap). */
  externalAlignMode?: 'auto' | 'auto-mate' | 'keep-relative';
  /** Vertical seam gap between bottomRimZ and topRimZ in auto-mate mode (mm). Default: 0. */
  externalSeamGapMm?: number;
  externalOffsetMm?: Vec3;
  externalRotationDeg?: Vec3;
  externalClearanceMm?: number;
}

export interface ViewerServerHandle {
  url: string;
  port: number;
  close: () => Promise<void>;
}

interface ExternalShellEntry {
  id: string;
  name: string;
  rawMesh: ParsedStlMesh;
  visible: boolean;
  localTransform: MeshTransform;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

const MAX_UPLOAD_BYTES = 80 * 1024 * 1024; // 80 MB

function zeroVec3(): Vec3 {
  return { x: 0, y: 0, z: 0 };
}

function parseQueryNum(params: URLSearchParams, key: string): number | undefined {
  const raw = params.get(key);
  if (raw === null || raw.trim() === '') return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

function parseBodyVec3(raw: unknown): Vec3 | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  const x = typeof o.x === 'number' && Number.isFinite(o.x) ? o.x : undefined;
  const y = typeof o.y === 'number' && Number.isFinite(o.y) ? o.y : undefined;
  const z = typeof o.z === 'number' && Number.isFinite(o.z) ? o.z : undefined;
  if (x === undefined && y === undefined && z === undefined) return undefined;
  return { x: x ?? 0, y: y ?? 0, z: z ?? 0 };
}

function buildFlatPositions(
  triangles: Array<{
    a: { x: number; y: number; z: number };
    b: { x: number; y: number; z: number };
    c: { x: number; y: number; z: number };
  }>,
): number[] {
  const out = new Array<number>(triangles.length * 9);
  let idx = 0;
  for (const t of triangles) {
    out[idx++] = t.a.x;
    out[idx++] = t.a.y;
    out[idx++] = t.a.z;
    out[idx++] = t.b.x;
    out[idx++] = t.b.y;
    out[idx++] = t.b.z;
    out[idx++] = t.c.x;
    out[idx++] = t.c.y;
    out[idx++] = t.c.z;
  }
  return out;
}

async function readRequestBody(req: http.IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_UPLOAD_BYTES) {
      throw new Error(`Upload exceeds ${MAX_UPLOAD_BYTES} bytes limit`);
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

function encodeModelAssetBinary(asset: ComponentModelAsset): Buffer {
  const headerObj = {
    key: asset.key,
    title: asset.title,
    source: asset.source,
    lcscPart: asset.lcscPart ?? null,
    triangleCount: asset.triangleCount,
    boundsMm: asset.boundsMm,
    materials: asset.materials,
    groups: asset.groups,
  };
  const headerBytes = Buffer.from(JSON.stringify(headerObj), 'utf8');
  const paddedHeaderLen = (headerBytes.length + 3) & ~3;
  const posF32 = new Float32Array(asset.positions);
  const normF32 = new Float32Array(asset.normals);

  const totalBytes = 8 + paddedHeaderLen + posF32.byteLength + normF32.byteLength;
  const out = Buffer.allocUnsafe(totalBytes);
  out.write('E3DM', 0, 4, 'ascii');
  out.writeUInt32LE(paddedHeaderLen, 4);
  headerBytes.copy(out, 8);
  if (paddedHeaderLen > headerBytes.length) {
    out.fill(0x20, 8 + headerBytes.length, 8 + paddedHeaderLen);
  }
  const posOffset = 8 + paddedHeaderLen;
  Buffer.from(posF32.buffer, posF32.byteOffset, posF32.byteLength).copy(out, posOffset);
  Buffer.from(normF32.buffer, normF32.byteOffset, normF32.byteLength).copy(out, posOffset + posF32.byteLength);
  return out;
}

function serializeBoardForClient(board: BoardGeometry) {
  const { modelAssets, ...rest } = board;
  const modelAssetMeta: Record<string, { title: string; source: string; triangleCount: number; materialCount: number }> = {};
  if (modelAssets) {
    for (const [key, asset] of Object.entries(modelAssets)) {
      modelAssetMeta[key] = {
        title: asset.title,
        source: asset.source,
        triangleCount: asset.triangleCount,
        materialCount: asset.materials.length,
      };
    }
  }
  return {
    ...rest,
    modelAssetMeta,
  };
}

export async function startViewerServer(options: ViewerServerOptions): Promise<ViewerServerHandle> {
  const host = options.host ?? '127.0.0.1';
  const requestedPort = options.port ?? 4173;
  const clientDistDir = path.resolve(__dirname, '../client');

  let cachedBoard: BoardGeometry = await parseProject(options.projectPath, options.parseOptions);
  const binaryModelCache = new Map<string, Buffer>();
  const useComponentMeshCollision = options.useComponentMeshCollision !== false;
  let shellSeq = 1;
  let shells: ExternalShellEntry[] = [];
  let groupTransform: MeshTransform = {
    offsetMm: zeroVec3(),
    rotationDeg: zeroVec3(),
    pivotMm: zeroVec3(),
  };
  let manualGroupOverride = false;
  let supportSource = 'bottom-aabb';
  let clearanceMm = options.externalClearanceMm ?? 0.2;
  let alignMode: 'auto-mate' | 'keep-relative' =
    options.externalAlignMode === 'auto-mate' ? 'auto-mate' : 'keep-relative';
  let userPinnedAlignMode =
    options.externalAlignMode === 'auto-mate' || options.externalAlignMode === 'keep-relative';
  let seamGapMm = options.externalSeamGapMm ?? 0;
  let autoMateInfo: SplitAutoMateResult | null = null;

  const getCombinedPivot = (): Vec3 => {
    if (shells.length === 0) return zeroVec3();
    if (shells.length === 1) return shells[0].rawMesh.bounds.center;
    return combineParsedMeshes(shells.map((s) => s.rawMesh)).bounds.center;
  };

  const resetAllLocalTransforms = (): void => {
    for (const s of shells) {
      s.localTransform = {
        offsetMm: zeroVec3(),
        rotationDeg: zeroVec3(),
        pivotMm: s.rawMesh.bounds.center,
      };
    }
  };

  const recomputeAssemblyAutoAlign = (rotDeg: Vec3 = groupTransform.rotationDeg): void => {
    if (shells.length === 0) {
      groupTransform = { offsetMm: zeroVec3(), rotationDeg: zeroVec3(), pivotMm: zeroVec3() };
      supportSource = 'bottom-aabb';
      manualGroupOverride = false;
      autoMateInfo = null;
      return;
    }

    if (shells.length === 2) {
      const zOverlap = computeZOverlapRatio(shells[0].rawMesh.bounds, shells[1].rawMesh.bounds);
      if (!userPinnedAlignMode) {
        alignMode = zOverlap > 0.5 ? 'auto-mate' : 'keep-relative';
      }
      if (alignMode === 'auto-mate') {
        const mated = computeSplitShellAutoMate(shells, cachedBoard, {
          rotationDeg: rotDeg,
          seamGapMm,
        });
        if (mated) {
          groupTransform = mated.groupTransform;
          for (const s of shells) {
            if (mated.perShellLocalTransforms[s.id]) {
              s.localTransform = mated.perShellLocalTransforms[s.id];
            }
          }
          supportSource = mated.bottomSupportSource;
          manualGroupOverride = false;
          autoMateInfo = mated;
          return;
        }
      }
    } else if (!userPinnedAlignMode) {
      alignMode = 'keep-relative';
    }

    autoMateInfo = null;
    resetAllLocalTransforms();
    const aligned = computeAssemblyAutoAlignTransform(
      shells.map((s) => s.rawMesh),
      cachedBoard,
      rotDeg,
    );
    groupTransform = aligned.transform;
    supportSource = aligned.supportSource;
    manualGroupOverride = false;
  };

  const appendShellBuffer = (name: string, buf: Buffer): ExternalShellEntry => {
    const rawMesh = parseStl(buf);
    const entry: ExternalShellEntry = {
      id: `shell-${shellSeq++}`,
      name,
      rawMesh,
      visible: true,
      localTransform: {
        offsetMm: zeroVec3(),
        rotationDeg: zeroVec3(),
        pivotMm: rawMesh.bounds.center,
      },
    };
    shells.push(entry);
    return entry;
  };

  // Preload CLI --shell paths (supports both legacy externalShellPath and multi externalShellPaths)
  const preloadPaths: string[] = [];
  if (options.externalShellPaths && options.externalShellPaths.length > 0) {
    preloadPaths.push(...options.externalShellPaths);
  } else if (options.externalShellPath) {
    preloadPaths.push(options.externalShellPath);
  }

  if (preloadPaths.length > 0) {
    for (const p of preloadPaths) {
      const absShell = path.resolve(p);
      const buf = await fs.readFile(absShell);
      appendShellBuffer(path.basename(absShell), buf);
    }
    const rot = options.externalRotationDeg ?? zeroVec3();
    if (options.externalOffsetMm) {
      groupTransform = {
        offsetMm: { ...options.externalOffsetMm },
        rotationDeg: { ...rot },
        pivotMm: getCombinedPivot(),
      };
      supportSource = 'manual';
      manualGroupOverride = true;
    } else {
      recomputeAssemblyAutoAlign(rot);
    }
  }

  const resolveConfigs = (params: URLSearchParams) => {
    const ruleCfg: Partial<RuleConfig> = { ...options.ruleConfig };
    const encCfg: Partial<EnclosureConfig> = { ...options.enclosureConfig };

    const maxHeight = parseQueryNum(params, 'maxHeight');
    const wallThickness = parseQueryNum(params, 'wallThickness');
    const clearance = parseQueryNum(params, 'clearance');
    const standoffHeight = parseQueryNum(params, 'standoffHeight');
    const wallHeightAbovePcb = parseQueryNum(params, 'wallHeightAbovePcb');

    if (maxHeight !== undefined && maxHeight > 0) ruleCfg.maxHeightMm = maxHeight;
    if (wallThickness !== undefined && wallThickness >= 0.8) {
      ruleCfg.enclosureWallThicknessMm = wallThickness;
      encCfg.wallThicknessMm = wallThickness;
    }
    if (clearance !== undefined && clearance >= 0.1) {
      ruleCfg.enclosureClearanceMm = clearance;
      encCfg.clearanceMm = clearance;
    }
    if (standoffHeight !== undefined && standoffHeight >= 1.0) {
      encCfg.standoffHeightMm = standoffHeight;
    }
    if (wallHeightAbovePcb !== undefined && wallHeightAbovePcb >= 3.0) {
      encCfg.wallHeightAbovePcbMm = wallHeightAbovePcb;
    }
    return { ruleCfg, encCfg };
  };

  const buildExternalPayload = (ruleCfg: Partial<RuleConfig>) => {
    const clientBoard = serializeBoardForClient(cachedBoard);
    if (shells.length === 0) {
      return {
        loaded: false,
        board: clientBoard,
        report: runMechanicalChecks(cachedBoard, ruleCfg),
        groupTransform: { offsetMm: zeroVec3(), rotationDeg: zeroVec3() },
        clearanceMm,
        supportSource: 'bottom-aabb',
        alignMode,
        seamGapMm,
        autoMate: null,
        externalShells: [],
        externalShell: null,
      };
    }

    const transformedMap = new Map<string, ParsedStlMesh>();
    const visibleCheckInputs: ExternalShellInput[] = [];

    for (const s of shells) {
      const transformed = transformShellInAssembly(s.rawMesh, s.localTransform, groupTransform);
      transformedMap.set(s.id, transformed);
      if (s.visible) {
        visibleCheckInputs.push({
          shellId: s.id,
          shellName: s.name,
          mesh: transformed,
          clearanceMm,
          useComponentMeshCollision,
        });
      }
    }

    const report = runMechanicalChecks(
      cachedBoard,
      ruleCfg,
      visibleCheckInputs.length > 0 ? visibleCheckInputs : undefined,
    );

    const summaryById = new Map<string, ExternalShellCollisionSummary>();
    for (const sum of report.externalShells ?? []) {
      if (sum.shellId) summaryById.set(sum.shellId, sum);
    }

    const externalShells = shells.map((s) => {
      const transformed = transformedMap.get(s.id)!;
      const sum = summaryById.get(s.id) ?? null;
      return {
        id: s.id,
        name: s.name,
        format: s.rawMesh.format,
        visible: s.visible,
        triangleCount: transformed.triangleCount,
        localTransform: {
          offsetMm: s.localTransform.offsetMm,
          rotationDeg: s.localTransform.rotationDeg,
        },
        bounds: transformed.bounds,
        positions: buildFlatPositions(transformed.triangles),
        collidingTriangleIndices: sum?.collidingTriangleIndices ?? [],
        collisionSummary: sum,
      };
    });

    // Backward-compatible primary externalShell object (exact match for 1-shell consumers)
    const primary = externalShells[0];
    const combinedVisibleBounds =
      visibleCheckInputs.length > 0
        ? combineParsedMeshes(
            shells.filter((s) => s.visible).map((s) => transformedMap.get(s.id)!),
          ).bounds
        : primary.bounds;

    const externalShellCompat = {
      id: primary.id,
      name: externalShells.length === 1 ? primary.name : externalShells.map((s) => s.name).join(' + '),
      format: primary.format,
      triangleCount: externalShells.reduce((acc, s) => acc + (s.visible ? s.triangleCount : 0), 0),
      transform: {
        offsetMm: groupTransform.offsetMm,
        rotationDeg: groupTransform.rotationDeg,
      },
      clearanceMm,
      supportSource,
      bounds: combinedVisibleBounds,
      positions: primary.positions,
      collidingTriangleIndices:
        externalShells.length === 1
          ? primary.collidingTriangleIndices
          : externalShells.flatMap((s) => (s.visible ? s.collidingTriangleIndices : [])),
      collisionSummary: report.externalShell ?? null,
    };

    return {
      loaded: true,
      board: clientBoard,
      report,
      groupTransform: {
        offsetMm: groupTransform.offsetMm,
        rotationDeg: groupTransform.rotationDeg,
      },
      clearanceMm,
      supportSource,
      alignMode,
      seamGapMm,
      autoMate: autoMateInfo
        ? {
            bottomShellId: autoMateInfo.bottomShellId,
            bottomShellName: autoMateInfo.bottomShellName,
            topShellId: autoMateInfo.topShellId,
            topShellName: autoMateInfo.topShellName,
            zOverlapRatio: autoMateInfo.zOverlapRatio,
            bottomSupportZMm: autoMateInfo.bottomSupportZMm,
            bottomSupportSource: autoMateInfo.bottomSupportSource,
            bottomRimRawZMm: autoMateInfo.bottomRimRawZMm,
            bottomRimWorldZMm: Number((autoMateInfo.bottomRimRawZMm + groupTransform.offsetMm.z).toFixed(3)),
            topRimRawZMm: autoMateInfo.topRimRawZMm,
            topRimWorldZMm: Number(
              (
                autoMateInfo.topRimRawZMm +
                (shells.find((s) => s.id === autoMateInfo!.topShellId)?.localTransform.offsetMm.z ?? 0) +
                groupTransform.offsetMm.z
              ).toFixed(3),
            ),
            seamGapMm,
          }
        : null,
      externalShells,
      externalShell: externalShellCompat,
    };
  };

  const server = http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url ?? '/', `http://${host}`);
      const pathname = reqUrl.pathname;

      // Compact binary 3D component model asset endpoint: GET /api/models/:assetKey
      if (pathname.startsWith('/api/models/') && req.method === 'GET') {
        const assetKey = decodeURIComponent(pathname.slice('/api/models/'.length));
        const asset = cachedBoard.modelAssets?.[assetKey];
        if (!asset) {
          res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: `Model asset not found: ${assetKey}` }));
          return;
        }
        let bin = binaryModelCache.get(assetKey);
        if (!bin) {
          bin = encodeModelAssetBinary(asset);
          binaryModelCache.set(assetKey, bin);
        }
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Length': bin.length,
          'Cache-Control': 'public, max-age=3600',
        });
        res.end(bin);
        return;
      }

      if (pathname === '/api/scene' && req.method === 'GET') {
        if (reqUrl.searchParams.get('reload') === '1') {
          cachedBoard = await parseProject(options.projectPath, options.parseOptions);
          binaryModelCache.clear();
        }
        const { ruleCfg, encCfg } = resolveConfigs(reqUrl.searchParams);
        const report = runMechanicalChecks(cachedBoard, ruleCfg);
        const enclosure = generateEnclosure(cachedBoard, encCfg);

        const payload = {
          initialMode: shells.length > 0 ? 'external' : 'parametric',
          externalShellLoaded: shells.length > 0,
          externalShellCount: shells.length,
          board: serializeBoardForClient(cachedBoard),
          report,
          enclosure: {
            config: enclosure.config,
            pcbBottomZMm: enclosure.pcbBottomZMm,
            pcbTopZMm: enclosure.pcbTopZMm,
            totalHeightMm: enclosure.totalHeightMm,
            cutouts: enclosure.cutouts,
            standoffs: enclosure.standoffs,
            validation: enclosure.validation,
            positions: buildFlatPositions(enclosure.mesh.triangles),
          },
        };
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(JSON.stringify(payload));
        return;
      }

      // Multi-STL APPEND upload: POST /api/external-shells
      if (pathname === '/api/external-shells' && req.method === 'POST') {
        const body = await readRequestBody(req);
        const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
        const qClearance = parseQueryNum(reqUrl.searchParams, 'clearance');
        if (qClearance !== undefined && qClearance >= 0 && qClearance <= 5) {
          clearanceMm = qClearance;
        }

        const addedIds: string[] = [];

        if (contentType.includes('application/json')) {
          const parsedBody = JSON.parse(body.toString('utf8')) as {
            files?: Array<{ filename?: string; base64?: string; text?: string }>;
            filename?: string;
            base64?: string;
            text?: string;
            clearanceMm?: number;
          };
          if (typeof parsedBody.clearanceMm === 'number') clearanceMm = parsedBody.clearanceMm;
          const fileList = Array.isArray(parsedBody.files)
            ? parsedBody.files
            : [{ filename: parsedBody.filename, base64: parsedBody.base64, text: parsedBody.text }];

          for (const item of fileList) {
            const fname = item.filename || `shell-${shellSeq}.stl`;
            const buf =
              typeof item.base64 === 'string'
                ? Buffer.from(item.base64, 'base64')
                : typeof item.text === 'string'
                  ? Buffer.from(item.text, 'utf8')
                  : null;
            if (!buf || buf.length === 0) continue;
            const entry = appendShellBuffer(fname, buf);
            addedIds.push(entry.id);
          }
        } else {
          const filename = decodeURIComponent(String(req.headers['x-filename'] ?? `shell-${shellSeq}.stl`));
          const entry = appendShellBuffer(filename, body);
          addedIds.push(entry.id);
        }

        if (addedIds.length === 0) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'No STL payload provided' }));
          return;
        }

        // Preserve original relative CAD coordinates via combined assembly Auto-Align unless user manually overrode group transform
        if (!manualGroupOverride) {
          recomputeAssemblyAutoAlign(groupTransform.rotationDeg);
        }

        const payload = {
          addedIds,
          ...buildExternalPayload(options.ruleConfig ?? {}),
        };
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(JSON.stringify(payload));
        return;
      }

      // Clear ALL external shells: DELETE /api/external-shells
      if (pathname === '/api/external-shells' && req.method === 'DELETE') {
        shells = [];
        userPinnedAlignMode = false;
        recomputeAssemblyAutoAlign(zeroVec3());
        const payload = buildExternalPayload(options.ruleConfig ?? {});
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(JSON.stringify(payload));
        return;
      }

      // Per-shell operations: PATCH / DELETE /api/external-shells/:id
      const shellIdMatch = pathname.match(/^\/api\/external-shells\/([^/]+)$/);
      if (shellIdMatch) {
        const targetId = decodeURIComponent(shellIdMatch[1]);
        const idx = shells.findIndex((s) => s.id === targetId);
        if (idx < 0) {
          res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: `External shell not found: ${targetId}` }));
          return;
        }

        if (req.method === 'DELETE') {
          shells.splice(idx, 1);
          if (shells.length === 0) {
            recomputeAssemblyAutoAlign(zeroVec3());
          } else if (!manualGroupOverride) {
            recomputeAssemblyAutoAlign(groupTransform.rotationDeg);
          }
          const payload = buildExternalPayload(options.ruleConfig ?? {});
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
          });
          res.end(JSON.stringify(payload));
          return;
        }

        if (req.method === 'PATCH') {
          const body = await readRequestBody(req);
          const patch = JSON.parse(body.toString('utf8')) as {
            visible?: boolean;
            offsetMm?: Vec3;
            rotationDeg?: Vec3;
            resetLocal?: boolean;
          };
          const target = shells[idx];
          if (typeof patch.visible === 'boolean') {
            target.visible = patch.visible;
          }
          if (patch.resetLocal === true) {
            target.localTransform = {
              offsetMm: zeroVec3(),
              rotationDeg: zeroVec3(),
              pivotMm: target.rawMesh.bounds.center,
            };
          } else {
            const nextOff = parseBodyVec3(patch.offsetMm);
            const nextRot = parseBodyVec3(patch.rotationDeg);
            if (nextOff) target.localTransform.offsetMm = nextOff;
            if (nextRot) target.localTransform.rotationDeg = nextRot;
          }
          const payload = buildExternalPayload(options.ruleConfig ?? {});
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
          });
          res.end(JSON.stringify(payload));
          return;
        }
      }

      // Legacy single-shell REPLACE endpoint: POST /api/external-shell (preserved for 100% backward compatibility)
      if (pathname === '/api/external-shell' && req.method === 'POST') {
        const body = await readRequestBody(req);
        const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
        let filename = decodeURIComponent(String(req.headers['x-filename'] ?? 'uploaded-shell.stl'));
        let stlBuf = body;
        const qClearance = parseQueryNum(reqUrl.searchParams, 'clearance');
        if (qClearance !== undefined) clearanceMm = qClearance;

        if (contentType.includes('application/json')) {
          const parsedBody = JSON.parse(body.toString('utf8')) as {
            filename?: string;
            base64?: string;
            text?: string;
            clearanceMm?: number;
          };
          if (parsedBody.filename) filename = parsedBody.filename;
          if (typeof parsedBody.clearanceMm === 'number') clearanceMm = parsedBody.clearanceMm;
          if (typeof parsedBody.base64 === 'string') {
            stlBuf = Buffer.from(parsedBody.base64, 'base64');
          } else if (typeof parsedBody.text === 'string') {
            stlBuf = Buffer.from(parsedBody.text, 'utf8');
          }
        }

        shells = [];
        manualGroupOverride = false;
        appendShellBuffer(filename, stlBuf);
        recomputeAssemblyAutoAlign(zeroVec3());

        const payload = buildExternalPayload(options.ruleConfig ?? {});
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(JSON.stringify(payload));
        return;
      }

      // Get / update external assembly scene: GET /api/external-scene
      if (pathname === '/api/external-scene' && req.method === 'GET') {
        if (shells.length > 0) {
          const p = reqUrl.searchParams;
          const shellId = p.get('shellId');
          const reqAlignMode = p.get('alignMode');
          const qSeamGap = parseQueryNum(p, 'seamGap');
          const rx = parseQueryNum(p, 'rx');
          const ry = parseQueryNum(p, 'ry');
          const rz = parseQueryNum(p, 'rz');
          const ox = parseQueryNum(p, 'ox');
          const oy = parseQueryNum(p, 'oy');
          const oz = parseQueryNum(p, 'oz');
          const qClearance = parseQueryNum(p, 'clearance');

          if (qClearance !== undefined && qClearance >= 0 && qClearance <= 5) {
            clearanceMm = qClearance;
          }

          let modeOrSeamChanged = false;
          if (reqAlignMode === 'auto-mate' || reqAlignMode === 'keep-relative') {
            alignMode = reqAlignMode;
            userPinnedAlignMode = true;
            modeOrSeamChanged = true;
          }
          if (qSeamGap !== undefined && qSeamGap >= -10 && qSeamGap <= 20 && qSeamGap !== seamGapMm) {
            seamGapMm = Number(qSeamGap.toFixed(3));
            if (alignMode === 'auto-mate' && shells.length === 2) {
              modeOrSeamChanged = true;
            }
          }

          if (modeOrSeamChanged) {
            recomputeAssemblyAutoAlign(groupTransform.rotationDeg);
          } else if (shellId) {
            // Individual shell fine-tuning transform
            const target = shells.find((s) => s.id === shellId);
            if (target) {
              if (p.get('autoAlign') === '1') {
                if (alignMode === 'auto-mate' && autoMateInfo?.perShellLocalTransforms[target.id]) {
                  target.localTransform = { ...autoMateInfo.perShellLocalTransforms[target.id] };
                } else {
                  target.localTransform = {
                    offsetMm: zeroVec3(),
                    rotationDeg: zeroVec3(),
                    pivotMm: target.rawMesh.bounds.center,
                  };
                }
              } else if (
                ox !== undefined || oy !== undefined || oz !== undefined ||
                rx !== undefined || ry !== undefined || rz !== undefined
              ) {
                target.localTransform = {
                  offsetMm: {
                    x: ox ?? target.localTransform.offsetMm.x,
                    y: oy ?? target.localTransform.offsetMm.y,
                    z: oz ?? target.localTransform.offsetMm.z,
                  },
                  rotationDeg: {
                    x: rx ?? target.localTransform.rotationDeg.x,
                    y: ry ?? target.localTransform.rotationDeg.y,
                    z: rz ?? target.localTransform.rotationDeg.z,
                  },
                  pivotMm: target.rawMesh.bounds.center,
                };
              }
            }
          } else {
            // Group assembly transform (all shells move rigidly together)
            const nextRot: Vec3 = {
              x: rx ?? groupTransform.rotationDeg.x,
              y: ry ?? groupTransform.rotationDeg.y,
              z: rz ?? groupTransform.rotationDeg.z,
            };

            if (p.get('autoAlign') === '1') {
              recomputeAssemblyAutoAlign(nextRot);
            } else if (
              ox !== undefined || oy !== undefined || oz !== undefined ||
              rx !== undefined || ry !== undefined || rz !== undefined
            ) {
              groupTransform = {
                offsetMm: {
                  x: ox ?? groupTransform.offsetMm.x,
                  y: oy ?? groupTransform.offsetMm.y,
                  z: oz ?? groupTransform.offsetMm.z,
                },
                rotationDeg: nextRot,
                pivotMm: groupTransform.pivotMm ?? getCombinedPivot(),
              };
              manualGroupOverride = true;
              supportSource = 'manual';
            }
          }
        }

        const payload = buildExternalPayload(options.ruleConfig ?? {});
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(JSON.stringify(payload));
        return;
      }

      if (pathname === '/api/enclosure.stl' && req.method === 'GET') {
        const { encCfg } = resolveConfigs(reqUrl.searchParams);
        const enclosure = generateEnclosure(cachedBoard, encCfg);
        const stlBuf = exportStlBinary(enclosure.mesh, `eprj-mcad ${cachedBoard.projectName}`);
        const filename = `${cachedBoard.projectName.replace(/[^A-Za-z0-9_-]/g, '_')}-enclosure.stl`;
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Disposition': `attachment; filename="${filename}"`,
          'Content-Length': String(stlBuf.length),
        });
        res.end(stlBuf);
        return;
      }

      if (pathname === '/api/enclosure.dxf' && req.method === 'GET') {
        const { encCfg } = resolveConfigs(reqUrl.searchParams);
        const enclosure = generateEnclosure(cachedBoard, encCfg);
        const dxfStr = exportEnclosureDxf(cachedBoard, enclosure);
        const filename = `${cachedBoard.projectName.replace(/[^A-Za-z0-9_-]/g, '_')}-enclosure.dxf`;
        res.writeHead(200, {
          'Content-Type': 'application/dxf; charset=utf-8',
          'Content-Disposition': `attachment; filename="${filename}"`,
        });
        res.end(dxfStr);
        return;
      }

      // Serve built Vite SPA static assets
      const safeRel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      const filePath = path.resolve(clientDistDir, safeRel);
      if (!filePath.startsWith(clientDistDir)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }

      try {
        const data = await fs.readFile(filePath);
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
        });
        res.end(data);
      } catch {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(`Asset not found: ${safeRel}. Run 'npm run build' first.`);
      }
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(requestedPort, host, () => resolve());
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : requestedPort;
  const url = `http://${host}:${actualPort}`;

  return {
    url,
    port: actualPort,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
