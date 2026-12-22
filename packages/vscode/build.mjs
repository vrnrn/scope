// Bundles the extension host code (CJS, Node) and the browser scripts (IIFE) into dist/.
import { build } from 'esbuild';
import { copyFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { skillFiles } from '../../scripts/skill-files.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const dist = join(root, 'dist');
const common = { bundle: true, minify: true, sourcemap: true, legalComments: 'none', logLevel: 'warning', absWorkingDir: root };

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
await Promise.all([
  build({
    ...common,
    entryPoints: ['src/extension.ts'],
    outfile: 'dist/extension.cjs',
    format: 'cjs',
    platform: 'node',
    target: 'node20',
    external: ['vscode'],
    define: { __SCOPE_SKILL__: JSON.stringify(skillFiles()) },
  }),
  ...['webview', 'md-preview', 'standalone'].map((name) =>
    build({
      ...common,
      entryPoints: [`src/${name}.ts`],
      outfile: `dist/${name}.js`,
      format: 'iife',
      platform: 'browser',
      target: 'es2022',
      // Inlined into exported HTML, where a sourceMappingURL would point nowhere.
      sourcemap: name !== 'standalone',
    }),
  ),
]);
copyFileSync(join(root, 'src/preview.css'), join(dist, 'preview.css'));

for (const f of ['extension.cjs', 'webview.js', 'md-preview.js', 'standalone.js', 'preview.css']) {
  console.log(`dist/${f}`.padEnd(22), (readFileSync(join(dist, f)).length / 1024).toFixed(1), 'KB');
}
