// `scope build <dir>`: a folder of .scope documents becomes a static site — one page per document, a navigation
// sidebar, site-wide search over pages, headings and diagram nodes, and cross-page links rewritten to .html.
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { parse, type ScopeDoc } from '@scope/core';
import { checkExpanded, type Report } from './check.ts';
import { documentTitle, escapeHtml, scriptCode, scriptString } from './html.ts';
import { expandMounts, sourceOf } from './mount.ts';
import { resolveSiteHref, siteClient, type ClientConfig, type SearchIndex } from './site-client.ts';
import { viewerSource } from './viewer.ts';

export { resolveSiteHref } from './site-client.ts';

export type SitePage = {
  /** Absolute path of the document; empty for the generated landing page. */
  file: string;
  /** Source path relative to the site root, with `/`: `guides/setup.scope`. */
  src: string;
  /** Output path relative to the site root: `guides/setup.html`. */
  out: string;
  title: string;
  description: string;
  /** Front matter `order`; pages without one sort after those with one. */
  order: number;
  /** Front matter `status` (a badge on the landing page), else `''`. */
  status: string;
  /**
   * Listed in the navigation sidebar, the previous/next links and the generated landing page. False with front
   * matter `nav: false`, and for fragments (see `fragment`) unless they say `nav: true`.
   */
  nav: boolean;
  /** Indexed for site search. False with `search: false`, and for fragments unless they say `search: true`. */
  search: boolean;
  /**
   * Only mounted (`@ path`) by other pages of the site and has no front matter `title`: a piece of a bigger page.
   * Still built, so links to it keep working, but kept out of navigation and search by default.
   */
  fragment: boolean;
  /** Worlds (diagrams) on the page and their nodes, mounts included. */
  stats: { diagrams: number; nodes: number };
  /** Folder relative to the site root (`''` for the top level). */
  group: string;
  /** Mounts expanded: what the page renders. */
  source: string;
  doc: ScopeDoc;
  reports: Report[];
  /** Every file this page reads (itself and its mounts). */
  files: string[];
  generated?: boolean;
};

export type NavGroup = { dir: string; title: string; pages: SitePage[] };

export type Site = {
  root: string;
  title: string;
  /** In navigation order; the home page first. */
  pages: SitePage[];
  groups: NavGroup[];
  home: SitePage;
  /** Images and other files that pages may reference, relative to the root. */
  assets: string[];
};

export type SiteOptions = {
  /** Site name shown at the top of the navigation (default: the home page's title). */
  title?: string;
  /** Absolute paths to leave out while scanning (the output folder). */
  exclude?: string[];
};

const HOME_NAMES = ['index.scope', 'readme.scope'];
const ASSET = /\.(png|jpe?g|gif|svg|webp|avif|ico|pdf|mp4|webm)$/i;

const posix = (p: string) => p.split(sep).join('/');

/** Every `.scope` file and asset under `root`, skipping dot-folders, node_modules and `exclude`. */
export function scanSite(root: string, exclude: string[] = []): { scope: string[]; assets: string[] } {
  const scope: string[] = [];
  const assets: string[] = [];
  const skip = new Set(exclude.map((p) => resolve(p)));
  const walk = (dir: string) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      const abs = join(dir, e.name);
      if (skip.has(abs)) continue;
      if (e.isDirectory()) {
        if (!isBuiltSite(abs)) walk(abs);
      }
      else if (e.name.endsWith('.scope')) scope.push(posix(relative(root, abs)));
      else if (ASSET.test(e.name)) assets.push(posix(relative(root, abs)));
    }
  };
  walk(resolve(root));
  return { scope, assets };
}

/** An earlier `scope build` output: never read back in as input. */
const isBuiltSite = (dir: string) => exists(join(dir, 'site.js')) && exists(join(dir, 'search-index.js')) && exists(join(dir, 'scope.js'));

const isHome = (src: string) => HOME_NAMES.includes(src.toLowerCase());

/** `guides/setup.scope` → `guides/setup.html`; a top-level README/index becomes `index.html`. */
export function outPath(src: string): string {
  return isHome(src) ? 'index.html' : src.replace(/\.scope$/i, '.html');
}

const prettify = (dir: string) =>
  dir
    .split('/')
    .map((s) => s.replace(/^\d+[-_. ]+/, '').replace(/[-_]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase()))
    .join(' / ');

