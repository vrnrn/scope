import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { parse } from '@scope/core';
import { starterDocument } from '../src/init.ts';
import { serveSite } from '../src/serve.ts';
import { loadSite, outPath, resolveSiteHref, searchIndex, siteScript } from '../src/site.ts';

const MAIN = join(import.meta.dirname, '../src/main.ts');

function files(map: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'scope-site-'));
  for (const [p, text] of Object.entries(map)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), text);
  }
  return dir;
}

const SITE = {
  'README.scope': '---\ntitle: Handbook\n---\n# Handbook\n\nStart with [setup](guides/setup.scope#install) or [the map](arch/system.scope).\n',
  'guides/setup.scope': '---\norder: 1\n---\n# Setting up\n\n## Install\n\nRun it.\n\n## Configure\n\nBack to [home](../README.scope). See [deploy](deploy.scope) and [missing](nope.scope).\n',
  'guides/deploy.scope': '---\ntitle: Deploying\norder: 2\n---\n## Steps\n',
  'guides/faq.scope': '# FAQ\n',
  'guides/index.scope': '# Guides\n\nAll the guides.\n',
  'arch/system.scope':
    '---\ntitle: System map\ndescription: The whole thing.\n---\n::: Platform {id: plat}\nservice api "API"\n  > Serves requests over HTTPS.\n  fn handle(req: Request): Response\n    > Routes one request to a handler.\n  db @ ./db.scope\n:::\n',
  'arch/db.scope': '::: DB\nstore pg "Postgres"\n  > Primary database.\n:::\n',
  'arch/diagram.png': 'PNG',
  'node_modules/x/ignored.scope': '# ignored\n',
  '.hidden/ignored.scope': '# ignored\n',
};

test('resolveSiteHref maps .scope links to relative .html paths and leaves others alone', () => {
  const pages = { 'README.scope': 'index.html', 'a.scope': 'a.html', 'guides/b.scope': 'guides/b.html', 'guides/deep/c.scope': 'guides/deep/c.html' };
  const r = (href: string, from: string) => resolveSiteHref(href, from, pages);
  assert.equal(r('a.scope', 'README.scope'), 'a.html');
  assert.equal(r('guides/b.scope#install', 'README.scope'), 'guides/b.html#install');
  assert.equal(r('guides/b.scope#relay/data.pg', 'a.scope'), 'guides/b.html#relay/data.pg');
  assert.equal(r('../README.scope', 'guides/b.scope'), '../index.html');
  assert.equal(r('../a.scope#x', 'guides/deep/c.scope'), '../a.html#x');
  assert.equal(r('../../a.scope', 'guides/deep/c.scope'), '../../a.html');
  assert.equal(r('deep/c.scope', 'guides/b.scope'), 'deep/c.html');
  assert.equal(r('./b.scope', 'guides/b.scope'), 'b.html');
  assert.equal(r('/guides/b.scope', 'guides/deep/c.scope'), '../b.html', 'leading / is the site root');
  assert.equal(r('unknown.scope', 'guides/b.scope'), 'unknown.html', 'unknown pages still get .html');
  assert.equal(r('my%20page.scope', 'a.scope'), 'my%20page.html');
  for (const keep of ['https://x.dev/a.scope', 'mailto:a@b.c', '#heading', 'image.png', 'notes.md', '//cdn/x.scope'])
    assert.equal(r(keep, 'guides/b.scope'), keep);
  assert.equal(outPath('README.scope'), 'index.html');
  assert.equal(outPath('index.scope'), 'index.html');
  assert.equal(outPath('guides/index.scope'), 'guides/index.html');
});

