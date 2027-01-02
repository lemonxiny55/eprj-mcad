import type { BoardAdapter, BoardGeometry, ParseOptions } from './ir.js';
import { Eprj3Adapter } from './eprj3-adapter.js';
import { BoardJsonAdapter } from './json-adapter.js';

export * from './ir.js';
export * from './eprj3-log.js';
export * from './geometry-utils.js';
export * from './footprint-db.js';
export * from './obj-parser.js';
export * from './model-resolver.js';
export { Eprj3Adapter } from './eprj3-adapter.js';
export { BoardJsonAdapter } from './json-adapter.js';

const adapters: BoardAdapter[] = [new Eprj3Adapter(), new BoardJsonAdapter()];

export function registerAdapter(adapter: BoardAdapter): void {
  const existingIdx = adapters.findIndex((a) => a.name === adapter.name);
  if (existingIdx >= 0) {
    adapters[existingIdx] = adapter;
  } else {
    adapters.unshift(adapter);
  }
}

export function listAdapters(): string[] {
  return adapters.map((a) => a.name);
}

export async function parseProject(projectPath: string, options?: ParseOptions): Promise<BoardGeometry> {
  for (const adapter of adapters) {
    if (await adapter.canHandle(projectPath)) {
      return adapter.parse(projectPath, options);
    }
  }
  throw new Error(
    `No registered adapter can handle path: ${projectPath}. Supported adapters: ${listAdapters().join(', ')}`,
  );
}