/** Load one page: expand its mounts, parse it and collect its diagnostics. */
export function loadPage(root: string, src: string): SitePage {
  const file = join(root, src);
  const expanded = expandMounts(file);
  const source = sourceOf(expanded);
  const doc = parse(source);
  const order = Number(doc.meta.order);
  return {
    file,
    src,
    out: outPath(src),
    title: documentTitle(source, doc.worlds[0]?.title || prettify(basename(src, '.scope'))),
    description: doc.meta.description ?? '',
    order: doc.meta.order !== undefined && Number.isFinite(order) ? order : Infinity,
    status: doc.meta.status ?? '',
    nav: flag(doc.meta.nav) ?? true,
    search: flag(doc.meta.search) ?? true,
    fragment: false,
    stats: { diagrams: doc.worlds.length, nodes: doc.worlds.reduce((n, w) => n + w.nodes.length - 1, 0) },
    group: src.includes('/') ? src.slice(0, src.lastIndexOf('/')) : '',
    source,
    doc,
    reports: [...checkExpanded(expanded), ...linkReports(source, expanded.lines)],
    files: expanded.files,
  };
}

/** `true`/`yes`/`on` → true, `false`/`no`/`off` → false, anything else (or missing) → undefined. */
function flag(v: string | undefined): boolean | undefined {
  const t = v?.trim().toLowerCase();
  return t === 'true' || t === 'yes' || t === 'on' ? true : t === 'false' || t === 'no' || t === 'off' ? false : undefined;
}

/**
 * Mark fragments: files that another page of the site mounts with `@ path` and that have no front matter `title`.
 * They leave the navigation and search unless their front matter says `nav: true` / `search: true`.
 */
export function markFragments(pages: SitePage[]): void {
  const mounted = new Set(pages.flatMap((p) => p.files.filter((f) => f !== p.file)));
  for (const p of pages) {
    if (!mounted.has(p.file) || p.doc.meta.title !== undefined) continue;
    p.fragment = true;
    p.nav = flag(p.doc.meta.nav) ?? false;
    p.search = flag(p.doc.meta.search) ?? false;
  }
}

/** Folder index pages lead their group; then front matter `order`, then title. */
export function sortPages(pages: SitePage[]): SitePage[] {
  const lead = (p: SitePage) => (/^(index|readme)\.scope$/i.test(basename(p.src)) ? 0 : 1);
  return [...pages].sort((a, b) => lead(a) - lead(b) || a.order - b.order || a.title.localeCompare(b.title, 'en', { numeric: true }) || a.src.localeCompare(b.src));
}

/** Pages grouped by folder: the top level first, then folders alphabetically. */
export function navGroups(pages: SitePage[]): NavGroup[] {
  const byDir = new Map<string, SitePage[]>();
  for (const p of pages) byDir.set(p.group, [...(byDir.get(p.group) ?? []), p]);
  const dirs = [...byDir.keys()].sort((a, b) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b, 'en', { numeric: true })));
  return dirs.map((dir) => {
    const list = sortPages(byDir.get(dir)!);
    const index = list.find((p) => /^(index|readme)\.scope$/i.test(basename(p.src)));
    return { dir, title: dir && index ? index.title : prettify(dir), pages: list };
  });
}

/** Build the site model from a folder. Never throws for document problems; they are in `reports`. */
export function loadSite(rootDir: string, opts: SiteOptions = {}): Site {
  const root = resolve(rootDir);
  const { scope, assets } = scanSite(root, opts.exclude);
  const pages = scope.map((src) => loadPage(root, src));
  markFragments(pages);
  let home = pages.find((p) => p.src.toLowerCase() === 'index.scope') ?? pages.find((p) => p.src.toLowerCase() === 'readme.scope');
  // Only one page can be index.html: a README next to an index.scope keeps its own name.
  for (const p of pages) if (p !== home && p.out === 'index.html') p.out = p.src.replace(/\.scope$/i, '.html');
  const title = opts.title ?? home?.title ?? prettify(basename(root));
  const groups = navGroups(pages.filter((p) => p !== home && p.nav));
  if (!home) home = landingPage(title, groups);
  const listed = [home, ...groups.flatMap((g) => g.pages)];
  // Unlisted pages (nav: false, fragments) are still built; they come last and have no previous/next links.
  const ordered = [...listed, ...sortPages(pages.filter((p) => p !== home && !p.nav))];
  return { root, title, pages: ordered, groups, home, assets };
}

/** Home, then every page listed in the navigation, in order: the previous/next sequence. */
const listedPages = (site: Site) => [site.home, ...site.groups.flatMap((g) => g.pages)];

