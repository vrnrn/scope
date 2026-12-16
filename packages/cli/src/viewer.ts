// The browser viewer (dist/scope.iife.js). The bundled CLI carries it inline; from source it is read from the repo.
import { readFileSync } from 'node:fs';

declare const __SCOPE_VIEWER__: string | undefined;

let cached: string | null = null;

export function viewerSource(): string {
  if (typeof __SCOPE_VIEWER__ === 'string') return __SCOPE_VIEWER__;
  if (cached !== null) return cached;
  const url = new URL('../../../dist/scope.iife.js', import.meta.url);
  try {
    return (cached = readFileSync(url, 'utf8'));
  } catch {
    throw new Error(`Viewer bundle not found at ${url.pathname}. Run \`npm run build\` at the repository root first.`);
  }
}
