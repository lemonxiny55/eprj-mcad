import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ComponentModelAsset, Parsed3DTransform, ParseOptions, Point2D } from './ir.js';
import { parseEasyEdaObj, type RawObjMesh, transformObjToLocalAsset } from './obj-parser.js';

export interface ModelResolveRequest {
  model3dUuid?: string;
  model3dTitle?: string;
  supplierPart?: string;
  footprint: string;
  transform: Parsed3DTransform | null;
  fpOriginMm: Point2D;
}

export interface ModelResolveResult {
  asset: ComponentModelAsset | null;
  failedFetch: boolean;
}

function sanitizeFileSegment(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '');
}

function hashTransformKey(tf: Parsed3DTransform | null, fpOrigin: Point2D): string {
  const ox = Number(fpOrigin.x.toFixed(3));
  const oy = Number(fpOrigin.y.toFixed(3));
  if (!tf) return `id_${ox}_${oy}`;
  if (tf.kind === 'matrix-v2' && tf.matrix16) {
    return `v2_${tf.matrix16.map((n) => Number(n.toFixed(4))).join('_')}_${ox}_${oy}`;
  }
  return [
    tf.sizeXMm,
    tf.sizeYMm,
    tf.sizeZMm,
    tf.rotZDeg,
    tf.rotXDeg,
    tf.rotYDeg,
    tf.offXMm,
    tf.offYMm,
    tf.offZMm,
    ox,
    oy,
  ]
    .map((n) => Number(n.toFixed(3)))
    .join('_');
}

export function getDefaultModelCacheDir(customCacheDir?: string): string {
  if (customCacheDir && customCacheDir.trim()) return path.resolve(customCacheDir);
  if (process.env.EPRJ_MCAD_CACHE_DIR && process.env.EPRJ_MCAD_CACHE_DIR.trim()) {
    return path.resolve(process.env.EPRJ_MCAD_CACHE_DIR);
  }
  return path.join(os.homedir(), '.eprj-mcad', 'models-cache');
}

async function readTextIfExists(filePath: string): Promise<string | null> {
  try {
    const stat = await fs.stat(filePath);
    if (!stat.isFile() || stat.size < 16) return null;
    return await fs.readFile(filePath, 'utf8');
  } catch {
    return null;
  }
}

async function writeCacheSafe(filePath: string, content: string): Promise<void> {
  try {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, content, 'utf8');
  } catch {
    // Ignore read-only filesystem / permission failures silently
  }
}

/**
 * 4-tier deterministic 3D component OBJ resolver:
 *   Tier 1: Project-local sidecar `models/` & `--models-dir` (100% offline)
 *   Tier 2a: Disk cache `~/.eprj-mcad/models-cache/` (by UUID or LCSC Supplier Part)
 *   Tier 2b: Public EasyEDA/LCSC component API -> `.obj` fetch (bounded concurrency + timeout, cached to disk)
 *   Tier 4: Graceful null return so caller degrades cleanly to procedural / box geometry.
 */
export class Model3DResolver {
  private readonly projectDir: string;
  private readonly localSearchDirs: string[];
  private readonly cacheDir: string;
  private readonly offline: boolean;
  private readonly timeoutMs: number;
  private readonly maxConcurrency: number;

  private readonly rawObjCache = new Map<string, Promise<{ raw: RawObjMesh; source: 'local-obj' | 'lcsc-obj'; failedFetch: boolean } | { raw: null; source: null; failedFetch: boolean }>>();
  private readonly assetCache = new Map<string, ComponentModelAsset>();
  private inFlight = 0;
  private readonly waitQueue: Array<() => void> = [];