/**
 * The generated home page when the folder has no index.scope / README.scope: the site title, a one-line summary
 * and a card per listed page (title, description, status, diagram and node counts), grouped by folder. It is
 * plain HTML (see `landingHtml`); `source` holds that HTML so the dev server notices when it changes.
 */
function landingPage(title: string, groups: NavGroup[]): SitePage {
  const page: SitePage = {
    file: '', src: 'index.scope', out: 'index.html', title, description: '', order: -Infinity, status: '', nav: true, search: true,
    fragment: false, stats: { diagrams: 0, nodes: 0 }, group: '', source: '', doc: parse(''), reports: [], files: [], generated: true,
  };
  page.source = landingHtml(title, groups, '');
  return page;
}

/** Status words and the tone of their badge; anything else is blue. Matches the document header's badge. */
const STATUS_TONE: Record<string, string> = Object.fromEntries([
  ...['draft', 'wip', 'idea'].map((s) => [s, 'neutral']),
  ...['proposed', 'proposal', 'review', 'in review', 'rfc', 'discussion'].map((s) => [s, 'amber']),
  ...['accepted', 'approved', 'final', 'published', 'stable', 'current', 'implemented', 'done'].map((s) => [s, 'green']),
  ...['deprecated', 'superseded', 'rejected', 'obsolete', 'archived'].map((s) => [s, 'red']),
]);

const count = (n: number, one: string, many = one + 's') => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/** `code` in a (plain text, already escaped) description becomes <code>. */
const codeSpans = (html: string) => html.replace(/`([^`]+)`/g, '<code>$1</code>');

function landingHtml(title: string, groups: NavGroup[], root: string): string {
  const pages = groups.flatMap((g) => g.pages);
  const diagrams = pages.reduce((n, p) => n + p.stats.diagrams, 0);
  const nodes = pages.reduce((n, p) => n + p.stats.nodes, 0);
  const summary = pages.length
    ? [count(pages.length, 'page'), diagrams ? count(diagrams, 'diagram') : '', nodes ? count(nodes, 'node') : ''].filter(Boolean).join(' · ')
    : 'No pages yet. Add a .scope file to this folder and it appears here.';
  const card = (p: SitePage) => {
    const meta = [p.stats.diagrams ? count(p.stats.diagrams, 'diagram') : '', p.stats.nodes ? count(p.stats.nodes, 'node') : ''].filter(Boolean);
    const status = p.status
      ? `<span class="landing-status" data-tone="${STATUS_TONE[p.status.toLowerCase()] ?? 'blue'}">${escapeHtml(p.status)}</span>`
      : '';
    return `<a class="landing-card" href="${escapeHtml(root + encodeURI(p.out))}">
  <span class="landing-card-top"><span class="landing-card-title">${escapeHtml(p.title)}</span>${status}</span>
  ${p.description ? `<span class="landing-card-desc">${codeSpans(escapeHtml(p.description))}</span>` : ''}
  <span class="landing-card-meta">${meta.map((m) => `<span>${m}</span>`).join('')}<span class="landing-card-path">${escapeHtml(p.src)}</span></span>
</a>`;
  };
  const sections = groups
    .filter((g) => g.pages.length)
    .map((g) => {
      const head = g.dir ? `<h2 class="landing-group-title">${escapeHtml(g.title)}<span>${count(g.pages.length, 'page')}</span></h2>` : '';
      return `<section class="landing-group">${head}<div class="landing-grid">${g.pages.map(card).join('\n')}</div></section>`;
    });
  return `<div class="site-landing">
