import { build } from 'esbuild';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const common = { bundle: true, target: 'es2022', sourcemap: true, logLevel: 'warning', legalComments: 'none' };
mkdirSync('dist', { recursive: true });
await Promise.all([
  build({ ...common, entryPoints: ['packages/view/src/index.ts'], format: 'esm', minify: true, outfile: 'dist/scope.mjs' }),
  build({ ...common, entryPoints: ['packages/view/src/auto.ts'], format: 'iife', minify: true, outfile: 'dist/scope.iife.js' }),
  build({ ...common, entryPoints: ['packages/core/src/index.ts'], format: 'esm', minify: true, platform: 'neutral', outfile: 'dist/scope-core.mjs' }),
]);
const size = (f) => (readFileSync(f).length / 1024).toFixed(1) + ' KB';
console.log('dist/scope.iife.js', size('dist/scope.iife.js'));
console.log('dist/scope-core.mjs', size('dist/scope-core.mjs'));
