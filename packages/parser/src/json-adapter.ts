import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { BoardAdapter, BoardGeometry, ParseOptions } from './ir.js';
import { computeBounds, ensureCCW, ensureCW } from './geometry-utils.js';

/**
 * Pluggable BoardGeometry JSON adapter (.board.json).
 * Allows loading canonical IR fixtures or custom third-party EDA exports directly.
 */
export class BoardJsonAdapter implements BoardAdapter {
  readonly name = 'board-json';

  async canHandle(targetPath: string): Promise<boolean> {
    try {
      const absPath = path.resolve(targetPath);
      const stat = await fs.stat(absPath);
      return stat.isFile() && absPath.toLowerCase().endsWith('.board.json');
    } catch {
      return false;
    }
  }

  async parse(targetPath: string, _options?: ParseOptions): Promise<BoardGeometry> {
    const absPath = path.resolve(targetPath);
    const raw = await fs.readFile(absPath, 'utf8');
    const data = JSON.parse(raw) as Partial<BoardGeometry>;
    if (!Array.isArray(data.outline) || data.outline.length < 3) {
      throw new Error(`Invalid .board.json: missing outline polygon (${absPath})`);
    }
    const outline = ensureCCW(data.outline);
    const cutouts = (data.cutouts ?? []).map((c) => ensureCW(c));
    return {
      schemaVersion: '1.0',
      projectName: data.projectName ?? path.basename(absPath, '.board.json'),
      boardName: data.boardName ?? 'MainBoard',
      sourcePath: absPath,
      sourceFormat: 'board-json',
      units: 'mm',
      thicknessMm: data.thicknessMm ?? 1.6,
      outline,
      cutouts,
      bounds: computeBounds(outline),
      mountingHoles: data.mountingHoles ?? [],
      components: data.components ?? [],
      edgeConnectors: data.edgeConnectors ?? [],
      metadata: {
        parserVersion: '1.0.0',
        warnings: data.metadata?.warnings ?? [],
        stats: data.metadata?.stats ?? {
          totalRecords: 0,
          resolvedAtoms: 0,
          footprintDocs: 0,
        },
      },
    };
  }
}
