// Bundle the CLI into dist/scope.mjs with the browser viewer inlined, so the CLI is self-contained.
// typescript and the tree-sitter grammars stay runtime dependencies (large, and the grammars are .wasm files).
import { build } from 'esbuild';
import { chmodSync, existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const viewer = here('../../../dist/scope.iife.js');
if (!existsSync(viewer)) {
  console.error('dist/scope.iife.js is missing: run `npm run build` at the repository root first.');
  process.exit(1);
}
const outfile = here('../dist/scope.mjs');
await build({
  entryPoints: [here('../src/main.ts')],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  minify: false,
  legalComments: 'none',
  logLevel: 'warning',
  external: ['typescript', '@vscode/tree-sitter-wasm'],
  banner: { js: '#!/usr/bin/env node' },
  define: { __SCOPE_VIEWER__: JSON.stringify(readFileSync(viewer, 'utf8')) },
});
chmodSync(outfile, 0o755);
console.log(`dist/scope.mjs ${(readFileSync(outfile).length / 1024).toFixed(1)} KB`);