<header class="landing-hero"><h1>${escapeHtml(title)}</h1><p>${escapeHtml(summary)}</p></header>
${sections.join('\n')}
</div>`;
}

// ------------------------------------------------------------------ links

const LINK = /\]\(\s*([^)\s]+?\.scope)(?:#[^)\s]*)?(?:\s+"[^"]*")?\s*\)/g;

/** Warnings for links to .scope files that do not exist. */
function linkReports(source: string, lines: { file: string; line: number }[]): Report[] {
  const out: Report[] = [];
  source.split('\n').forEach((text, i) => {
    for (const m of text.matchAll(LINK)) {
      const href = m[1];
      if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(href)) continue;
      const at = lines[i];
      if (!at) continue;
      let path = href;
      try {
        path = decodeURI(href);
      } catch {
        // keep as written
      }
      if (path.startsWith('/') || exists(resolve(dirname(at.file), path))) continue; // site-root links are not checked
      out.push({ file: at.file, line: at.line, severity: 'warning', message: `Link to a missing page "${href}"` });
    }
  });
  return out;
}

function exists(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------ search index

const excerpt = (s: string, max = 160) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, t.lastIndexOf(' ', max - 1) > max / 2 ? t.lastIndexOf(' ', max - 1) : max - 1) + '…' : t;
};

/** Headings, worlds and diagram nodes of every page. URLs are relative to the site root. */
export function searchIndex(site: Site): SearchIndex {
  return {
    pages: site.pages.filter((p) => p.search && !p.generated).map((p) => ({
      url: p.out,
      title: p.title,
      ...(p.description ? { description: p.description } : {}),
      headings: p.doc.blocks.flatMap((b) => (b.t === 'heading' && b.level > 1 ? [{ id: b.id, text: headingText(b) }] : [])),
      worlds: p.doc.worlds.map((w) => ({
        id: w.id,
        title: w.title,
        nodes: w.nodes.slice(1).map((n) => ({ path: n.path, label: n.label, kind: n.kind, ...(n.noteText ? { note: excerpt(n.noteText) } : {}) })),
      })),
    })),
  };
}

function headingText(b: ScopeDoc['blocks'][number]): string {
  if (b.t !== 'heading') return '';
  const walk = (c: unknown[]): string =>
    c
      .map((x) => {
        const i = x as { v?: string; c?: unknown[]; text?: string | null; path?: string; alt?: string };
        return i.c ? walk(i.c) : (i.v ?? i.text ?? i.alt ?? i.path ?? '');
      })
      .join('');
  return walk(b.c);
}

// ------------------------------------------------------------------ pages

/** First 8 hex digits of the SHA-256 of `text`: the `?v=` cache buster of a site script. */
export const contentHash = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 8);

type Scripts = { scope: string; site: string; search: string; v: { scope: string; site: string; search: string } };
const scriptCache = new WeakMap<Site, Scripts>();

/**
 * The three shared scripts of a site and their content hashes. Pages refer to them as `scope.js?v=<hash>` so a
 * browser never keeps a stale copy after a rebuild. Computed once per site model.
 */
export function siteScripts(site: Site): Scripts {
  let s = scriptCache.get(site);
  if (s) return s;
  const scope = viewerSource();
  const search = searchScript(site);
  const v = { scope: contentHash(scope), search: contentHash(search), site: '' };
  const siteJs = siteScriptWith(site, `search-index.js?v=${v.search}`);
  v.site = contentHash(siteJs);
  s = { scope, site: siteJs, search, v };
  scriptCache.set(site, s);
  return s;
}

/** site.js: the page map, the href resolver and the navigation/search client. */
export function siteScript(site: Site): string {
  return siteScripts(site).site;
}

function siteScriptWith(site: Site, search: string): string {
  const cfg: ClientConfig = { pages: Object.fromEntries(site.pages.map((p) => [p.src, p.out])), search };
  return `// Generated by scope build. Navigation, search and cross-page links.
(function () {
const resolveSiteHref = (${resolveSiteHref.toString()});
(${siteClient.toString()})(${JSON.stringify(cfg)}, resolveSiteHref);
})();
`;
}

export const searchScript = (site: Site) => `window.SCOPE_SEARCH = ${scriptCode(JSON.stringify(searchIndex(site)))};\n`;

export type PageRenderOptions = { live?: boolean };

const rootOf = (out: string) => '../'.repeat(out.split('/').length - 1);

/** Prefix every href in navigation markup with the way back to the site root. */
function navHtml(site: Site, current: SitePage, root: string): string {
  const link = (p: SitePage) =>
    `<li><a href="${escapeHtml(root + encodeURI(p.out))}"${p === current ? ' aria-current="page"' : ''}>${escapeHtml(p.title)}</a></li>`;
  const parts: string[] = [];
  for (const g of site.groups) {
    const items = g.pages.map(link).join('');
    parts.push(g.dir ? `<div class="site-group"><div class="site-group-title">${escapeHtml(g.title)}</div><ul>${items}</ul></div>` : `<ul>${items}</ul>`);
  }
  return parts.join('\n');
}

function pager(site: Site, page: SitePage, root: string): string {
  const seq = listedPages(site);
  const i = seq.indexOf(page);
  if (i < 0) return '';
  const prev = i > 0 ? seq[i - 1] : null;
  const next = i < seq.length - 1 ? seq[i + 1] : null;
  if (!prev && !next) return '';
  const a = (p: SitePage | null, cls: string, label: string) =>
    p ? `<a class="${cls}" href="${escapeHtml(root + encodeURI(p.out))}"><small>${label}</small>${escapeHtml(p.title)}</a>` : '<span></span>';
  return `<nav class="site-pager" aria-label="Previous and next page">${a(prev, 'prev', 'Previous')}${a(next, 'next', 'Next')}</nav>`;
}

export function renderSitePage(site: Site, page: SitePage, opts: PageRenderOptions = {}): string {
  const root = rootOf(page.out);
  const theme = page.doc.meta.theme === 'dark' || page.doc.meta.theme === 'light' ? page.doc.meta.theme : null;
  const title = page === site.home || page.title === site.title ? page.title : `${page.title} · ${site.title}`;
  const landing = page.generated;
  const { v } = siteScripts(site);
  const live = opts.live && landing
    ? `