test('site.js carries a working copy of the resolver', () => {
  const dir = files(SITE);
  try {
    const site = loadSite(dir);
    // run the serialised resolver outside of the module it was written in
    const js = siteScript(site);
    const fn = /const resolveSiteHref = \(([\s\S]*?)\);\n\(function siteClient/.exec(js);
    assert.ok(fn, 'resolver is embedded');
    const resolve = runInNewContext(`(${fn[1]})`) as typeof resolveSiteHref;
    assert.equal(resolve('../README.scope#top', 'guides/setup.scope', { 'README.scope': 'index.html' }), '../index.html#top');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('navigation: home first, top level, then folders; index pages lead, then order, then title', () => {
  const dir = files(SITE);
  try {
    const site = loadSite(dir);
    assert.equal(site.title, 'Handbook');
    assert.equal(site.home.src, 'README.scope');
    assert.equal(site.home.out, 'index.html');
    assert.deepEqual(
      site.groups.map((g) => [g.title, g.pages.map((p) => p.src)]),
      [
        ['Arch', ['arch/system.scope']],
        ['Guides', ['guides/index.scope', 'guides/setup.scope', 'guides/deploy.scope', 'guides/faq.scope']],
      ],
    );
    assert.deepEqual(
      site.pages.map((p) => p.title),
      ['Handbook', 'System map', 'Guides', 'Setting up', 'Deploying', 'FAQ', 'DB'],
      'titles: front matter, else first H1, else first world title, else the file name; unlisted pages last',
    );
    const db = site.pages.find((p) => p.src === 'arch/db.scope')!;
    assert.deepEqual([db.fragment, db.nav, db.search], [true, false, false], 'a mounted file without a title is a fragment');
    assert.ok(!site.pages.some((p) => p.src.includes('ignored')), 'node_modules and dot-folders are skipped');
    assert.deepEqual(site.assets, ['arch/diagram.png']);
    // a broken link is a warning on the page that has it
    const setup = site.pages.find((p) => p.src === 'guides/setup.scope')!;
    assert.deepEqual(
      setup.reports.map((r) => [r.line, r.severity, r.message]),
      [[12, 'warning', 'Link to a missing page "nope.scope"']],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('search index: page titles, headings and every node (mounts expanded) with deep-link targets', () => {
  const dir = files(SITE);
  try {
    const idx = searchIndex(loadSite(dir));
    const setup = idx.pages.find((p) => p.url === 'guides/setup.html')!;
    assert.deepEqual(setup.headings, [
      { id: 'install', text: 'Install' },
      { id: 'configure', text: 'Configure' },
    ]);
    const sys = idx.pages.find((p) => p.url === 'arch/system.html')!;
    assert.equal(sys.title, 'System map');
    assert.equal(sys.description, 'The whole thing.');
    assert.equal(sys.worlds[0].id, 'plat');
    assert.deepEqual(sys.worlds[0].nodes, [
      { path: 'api', label: 'API', kind: 'service', note: 'Serves requests over HTTPS.' },
      { path: 'api.handle', label: 'handle', kind: 'fn', note: 'Routes one request to a handler.' },
      { path: 'api.db', label: 'db', kind: 'box' },
      { path: 'api.db.pg', label: 'Postgres', kind: 'store', note: 'Primary database.' },
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('build <dir>: one page per document, shared scope.js/site.js, search index, assets, generated landing page', () => {
  const dir = files(SITE);
  try {
    const r = spawnSync(process.execPath, [MAIN, 'build', '.', '-o', 'out'], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /built 7 pages \(\+ 1 asset\) into out\/ — \d+ KB in \d+ ms — 0 errors, 1 warning/);
    for (const f of ['index.html', 'guides/setup.html', 'guides/index.html', 'arch/system.html', 'scope.js', 'site.js', 'search-index.js', 'arch/diagram.png'])
      assert.ok(existsSync(join(dir, 'out', f)), f);
    const page = readFileSync(join(dir, 'out/guides/setup.html'), 'utf8');
    // shared scripts carry a content hash, so browsers never keep a stale copy after a rebuild
    const hash = (f: string) => createHash('sha256').update(readFileSync(join(dir, 'out', f))).digest('hex').slice(0, 8);
    assert.ok(page.includes(`<script src="../scope.js?v=${hash('scope.js')}"></script>`), 'scope.js?v=hash');
    assert.ok(page.includes(`<script src="../site.js?v=${hash('site.js')}"></script>`), 'site.js?v=hash');
    assert.ok(readFileSync(join(dir, 'out/site.js'), 'utf8').includes(`"search":"search-index.js?v=${hash('search-index.js')}"`), 'search-index.js?v=hash');
    assert.match(page, /<a href="\.\.\/guides\/setup\.html" aria-current="page">Setting up<\/a>/);
    assert.match(page, /<a class="site-title" href="\.\.\/index\.html">Handbook<\/a>/);
    assert.match(page, /<title>Setting up · Handbook<\/title>/);
    assert.match(page, /resolveHref: ScopeSite\.resolveHref/);
    assert.ok(page.length < 40_000, 'the viewer is not inlined into each page');
    assert.match(page, /class="prev"[^>]*><small>Previous<\/small>Guides</);
    const db = readFileSync(join(dir, 'out/arch/system.html'), 'utf8');
    assert.ok(db.includes('store pg'), 'mounts are expanded into the page');

    // no README/index: a landing page is generated
    rmSync(join(dir, 'README.scope'));
    const r2 = spawnSync(process.execPath, [MAIN, 'build', '.', '-o', 'out2', '--title', 'Docs'], { cwd: dir, encoding: 'utf8' });
    assert.equal(r2.status, 0, r2.stderr);
    assert.match(r2.stdout, /\+ generated index/);
    const home = readFileSync(join(dir, 'out2/index.html'), 'utf8');
    assert.match(home, /<title>Docs<\/title>/);
    assert.match(home, /<a class="landing-card" href="arch\/system\.html">/);
    assert.match(home, /The whole thing\./);
    assert.match(home, /<span>1 diagram<\/span><span>4 nodes<\/span>/, 'mounted nodes are counted');
    assert.ok(!home.includes('arch/db.html'), 'fragments are not listed');
    assert.ok(!home.includes('scope.js'), 'the landing page does not load the viewer');
    assert.ok(!existsSync(join(dir, 'out2/out')), 'earlier output is not rebuilt as input');

    const bad = spawnSync(process.execPath, [MAIN, 'build', '.', '-o', '.'], { cwd: dir, encoding: 'utf8' });
    assert.equal(bad.status, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('nav: false and search: false; fragments; status badges on the landing page', () => {
  const dir = files({
    'a.scope': '---\ntitle: Alpha\nstatus: accepted\ndescription: First.\n---\n::: A\nx\n  part @ ./parts/p.scope\n:::\n',
    'b.scope': '---\ntitle: Beta\nnav: false\n---\n# Beta\n',
    'c.scope': '---\ntitle: Gamma\nsearch: false\n---\n# Gamma\n',
    'parts/p.scope': '::: P\ninner\n:::\n',
    'parts/q.scope': '---\nnav: true\n---\n::: Q\nq\n:::\n',
    'shared.scope': '---\ntitle: Shared world\n---\n::: S\ns\n:::\n',
    'd.scope': '::: D\nd @ ./shared.scope\nq @ ./parts/q.scope\n:::\n',
  });
  try {
    const site = loadSite(dir);
    const by = (src: string) => site.pages.find((p) => p.src === src)!;
    const listed = site.groups.flatMap((g) => g.pages.map((p) => p.src));
    assert.ok(!listed.includes('b.scope'), 'nav: false leaves the sidebar');
    assert.ok(!listed.includes('parts/p.scope'), 'a fragment leaves the sidebar');
    assert.ok(listed.includes('shared.scope'), 'a mounted file with a title is a page of its own');
    assert.ok(listed.includes('parts/q.scope'), 'nav: true lists a fragment');
    assert.deepEqual([by('parts/p.scope').fragment, by('shared.scope').fragment, by('parts/q.scope').fragment], [true, false, true]);
    const urls = searchIndex(site).pages.map((p) => p.url);
    assert.ok(urls.includes('b.html'), 'nav: false pages stay searchable');
    assert.ok(!urls.includes('c.html'), 'search: false leaves the index');
    assert.ok(!urls.includes('parts/p.html'), 'fragments are searched through the pages that mount them');
    const r = spawnSync(process.execPath, [MAIN, 'build', '.', '-o', 'out'], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(existsSync(join(dir, 'out/b.html')) && existsSync(join(dir, 'out/parts/p.html')), 'unlisted pages are still built');
    assert.ok(!readFileSync(join(dir, 'out/b.html'), 'utf8').includes('<nav class="site-pager"'), 'unlisted pages have no previous/next links');
    const home = readFileSync(join(dir, 'out/index.html'), 'utf8');
    assert.match(home, /<span class="landing-status" data-tone="green">accepted<\/span>/);
    assert.ok(!home.includes('href="b.html"'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('check <dir> checks every document under it', () => {
  const dir = files({ 'a.scope': '::: A\nx -> y\n:::\n', 'sub/b.scope': '::: B\nb\n:::\n' });
  try {
    const r = spawnSync(process.execPath, [MAIN, 'check', '.'], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 1);
    assert.match(r.stdout, /^a\.scope:2: error:/);
    assert.match(r.stderr, /2 files checked/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('serve <dir>: pages, shared scripts, assets; edits push the new source or reload on nav changes', async () => {
  const dir = files(SITE);
  const s = await serveSite(dir, { port: 0, host: '127.0.0.1', log: () => {} });
  try {
    const get = (p: string) => fetch(new URL(p, s.url));
    const home = await (await get('/')).text();
    assert.match(home, /<title>Handbook<\/title>/);
    assert.match(home, /new EventSource\('\/__scope\/events\?page='/);
    assert.equal((await get('/guides/setup.html')).status, 200);
    assert.equal((await get('/guides/setup')).status, 200, 'extension-less URLs work');
    assert.match(await (await get('/search-index.js')).text(), /^window\.SCOPE_SEARCH = /);
    const js = await get('/scope.js?v=0123abcd');
    assert.equal(js.headers.get('cache-control'), 'no-cache');
    assert.match(await js.text(), /Scope/);
    assert.match(home, /<script src="site\.js\?v=[0-9a-f]{8}"><\/script>/);
    assert.equal(await (await get('/arch/diagram.png')).text(), 'PNG');
    assert.equal((await get('/../../etc/passwd')).status, 404);
    assert.equal((await get('/arch/db.scope')).status, 404, 'sources are not served');

    const res = await get('/__scope/events?page=guides%2Fsetup.scope');
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
    let buf = '';
    const next = async (): Promise<string> => {
      for (;;) {
        const m = /event: (\w+)\ndata: (.*)\n\n/.exec(buf);
        if (m) {
          buf = buf.slice(m.index + m[0].length);
          return m[1] === 'source' ? JSON.parse(m[2]).src : m[1];
        }
        buf += (await reader.read()).value;
      }
    };
    await new Promise((r) => setTimeout(r, 150));
    writeFileSync(join(dir, 'guides/setup.scope'), '---\norder: 1\n---\n# Setting up\n\nChanged.\n');
    assert.match(await next(), /Changed\./);
    writeFileSync(join(dir, 'guides/new.scope'), '# A new page\n');
    assert.equal(await next(), 'reload');
    assert.ok(s.site().pages.some((p) => p.title === 'A new page'));
    await reader.cancel();
  } finally {
    await s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('init: the starter document parses without problems and uses the v0.2 features', () => {
  const src = starterDocument('2026-01-01');
  const doc = parse(src);
  assert.deepEqual(doc.diagnostics, []);
  assert.equal(doc.meta.title, 'Bookshelf — architecture');
  assert.equal(doc.meta.date, '2026-01-01');
  const w = doc.worlds[0];
  const depth = Math.max(...w.nodes.map((n) => n.depth));
  assert.ok(depth >= 4, 'at least four levels deep');
  assert.ok(w.nodes.some((n) => n.attrs.status === 'planned'));
  assert.ok(w.nodes.some((n) => n.attrs.src));
  assert.ok(w.nodes.some((n) => n.signature && n.noteText));
  assert.ok(w.tours[0].steps.some((s) => s.to >= 0), 'a tour step that is an edge');
  assert.ok(new Set(w.edges.map((e) => e.arrow)).size >= 3, 'several edge kinds');
  assert.ok(src.includes('![[shelf/'), 'an embedded view');
  assert.ok(/^(Note|Tip|Important|Warning|Danger|Decision): /m.test(src), 'a callout');

  const dir = mkdtempSync(join(tmpdir(), 'scope-init-'));
  try {
    const r = spawnSync(process.execPath, [MAIN, 'init'], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /wrote architecture\.scope/);
    assert.match(r.stdout, /scope serve architecture\.scope/);
    const again = spawnSync(process.execPath, [MAIN, 'init'], { cwd: dir, encoding: 'utf8' });
    assert.equal(again.status, 2);
    assert.match(again.stderr, /already exists; pass --force/);
    assert.equal(spawnSync(process.execPath, [MAIN, 'init', '--force'], { cwd: dir }).status, 0);
    assert.equal(spawnSync(process.execPath, [MAIN, 'init', 'docs/design'], { cwd: dir }).status, 0);
    assert.ok(existsSync(join(dir, 'docs/design.scope')));
    const check = spawnSync(process.execPath, [MAIN, 'check', 'architecture.scope'], { cwd: dir, encoding: 'utf8' });
    assert.equal(check.status, 0, check.stdout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
