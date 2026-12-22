// The built site, checked without a browser: it builds, every link and anchor resolves, the Content Security
// Policy needs no inline code, and what the landing page claims matches the world and the library it ships.
import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, posix, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSite, injectedStyles, ORIGIN } from '../../scripts/build-site.mjs';
import { readHeaders } from '../serve.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../..');
const out = join(root, 'site-dist');
const { parse } = await import(join(root, 'dist/scope-core.mjs'));

let built;
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
const url = (file) => '/' + relative(out, file).split(sep).join('/');
const html = () => walk(out).filter((f) => f.endsWith('.html'));

before(() => {
  built = buildSite({ quiet: true });
});

test('every page builds, and the sitemap lists each of them', () => {
  const pages = html().filter((f) => !f.endsWith('404.html')).map((f) => url(f).replace(/(^|\/)index\.html$/, '$1'));
  assert.ok(pages.length >= 10, `only ${pages.length} pages`);
  const sitemap = readFileSync(join(out, 'sitemap.xml'), 'utf8');
  const listed = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, u]) => u.slice(ORIGIN.length));
  assert.deepEqual([...listed].sort(), [...pages].sort());
  for (const name of ['index.html', '404.html', '_headers', 'robots.txt', 'favicon.svg', 'lib/scope.js', 'worlds/keystroke.scope', 'worlds/scope.scope', 'docs/index.html']) {
    assert.ok(existsSync(join(out, name)), `${name} is missing`);
  }
});