new EventSource('/__scope/events?page=' + encodeURIComponent(${scriptString(page.src)})).addEventListener('source', () => location.reload());`
    : opts.live
    ? `
const es = new EventSource('/__scope/events?page=' + encodeURIComponent(${scriptString(page.src)}));
const banner = document.getElementById('scope-host-errors');
es.addEventListener('source', (e) => {
  const m = JSON.parse(e.data);
  view.update(m.src);
  ScopeSite.invalidateSearch();
  banner.textContent = m.problems.join('\\n');
  banner.hidden = !m.problems.length;
});
es.addEventListener('reload', () => location.reload());`
    : '';
  const page_ = { root, src: page.src };
  return `<!doctype html>
<html lang="en"${theme ? ` data-theme="${theme}" data-page-theme="${theme}"` : ''}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="generator" content="scope">
<title>${escapeHtml(title)}</title>
${page.description ? `<meta name="description" content="${escapeHtml(page.description)}">\n` : ''}<script>try{var t=localStorage.getItem('scope-theme');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t}catch(e){}</script>
<style>${SITE_CSS}</style>
</head>
<body class="scope-site">
<header class="site-bar">
  <button class="site-menu" type="button" aria-label="Pages" aria-expanded="false" aria-controls="site-nav"><svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M3 5.5h14M3 10h14M3 14.5h14" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button>
  <a class="site-title" href="${escapeHtml(root)}index.html">${escapeHtml(site.title)}</a>
</header>
<div class="site-scrim"></div>
<nav class="site-nav" id="site-nav" aria-label="Site">
  <div class="site-head"><a class="site-title" href="${escapeHtml(root)}index.html">${escapeHtml(site.title)}</a></div>
  <div class="site-search" role="search">
    <input type="search" placeholder="Search" aria-label="Search pages, headings and diagrams" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="false" aria-controls="site-results">
    <kbd>/</kbd>
    <div class="site-results" id="site-results" role="listbox" hidden></div>
  </div>
  <div class="site-pages">
${navHtml(site, page, root)}
  </div>
  <div class="site-foot">
    <span>Built with Scope</span>
    <button class="site-theme" type="button">${THEME_ICONS}</button>
  </div>
</nav>
<main class="site-main">
${landing ? landingHtml(page.title, site.groups, root) : `<div id="scope-doc"></div>\n${pager(site, page, root)}`}
</main>
${opts.live ? '<pre id="scope-host-errors" hidden></pre>\n' : ''}<script>window.SCOPE_PAGE = ${JSON.stringify(page_).replace(/</g, '\\u003c')};</script>
${landing ? '' : `<script src="${escapeHtml(root)}scope.js?v=${v.scope}"></script>\n`}<script src="${escapeHtml(root)}site.js?v=${v.site}"></script>
<script>${landing ? live : `
const view = Scope.render(document.getElementById('scope-doc'), ${scriptString(page.source)}, { resolveHref: ScopeSite.resolveHref, theme: ScopeSite.theme() });
ScopeSite.attach(view);${live}`}
</script>
</body>
</html>
`;
}

// ------------------------------------------------------------------ build

export type SiteBuild = { site: Site; outDir: string; files: number; bytes: number; reports: Report[] };

/** Write every page, scope.js, site.js and the search index into `outDir`; copy assets. */
export function buildSite(rootDir: string, outDir: string, opts: SiteOptions = {}): SiteBuild {
  const out = resolve(outDir);
  const site = loadSite(rootDir, { ...opts, exclude: [...(opts.exclude ?? []), out] });
  let bytes = 0;
  let files = 0;
  const write = (rel: string, text: string) => {
    const abs = join(out, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, text);
    bytes += Buffer.byteLength(text);
    files++;
  };
  const scripts = siteScripts(site);
  write('scope.js', scripts.scope);
  write('site.js', scripts.site);
  write('search-index.js', scripts.search);
  for (const p of site.pages) write(p.out, renderSitePage(site, p));
  for (const a of site.assets) {
    const dest = join(out, a);
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(join(site.root, a), dest);
    files++;
  }
  return { site, outDir: out, files, bytes, reports: site.pages.flatMap((p) => p.reports) };
}

/** Read a site asset for the dev server; null when the path is outside the root or missing. */
export function readAsset(site: Site, rel: string): Buffer | null {
  const abs = resolve(site.root, rel);
  if (abs !== site.root && !abs.startsWith(site.root + sep)) return null;
  if (!ASSET.test(abs)) return null;
  try {
    return readFileSync(abs);
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ styles

const icon = (cls: string, body: string) =>
  `<svg class="${cls}" viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true">${body}</svg>`;
