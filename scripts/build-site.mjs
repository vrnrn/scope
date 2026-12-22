// Puts the website together in site-dist/, ready to serve from any static host (Cloudflare Workers assets).
//
//   site/            hand-written landing page, 404, headers, favicon → copied as is
//   site/docs/*.scope the documentation, written in Scope → `scope build` → site-dist/docs/
//   dist/scope.iife.js the viewer → site-dist/lib/scope.js
//   this repository    → `scope gen` → site-dist/worlds/scope.scope, the map the landing page dives into
//
// The CLI's site builder writes pages with inline <script> and <style>. The site's Content Security Policy allows
// no inline code, so every inline block is moved into a content-addressed file under docs/_/ and linked instead.
// The viewer injects one <style> element at runtime; its sha256 is the only hash the policy carries, and the
// policy in _headers is written from it here, so it can never go stale.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import vm from 'node:vm';

export const ORIGIN = 'https://scope.vrnrn.com';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const site = join(root, 'site');
const out = join(root, 'site-dist');
const library = join(root, 'dist/scope.iife.js');
const cli = join(root, 'packages/cli/dist/scope.mjs');
// Source-only entries of site/ that are not published as they are.
const skipped = new Set(['tests', 'serve.mjs', 'docs', '_headers', 'index.html', '404.html']);

const sha256 = (text) => createHash('sha256').update(text).digest('base64');
const short = (text) => createHash('sha256').update(text).digest('hex').slice(0, 10);

/** The stylesheets the viewer injects at runtime, read from the built library itself. */
export function injectedStyles(source) {
  const noop = () => {};
  const element = class {};
  const sandbox = {
    HTMLElement: element,
    customElements: { define: noop, get: noop },
    document: { createElement: () => ({ style: {} }), addEventListener: noop },
    window: {},
    matchMedia: () => ({ matches: false, addEventListener: noop }),
    console,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(source, sandbox);
  const styles = [sandbox.Scope.CSS];
  // <scope-view> adds a second, tiny stylesheet to its shadow root.
  for (const m of source.matchAll(/textContent\s*=\s*"(:host\{[^"]*)"/g)) styles.push(JSON.parse(`"${m[1]}"`));
  return styles;
}

export function contentSecurityPolicy(styleHashes) {
  const styles = styleHashes.map((h) => `'sha256-${h}'`).join(' ');
  return [
    "default-src 'none'",
    "script-src 'self' https://static.cloudflareinsights.com",
    "connect-src 'self' https://cloudflareinsights.com",
    `style-src 'self' ${styles}`,
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}

const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));

/** Move inline <script> and <style> out of a built doc page; add the brand bar, favicon and canonical link. */
function externalize(html, page, docsDir) {
  const depth = relative(docsDir, page).split(sep).length - 1;
  const up = '../'.repeat(depth);
  const assets = join(docsDir, '_');
  mkdirSync(assets, { recursive: true });
  const file = (text, ext) => {
    const name = `${short(text)}.${ext}`;
    writeFileSync(join(assets, name), text);
    return `${up}_/${name}`;
  };
  html = html.replace(/<style>([\s\S]*?)<\/style>/g, (_, css) => `<link rel="stylesheet" href="${file(css, 'css')}">`);
  html = html.replace(/<script>([\s\S]*?)<\/script>/g, (_, js) => `<script src="${file(js, 'js')}"></script>`);
  const url = `${ORIGIN}/docs/${relative(docsDir, page).split(sep).join('/')}`.replace(/(^|\/)index\.html$/, '$1');
  const head = [
    `<link rel="icon" href="/favicon.svg" type="image/svg+xml">`,
    `<link rel="canonical" href="${url}">`,
    `<link rel="stylesheet" href="/docs-brand.css">`,
  ].join('\n');
  html = html.replace('</head>', `${head}\n</head>`);
  // A way back to the landing page, above the docs navigation and in the narrow-screen bar.
  const brand = `<a class="brand-home" href="/" aria-label="Scope home">${MARK}<span>Scope</span></a>`;
  html = html.replace('<div class="site-head">', `<div class="site-head">${brand}`);
  html = html.replace(/(<header class="site-bar">[\s\S]*?<\/button>)/, `$1${brand}`);
  html = html.replace('<span>Built with Scope</span>', '<a class="brand-gh" href="https://github.com/vrnrn/scope">GitHub</a>');
  return html;
}