  constructor(projectDir: string, options: ParseOptions = {}) {
    this.projectDir = path.resolve(projectDir);
    this.cacheDir = getDefaultModelCacheDir(options.cacheDir);
    this.offline = options.offline === true;
    this.timeoutMs = Math.max(1000, options.modelFetchTimeoutMs ?? 6000);
    this.maxConcurrency = Math.max(1, Math.min(8, options.modelFetchConcurrency ?? 4));

    const dirs: string[] = [];
    if (options.modelsDir) dirs.push(path.resolve(options.modelsDir));
    dirs.push(path.join(this.projectDir, 'models'));
    // Support sibling/parent shared `models/` (e.g. examples/case-1-screw-collision/fixed -> examples/models/)
    dirs.push(path.join(this.projectDir, '..', 'models'));
    dirs.push(path.join(this.projectDir, '..', '..', 'models'));
    this.localSearchDirs = Array.from(new Set(dirs));
  }

  private async withNetworkSlot<T>(fn: () => Promise<T>): Promise<T> {
    if (this.inFlight >= this.maxConcurrency) {
      await new Promise<void>((resolve) => this.waitQueue.push(resolve));
    }
    this.inFlight++;
    try {
      return await fn();
    } finally {
      this.inFlight--;
      const next = this.waitQueue.shift();
      if (next) next();
    }
  }

  private async findLocalObj(req: ModelResolveRequest): Promise<string | null> {
    const candidates: string[] = [];
    if (req.model3dUuid) candidates.push(`${sanitizeFileSegment(req.model3dUuid)}.obj`);
    if (req.supplierPart) candidates.push(`${sanitizeFileSegment(req.supplierPart.toUpperCase())}.obj`);
    if (req.model3dTitle) candidates.push(`${sanitizeFileSegment(req.model3dTitle)}.obj`);
    if (req.footprint) candidates.push(`${sanitizeFileSegment(req.footprint)}.obj`);

    for (const dir of this.localSearchDirs) {
      for (const fileName of candidates) {
        if (!fileName || fileName === '.obj') continue;
        const txt = await readTextIfExists(path.join(dir, fileName));
        if (txt && txt.includes('v ') && txt.includes('f ')) {
          return txt;
        }
      }
    }
    return null;
  }

  private async findCachedObj(req: ModelResolveRequest): Promise<string | null> {
    if (req.model3dUuid) {
      const p = path.join(this.cacheDir, 'by-uuid', `${sanitizeFileSegment(req.model3dUuid)}.obj`);
      const txt = await readTextIfExists(p);
      if (txt) return txt;
    }
    if (req.supplierPart && /^C\d{3,}$/i.test(req.supplierPart.trim())) {
      const lcsc = req.supplierPart.trim().toUpperCase();
      const p = path.join(this.cacheDir, 'by-lcsc', `${lcsc}.obj`);
      const txt = await readTextIfExists(p);
      if (txt) return txt;
    }
    return null;
  }

  private async fetchLcscObj(lcscRaw: string, proModelUuid?: string): Promise<string | null> {
    const lcsc = lcscRaw.trim().toUpperCase();
    if (!/^C\d{3,}$/.test(lcsc)) return null;

    return this.withNetworkSlot(async () => {
      try {
        const metaUrl = `https://easyeda.com/api/products/${encodeURIComponent(lcsc)}/components?version=6.4.19.5`;
        const metaRes = await fetch(metaUrl, { signal: AbortSignal.timeout(this.timeoutMs) });
        if (!metaRes.ok) return null;
        const metaJson = (await metaRes.json()) as {
          result?: {
            packageDetail?: { dataStr?: { shape?: unknown[] } };
            dataStr?: { shape?: unknown[] };
          };
        };

        const shapes: unknown[] = [
          ...(Array.isArray(metaJson?.result?.packageDetail?.dataStr?.shape)
            ? metaJson.result.packageDetail.dataStr.shape
            : []),
          ...(Array.isArray(metaJson?.result?.dataStr?.shape) ? metaJson.result.dataStr.shape : []),
        ];

        let svgnodeUuid: string | null = null;
        for (const sh of shapes) {
          if (typeof sh === 'string' && sh.startsWith('SVGNODE~')) {
            try {
              const parsed = JSON.parse(sh.slice('SVGNODE~'.length)) as { attrs?: { uuid?: string } };
              if (typeof parsed?.attrs?.uuid === 'string' && parsed.attrs.uuid.length >= 16) {
                svgnodeUuid = parsed.attrs.uuid;
                break;
              }
            } catch {
              // skip malformed SVGNODE
            }
          }
        }
        if (!svgnodeUuid) return null;

        const objUrl = `https://modules.easyeda.com/3dmodel/${encodeURIComponent(svgnodeUuid)}`;
        const objRes = await fetch(objUrl, { signal: AbortSignal.timeout(this.timeoutMs) });
        if (!objRes.ok) return null;
        const objText = await objRes.text();
        if (!objText || !objText.includes('v ') || !objText.includes('f ')) return null;

        await writeCacheSafe(path.join(this.cacheDir, 'by-lcsc', `${lcsc}.obj`), objText);
        if (proModelUuid) {
          await writeCacheSafe(
            path.join(this.cacheDir, 'by-uuid', `${sanitizeFileSegment(proModelUuid)}.obj`),
            objText,
          );
        }
        return objText;
      } catch {
        return null;
      }
    });
  }