const THEME_ICONS = [
  icon('i-auto', '<circle cx="10" cy="10" r="6.2"/><path d="M10 3.8a6.2 6.2 0 0 1 0 12.4z" fill="currentColor" stroke="none"/>'),
  icon('i-light', '<circle cx="10" cy="10" r="3.4"/><path d="M10 2.5v1.8M10 15.7v1.8M2.5 10h1.8M15.7 10h1.8M4.7 4.7l1.3 1.3M14 14l1.3 1.3M4.7 15.3 6 14M14 6l1.3-1.3"/>'),
  icon('i-dark', '<path d="M15.8 12.6A6.6 6.6 0 0 1 7.4 4.2a6.6 6.6 0 1 0 8.4 8.4z"/>'),
].join('');

const LIGHT = `--scope-bg: #f7f7f5; --scope-fg: #1d2026; --scope-muted: #6b7280; --scope-line: rgba(0,0,0,.09);
  --scope-accent: #2563eb; --scope-paper: #ffffff; --scope-code: rgba(0,0,0,.045);
  --site-amber: #b45309; --site-green: #15803d; --site-red: #dc2626; --site-card-shadow: 0 1px 2px rgba(16,24,40,.04), 0 8px 24px -12px rgba(16,24,40,.12);`;
const DARK = `--scope-bg: #101215; --scope-fg: #e8e9ec; --scope-muted: #9aa1ad; --scope-line: rgba(255,255,255,.1);
  --scope-accent: #60a5fa; --scope-paper: #16181c; --scope-code: rgba(255,255,255,.06);
  --site-amber: #fbbf24; --site-green: #4ade80; --site-red: #f87171; --site-card-shadow: 0 1px 2px rgba(0,0,0,.3), 0 10px 28px -14px rgba(0,0,0,.6);`;