const MARK =
  '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><rect class="m0" width="24" height="24" rx="5"/><rect class="m1" x="4" y="8" width="12" height="12" rx="3"/><rect class="m2" x="7" y="14" width="3.6" height="3.6" rx="1.1"/></svg>';

function sitemap(pages) {
  const urls = pages.map((p) => `  <url><loc>${ORIGIN}${p}</loc></url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

/** The map of Scope itself, drawn from its own source at build time, and the counts the page quotes. */
function buildMap() {
  const file = join(out, 'worlds/scope.scope');
  mkdirSync(dirname(file), { recursive: true });
  const log = execFileSync(process.execPath, [cli, 'gen', root, '--name', 'Scope', '--no-src', '-o', file], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const m = /(\d+) files, (\d+) packages, (\d+) nodes \((\d+) functions\)/.exec(log);
  if (!m) throw new Error(`scope gen printed something unexpected: ${log}`);
  return { '{{MAP_FILES}}': m[1], '{{MAP_PACKAGES}}': m[2], '{{MAP_NODES}}': m[3], '{{MAP_FUNCTIONS}}': m[4] };
}

export function buildSite({ quiet = false } = {}) {
  for (const need of [library, cli]) {
    if (!existsSync(need)) throw new Error(`${relative(root, need)} is missing: run \`npm run build\` first.`);
  }
  const source = readFileSync(library, 'utf8');
  const styleHashes = injectedStyles(source).map(sha256);
  const csp = contentSecurityPolicy(styleHashes);
  const facts = {
    '{{CSP}}': csp,
    // frame-ancestors is ignored (with a console warning) when a policy is delivered by <meta>.
    '{{CSP_META}}': csp.replace(/; frame-ancestors [^;]*/, ''),
    '{{GZIP_KB}}': String(Math.round(gzipSync(source, { level: 9 }).length / 1024)),
    '{{LIB}}': `/lib/scope.js?v=${short(source)}`, // browsers cache it for an hour: a new build is a new address
    '{{MIN_KB}}': String(Math.round(Buffer.byteLength(source) / 1024)),
  };
  const fill = (text) => text.replace(/\{\{[A-Z_]+\}\}/g, (k) => facts[k] ?? k);

  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  for (const name of readdirSync(site)) {
    if (!skipped.has(name)) cpSync(join(site, name), join(out, name), { recursive: true });
  }
  Object.assign(facts, buildMap());
  for (const name of ['index.html', '404.html', '_headers']) writeFileSync(join(out, name), fill(readFileSync(join(site, name), 'utf8')));
  mkdirSync(join(out, 'lib'), { recursive: true });
  cpSync(library, join(out, 'lib/scope.js'));

  // The documentation, built by the CLI from the .scope sources.
  const docsDir = join(out, 'docs');
  const log = execFileSync(process.execPath, [cli, 'build', join(site, 'docs'), '-o', docsDir, '--title', 'Scope docs'], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (!quiet && log.trim()) console.log(log.trim());
  const pages = ['/'];
  for (const page of walk(docsDir).filter((f) => f.endsWith('.html'))) {
    writeFileSync(page, externalize(readFileSync(page, 'utf8'), page, docsDir));
    pages.push(`/docs/${relative(docsDir, page).split(sep).join('/')}`.replace(/(^|\/)index\.html$/, '$1'));
  }
  pages.sort((a, b) => (a === '/' ? -1 : b === '/' ? 1 : a.localeCompare(b)));
  writeFileSync(join(out, 'sitemap.xml'), sitemap(pages));

  const bytes = walk(out).reduce((n, f) => n + statSync(f).size, 0);
  if (!quiet) console.log(`Built the site in ${relative(root, out)}/: ${pages.length} pages, ${(bytes / 1024).toFixed(0)} KB`);
  return { out, pages, csp };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) buildSite();