  private getRawObj(req: ModelResolveRequest) {
    const rawKey = req.model3dUuid
      ? `uuid:${req.model3dUuid}`
      : req.supplierPart
        ? `lcsc:${req.supplierPart.trim().toUpperCase()}`
        : `fp:${req.model3dTitle || req.footprint}`;

    let promise = this.rawObjCache.get(rawKey);
    if (!promise) {
      promise = (async () => {
        // Tier 1: project-local models/
        const localTxt = await this.findLocalObj(req);
        if (localTxt) {
          const parsed = parseEasyEdaObj(localTxt);
          if (parsed.triangleCount > 0) {
            return { raw: parsed, source: 'local-obj' as const, failedFetch: false };
          }
        }

        // Tier 2a: disk cache
        const cachedTxt = await this.findCachedObj(req);
        if (cachedTxt) {
          const parsed = parseEasyEdaObj(cachedTxt);
          if (parsed.triangleCount > 0) {
            return { raw: parsed, source: 'lcsc-obj' as const, failedFetch: false };
          }
        }

        // Tier 2b: LCSC public network fetch (when online and Supplier Part present)
        if (!this.offline && req.supplierPart && /^C\d{3,}$/i.test(req.supplierPart.trim())) {
          const fetchedTxt = await this.fetchLcscObj(req.supplierPart, req.model3dUuid);
          if (fetchedTxt) {
            const parsed = parseEasyEdaObj(fetchedTxt);
            if (parsed.triangleCount > 0) {
              return { raw: parsed, source: 'lcsc-obj' as const, failedFetch: false };
            }
          }
          return { raw: null, source: null, failedFetch: true };
        }

        return { raw: null, source: null, failedFetch: false };
      })();
      this.rawObjCache.set(rawKey, promise);
    }
    return promise;
  }

  async resolve(req: ModelResolveRequest): Promise<ModelResolveResult> {
    const rawResult = await this.getRawObj(req);
    if (!rawResult.raw || !rawResult.source) {
      return { asset: null, failedFetch: rawResult.failedFetch };
    }

    const baseId = sanitizeFileSegment(
      req.model3dUuid || req.supplierPart || req.model3dTitle || req.footprint || 'model',
    );
    const tfHash = hashTransformKey(req.transform, req.fpOriginMm);
    const assetKey = `${baseId}__${tfHash}`;

    let asset = this.assetCache.get(assetKey);
    if (!asset) {
      asset = transformObjToLocalAsset(rawResult.raw, req.transform, req.fpOriginMm, {
        key: assetKey,
        title: req.model3dTitle || req.footprint,
        source: rawResult.source,
        lcscPart: req.supplierPart,
        model3dUuid: req.model3dUuid,
      });
      this.assetCache.set(assetKey, asset);
    }

    return { asset, failedFetch: false };
  }

  getAllResolvedAssets(): Record<string, ComponentModelAsset> {
    const out: Record<string, ComponentModelAsset> = {};
    for (const [k, v] of this.assetCache.entries()) {
      out[k] = v;
    }
    return out;
  }
}