const SITE_CSS = `
html { color-scheme: light dark; background: #fff; }
.scope-site { ${LIGHT}
  --scope-font: Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  --scope-mono: ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace;
  --site-nav-w: 264px; margin: 0; background: var(--scope-paper); color: var(--scope-fg); }
@media (prefers-color-scheme: dark) { html:not([data-theme=light]) { background: #16181c; } html:not([data-theme=light]) .scope-site { ${DARK} } }
html[data-theme=dark] { background: #16181c; color-scheme: dark; }
html[data-theme=light] { color-scheme: light; }
html[data-theme=dark] .scope-site { ${DARK} }
.site-nav { position: fixed; inset: 0 auto 0 0; width: var(--site-nav-w); box-sizing: border-box; display: flex; flex-direction: column;
  border-right: 1px solid var(--scope-line); background: var(--scope-paper); font: 14px/1.45 var(--scope-font); z-index: 20; }
.site-title { color: var(--scope-fg); text-decoration: none; font: 650 15px/1.3 var(--scope-font); letter-spacing: -.01em; }
.site-head { padding: 20px 20px 12px; }
.site-search { position: relative; padding: 0 12px 8px; }
.site-search input { width: 100%; box-sizing: border-box; padding: 7px 30px 7px 32px; border: 1px solid var(--scope-line); border-radius: 8px;
  background: var(--scope-code); color: var(--scope-fg); font: 13.5px var(--scope-font); outline: none; -webkit-appearance: none; appearance: none; }
.site-search::before { content: ""; position: absolute; left: 23px; top: 10px; width: 10px; height: 10px; border: 1.6px solid var(--scope-muted); border-radius: 50%; pointer-events: none; }
.site-search::after { content: ""; position: absolute; left: 34px; top: 21px; width: 5px; height: 1.6px; background: var(--scope-muted); transform: rotate(45deg); pointer-events: none; }
.site-search input::-webkit-search-cancel-button { display: none; }
.site-search input:focus { border-color: var(--scope-accent); background: var(--scope-paper); box-shadow: 0 0 0 3px color-mix(in srgb, var(--scope-accent) 18%, transparent); }
.site-search kbd { position: absolute; right: 20px; top: 7px; font: 11px/16px var(--scope-mono); color: var(--scope-muted); border: 1px solid var(--scope-line); border-radius: 4px; padding: 0 5px; pointer-events: none; }
.site-search input:focus ~ kbd, .site-search input:not(:placeholder-shown) ~ kbd { display: none; }
@media (hover: none) { .site-search kbd { display: none; } }
.site-results { position: absolute; left: 12px; top: calc(100% - 2px); width: min(540px, calc(100vw - 24px)); max-height: min(70vh, 560px); overflow: auto; box-sizing: border-box;
  background: var(--scope-paper); border: 1px solid var(--scope-line); border-radius: 10px; box-shadow: 0 14px 44px rgba(0,0,0,.18); padding: 6px; z-index: 30; }
.site-hit { display: grid; grid-template-columns: 3.2em minmax(0, 1fr); column-gap: 10px; padding: 7px 10px; border-radius: 7px; color: var(--scope-fg); text-decoration: none; }
.site-hit[aria-selected=true] { background: color-mix(in srgb, var(--scope-accent) 10%, transparent); }
.hit-kind { grid-row: span 3; align-self: start; margin-top: 2px; font: 10.5px/16px var(--scope-mono); color: var(--scope-muted); text-align: center;
  border: 1px solid var(--scope-line); border-radius: 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hit-label { font-weight: 560; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hit-where { font-size: 12px; color: var(--scope-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hit-note { font-size: 12px; color: var(--scope-muted); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.site-results mark { background: color-mix(in srgb, var(--scope-accent) 24%, transparent); color: inherit; border-radius: 2px; }
.site-empty { padding: 10px; color: var(--scope-muted); font-size: 13px; }
.site-pages { flex: 1; overflow: auto; padding: 6px 10px 20px; }
.site-pages ul { list-style: none; margin: 0; padding: 0; }
.site-pages a { display: block; padding: 5px 10px; border-radius: 6px; color: var(--scope-muted); text-decoration: none; }
.site-pages a:hover { color: var(--scope-fg); background: var(--scope-code); }
.site-pages a[aria-current=page] { color: var(--scope-accent); background: color-mix(in srgb, var(--scope-accent) 9%, transparent); font-weight: 560; }
.site-group { margin-top: 18px; }
.site-group-title { padding: 0 10px 4px; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: .07em; color: var(--scope-muted); }
.site-foot { display: flex; align-items: center; justify-content: space-between; padding: 10px 14px 10px 20px; border-top: 1px solid var(--scope-line); font-size: 12px; color: var(--scope-muted); }
.site-theme { display: grid; place-items: center; width: 28px; height: 28px; padding: 0; border: 0; border-radius: 6px; background: none; color: var(--scope-muted); cursor: pointer; }
.site-theme:hover { background: var(--scope-code); color: var(--scope-fg); }
.site-theme svg { display: none; }
.site-theme:not([data-mode=light]):not([data-mode=dark]) .i-auto, .site-theme[data-mode=light] .i-light, .site-theme[data-mode=dark] .i-dark { display: block; }
.site-main { margin-left: var(--site-nav-w); min-width: 0; }
.site-main #scope-doc { min-height: 70vh; }
.site-pager { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; max-width: 760px; box-sizing: border-box; margin: -72px auto 0; padding: 0 28px 72px; font: 14px/1.4 var(--scope-font); }
.site-pager a { display: block; padding: 12px 16px; border: 1px solid var(--scope-line); border-radius: 10px; color: var(--scope-fg); text-decoration: none; font-weight: 560; }
.site-pager a:hover { border-color: var(--scope-accent); }
.site-pager small { display: block; font-size: 12px; font-weight: 400; color: var(--scope-muted); margin-bottom: 2px; }
.site-pager .next { text-align: right; grid-column: 2; }
.site-bar, .site-scrim { display: none; }
.site-landing { max-width: 1040px; margin: 0 auto; padding: 64px 40px 96px; font: 15px/1.55 var(--scope-font); -webkit-font-smoothing: antialiased; }
.landing-hero { padding-bottom: 28px; margin-bottom: 8px; border-bottom: 1px solid var(--scope-line); }
.landing-hero h1 { margin: 0; font-size: 34px; line-height: 1.15; font-weight: 700; letter-spacing: -.025em; }
.landing-hero p { margin: 10px 0 0; color: var(--scope-muted); font-size: 15px; }
.landing-group { margin-top: 36px; }
.landing-group-title { display: flex; align-items: baseline; gap: 10px; margin: 0 0 14px; font-size: 13px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--scope-muted); }
.landing-group-title span { font-weight: 400; letter-spacing: 0; text-transform: none; font-size: 12.5px; opacity: .8; }
.landing-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 14px; }
.landing-card { display: flex; flex-direction: column; gap: 8px; min-height: 118px; box-sizing: border-box; padding: 16px 18px 14px; border: 1px solid var(--scope-line); border-radius: 12px;
  background: var(--scope-paper); box-shadow: var(--site-card-shadow); color: var(--scope-fg); text-decoration: none; transition: border-color .15s, transform .15s, box-shadow .15s; }
.landing-card:hover { border-color: color-mix(in srgb, var(--scope-accent) 55%, transparent); transform: translateY(-1px); }
.landing-card:focus-visible { outline: 2px solid var(--scope-accent); outline-offset: 2px; }
.landing-card-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
.landing-card-title { font-size: 16px; font-weight: 620; line-height: 1.3; letter-spacing: -.01em; }
.landing-card-desc { color: var(--scope-muted); font-size: 14px; line-height: 1.5; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.landing-card-desc code { font: .9em var(--scope-mono); padding: 1px 4px; border-radius: 4px; background: var(--scope-code); }
.landing-card-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; margin-top: auto; padding-top: 4px; font-size: 12px; color: var(--scope-muted); }
.landing-card-path { margin-left: auto; font-family: var(--scope-mono); font-size: 11px; opacity: .75; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
.landing-status { --tone: var(--scope-accent); flex: none; font-size: 11px; line-height: 1; padding: 4px 8px; border-radius: 99px; font-weight: 600; letter-spacing: .02em; text-transform: capitalize; white-space: nowrap;
  color: var(--tone); background: color-mix(in srgb, var(--tone) 11%, transparent); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--tone) 22%, transparent); }
.landing-status::before { content: ""; display: inline-block; width: 6px; height: 6px; border-radius: 50%; background: currentColor; margin-right: 5px; vertical-align: 1px; }
.landing-status[data-tone=neutral] { --tone: var(--scope-muted); }
.landing-status[data-tone=amber] { --tone: var(--site-amber); }
.landing-status[data-tone=green] { --tone: var(--site-green); }
.landing-status[data-tone=red] { --tone: var(--site-red); }
#scope-host-errors { position: fixed; bottom: 12px; left: calc(var(--site-nav-w) + 12px); right: 12px; z-index: 40; margin: 0; padding: 10px 14px;
  font: 12px/1.5 var(--scope-mono); white-space: pre-wrap; background: #fee2e2; color: #991b1b; border-radius: 8px; box-shadow: 0 4px 18px rgba(0,0,0,.15); }
@media (max-width: 900px) {
  .site-nav { width: min(300px, 86vw); transform: translateX(-102%); visibility: hidden; transition: transform .2s ease, visibility 0s .2s; }
  .site-nav-open .site-nav { transform: none; visibility: visible; transition: transform .2s ease; box-shadow: 0 0 48px rgba(0,0,0,.25); }
  .site-nav-open .site-scrim { display: block; position: fixed; inset: 0; z-index: 19; background: rgba(0,0,0,.28); }
  .site-main { margin-left: 0; }
  .site-bar { display: flex; align-items: center; gap: 8px; position: sticky; top: 0; z-index: 15; padding: 8px 12px;
    background: color-mix(in srgb, var(--scope-paper) 88%, transparent); backdrop-filter: blur(8px); border-bottom: 1px solid var(--scope-line); }
  .site-menu { display: grid; place-items: center; width: 34px; height: 34px; padding: 0; border: 0; border-radius: 8px; background: none; color: var(--scope-fg); cursor: pointer; }
  .site-menu:hover { background: var(--scope-code); }
  #scope-host-errors { left: 12px; }
  .site-pager { margin-top: -96px; }
  .site-landing { padding: 32px 18px 64px; }
  .landing-hero h1 { font-size: 28px; }
}
@media print { .site-nav, .site-bar, .site-pager, .site-scrim { display: none !important; } .site-main { margin: 0; } }
`;