test('the documentation passes scope check with no errors', () => {
  const result = execFileSync(process.execPath, [join(root, 'packages/cli/dist/scope.mjs'), 'check', join(root, 'site/docs'), join(root, 'site/worlds')], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  assert.doesNotMatch(result, /error:/);
});

test('no page needs inline script or inline style', () => {
  for (const file of html()) {
    const text = readFileSync(file, 'utf8');
    const where = url(file);
    assert.doesNotMatch(text, /<script(?![^>]*\bsrc=)[^>]*>/i, `${where} has an inline <script>`);
    assert.doesNotMatch(text, /<style[\s>]/i, `${where} has a <style> element`);
    assert.doesNotMatch(text, /\son[a-z]+=["']/i, `${where} has an inline event handler`);
    assert.doesNotMatch(text, /\sstyle=["']/i, `${where} has a style attribute`);
    assert.doesNotMatch(text, /\{\{[A-Z_]+\}\}/, `${where} has an unfilled placeholder`);
  }
});

test('the policy is strict, served for every path, and allows exactly the stylesheets the viewer injects', () => {
  const rules = readHeaders(readFileSync(join(out, '_headers'), 'utf8'));
  const all = rules.find(([pattern]) => pattern === '/*')?.[1];
  assert.ok(all, 'no /* rule');
  const csp = all['Content-Security-Policy'];
  assert.equal(csp, built.csp);
  assert.doesNotMatch(csp, /unsafe-(inline|eval|hashes)/);
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /script-src 'self' https:\/\/static\.cloudflareinsights\.com;/);
  assert.match(csp, /frame-ancestors 'none'/);
  const styles = injectedStyles(readFileSync(join(root, 'dist/scope.iife.js'), 'utf8'));
  assert.ok(styles[0].includes('.scope-viewer'), 'Scope.CSS was not read from the library');
  for (const css of styles) assert.ok(csp.includes(`'sha256-${createHash('sha256').update(css).digest('base64')}'`));
  for (const page of ['index.html', '404.html']) {
    const meta = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(readFileSync(join(out, page), 'utf8'))?.[1];
    assert.equal(meta, csp.replace(/; frame-ancestors [^;]*/, ''), `${page}: the <meta> policy differs from _headers`);
  }
});

// ---------------------------------------------------------------- links

/** Ids a docs page can be linked to: its headings and worlds (the page is rendered from this source). */
const docsSource = (page) => join(root, 'site/docs', relative(join(out, 'docs'), page).replace(/\.html$/, '.scope'));
const anchorsOf = (file) => {
  if (file.startsWith(join(out, 'docs') + sep) && file.endsWith('.html') && existsSync(docsSource(file))) {
    const doc = parse(readFileSync(docsSource(file), 'utf8'));
    return new Set([...doc.blocks.filter((b) => b.t === 'heading').map((b) => b.id), ...doc.worlds.map((w) => w.id)]);
  }
  const text = readFileSync(file, 'utf8');
  return new Set([...text.matchAll(/\sid="([^"]+)"/g)].map(([, id]) => id));
};

function resolveLink(href, fromFile) {
  const [path, hash] = href.split('#');
  let target = path ? (path.startsWith('/') ? join(out, path) : join(dirname(fromFile), path)) : fromFile;
  if (existsSync(target) && statSync(target).isDirectory()) target = join(target, 'index.html');
  if (!existsSync(target)) return `${href}: no such file`;
  if (hash && target.endsWith('.html')) {
    const ids = anchorsOf(target);
    const world = hash.split('/')[0];
    if (!ids.has(hash) && !ids.has(world)) return `${href}: no #${hash} on ${url(target)}`;
    if (hash.includes('/')) {
      const doc = parse(readFileSync(docsSource(target), 'utf8'));
      const w = doc.worlds.find((x) => x.id === world);
      const node = hash.slice(world.length + 1);
      if (node && !w?.nodes.some((n) => n.path === node)) return `${href}: no node ${node} in world ${world}`;
    }
  }
  return null;
}

test('every internal link and asset in the hand-written pages resolves', () => {
  const problems = [];
  for (const file of html()) {
    const text = readFileSync(file, 'utf8');
    for (const [, attr] of text.matchAll(/\s(?:href|src)="([^"]+)"/g)) {
      if (/^(https?:|mailto:|data:)/.test(attr) || attr === "…") continue; // … is the example in prose
      const problem = resolveLink(attr.replace(/\?.*?(?=#|$)/, ''), file);
      if (problem) problems.push(`${url(file)}: ${problem}`);
    }
  }
  assert.deepEqual(problems, []);
});

test('every link written in the documentation resolves, including #headings and #world/node', () => {
  const problems = [];
  const docs = join(root, 'site/docs');
  const inlines = (list) => (list ?? []).flatMap((i) => [i, ...inlines(i.c)]);
  const blockInlines = (b) => [
    ...(b.c ?? []),
    ...(b.caption && Array.isArray(b.caption) ? b.caption : []),
    ...(b.summary ?? []),
    ...(b.items ?? []).flatMap((it) => [...(it.c ?? []), ...(it.term ?? []), ...(it.defs ?? []).flat(), ...(it.sub ?? []).flatMap(blockInlines), ...(it.blocks ?? []).flatMap(blockInlines)]),
    ...(b.blocks ?? []).flatMap(blockInlines),
    ...(b.head ?? []).flat(),
    ...(b.rows ?? []).flat(2),
  ];
  for (const src of walk(docs).filter((f) => f.endsWith('.scope'))) {
    const doc = parse(readFileSync(src, 'utf8'));
    const page = join(out, 'docs', relative(docs, src).replace(/\.scope$/, '.html'));
    for (const link of doc.blocks.flatMap(blockInlines).flatMap((i) => inlines([i])).filter((i) => i.t === 'link')) {
      const href = link.href;
      if (/^(https?:|mailto:|tel:)/.test(href)) continue;
      const problem = resolveLink(href.replace(/\.scope(?=#|$)/, '.html'), page);
      if (problem) problems.push(`${relative(root, src)}: ${problem}`);
    }
  }
  assert.deepEqual(problems, []);
});

// ---------------------------------------------------------------- the landing page's claims

test('the dive only visits nodes that exist in the map of this repository, each inside the last', () => {
  const world = parse(readFileSync(join(out, 'worlds/scope.scope'), 'utf8')).worlds[0];
  assert.deepEqual(world.diagnostics.filter((d) => d.severity === 'error'), []);
  const stops = [...readFileSync(join(out, 'index.html'), 'utf8').matchAll(/data-path="([^"]+)"/g)].map(([, p]) => p);
  assert.ok(stops.length >= 4);
  stops.forEach((path, i) => {
    assert.ok(world.nodes.some((n) => n.path === path), `the dive visits ${path}, which is not in the map`);
    if (i) assert.ok(path.startsWith(`${stops[i - 1]}.`), `${path} is not inside ${stops[i - 1]}`);
  });
});

test('the published map holds no path from the machine that built it', () => {
  const text = readFileSync(join(out, 'worlds/scope.scope'), 'utf8');
  assert.ok(!text.includes(root), 'the repository path is in the map');
  assert.doesNotMatch(text, /\/(Users|home)\//);
});

test('the example document parses, and its links into the diagram resolve', () => {
  const text = readFileSync(join(root, 'site/worlds/keystroke.scope'), 'utf8');
  const doc = parse(text);
  assert.deepEqual([...doc.diagnostics, ...doc.worlds.flatMap((w) => w.diagnostics)].filter((d) => d.severity === 'error'), []);
  const refs = [...text.matchAll(/\[\[([\w.]+)\|/g)].map(([, r]) => r);
  assert.ok(refs.length >= 4);
  for (const ref of refs) assert.ok(doc.worlds[0].nodes.some((n) => n.path === ref), `${ref} is not in the diagram`);
});

test('the size the landing page states is the size of the library it ships', async () => {
  const { gzipSync } = await import('node:zlib');
  const lib = readFileSync(join(out, 'lib/scope.js'));
  const kb = String(Math.round(gzipSync(lib, { level: 9 }).length / 1024));
  assert.match(readFileSync(join(out, 'index.html'), 'utf8'), new RegExp(`${kb} KB gzipped`));
});

test('the Workers config serves site-dist with the 404 page on the custom domain', () => {
  const config = JSON.parse(readFileSync(join(root, 'wrangler.jsonc'), 'utf8').replace(/^\s*\/\/.*$/gm, ''));
  assert.equal(config.name, 'scope');
  assert.deepEqual(config.assets, { directory: './site-dist', not_found_handling: '404-page' });
  assert.deepEqual(config.routes, [{ pattern: 'scope.vrnrn.com', custom_domain: true }]);
  assert.match(config.compatibility_date, /^\d{4}-\d{2}-\d{2}$/);
});

test('the docs carry the brand bar back to the landing page', () => {
  for (const file of html().filter((f) => f.includes(`${sep}docs${sep}`))) {
    const text = readFileSync(file, 'utf8');
    assert.match(text, /class="brand-home" href="\/"/, `${url(file)} has no link home`);
    assert.match(text, /href="\/docs-brand\.css"/);
  }
  assert.equal(posix.basename('/docs/'), 'docs');
});
