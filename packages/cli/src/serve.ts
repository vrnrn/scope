// `scope serve`: dev server with live reload. Watches the document and its mounts, pushes the new source
// over server-sent events, and the page calls `view.update(src)` so every camera stays where it was.
import { watch, type FSWatcher } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import { basename, dirname, resolve, sep } from 'node:path';
import { checkExpanded, formatReport } from './check.ts';
import { documentTitle, renderHtml } from './html.ts';
import { expandMounts, sourceOf, type Expanded } from './mount.ts';
import { loadSite, readAsset, renderSitePage, siteScripts, type Site } from './site.ts';

export type ServeOptions = { port: number; host: string; log?: (s: string) => void };
export type Server = { url: string; close: () => Promise<void> };

export async function serve(file: string, opts: ServeOptions): Promise<Server> {
  const path = resolve(file);
  const log = opts.log ?? ((s: string) => console.log(s));
  const clients = new Set<ServerResponse>();
  let state = load(path);
  let watchers: FSWatcher[] = [];

  const message = () =>
    JSON.stringify({
      src: state.src,
      title: documentTitle(state.src, basename(path)),
      problems: state.expanded.problems.map((p) => formatReport({ ...p, severity: 'error' })),
    });

  const rewatch = () => {
    for (const w of watchers) w.close();
    // Watch directories, not files: editors that save by rename would otherwise detach a file watcher.
    const byDir = new Map<string, Set<string>>();
    for (const f of state.expanded.files) {
      const d = dirname(f);
      byDir.set(d, (byDir.get(d) ?? new Set()).add(basename(f)));
    }
    watchers = [...byDir].map(([dir, names]) =>
      watch(dir, (_event, name) => {
        if (name && names.has(name.toString())) schedule();
      }),
    );
  };

  let timer: NodeJS.Timeout | null = null;
  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(reload, 60);
  };
  const reload = () => {
    timer = null;
    let next: State;
    try {
      next = load(path);
    } catch (e) {
      log(`scope: cannot read ${file}: ${(e as Error).message}`);
      return;
    }
    const changed = next.src !== state.src || next.expanded.files.join() !== state.expanded.files.join();
    state = next;
    if (!changed) return;
    rewatch();
    const data = `event: source\ndata: ${message()}\n\n`;
    for (const c of clients) c.write(data);
    const reports = checkExpanded(state.expanded);
    const errors = reports.filter((r) => r.severity === 'error').length;
    log(`${time()} reloaded ${basename(path)}${errors ? ` — ${errors} error${errors === 1 ? '' : 's'}` : ''}`);
    for (const r of reports.slice(0, 10)) log('  ' + formatReport(r));
  };

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname === '/__scope/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write(`retry: 500\n\n`);
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    if (url.pathname === '/' || url.pathname === '/index.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(renderHtml(state.src, { live: true, fallbackTitle: basename(path) }));
      return;
    }
    if (url.pathname === '/source.scope') {
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
      res.end(state.src);
      return;
    }
    res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
  });

  const port = await listen(server, opts.port, opts.host);
  rewatch();
  const url = `http://${opts.host === '0.0.0.0' ? 'localhost' : opts.host}:${port}/`;
  return {
    url,
    close: () =>
      new Promise<void>((done) => {
        for (const w of watchers) w.close();
        for (const c of clients) c.end();
        server.close(() => done());
      }),
  };
}

type State = { expanded: Expanded; src: string };

export type SiteServeOptions = ServeOptions & { title?: string };

const MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml', webp: 'image/webp',
  avif: 'image/avif', ico: 'image/x-icon', pdf: 'application/pdf', mp4: 'video/mp4', webm: 'video/webm',
};

/**
 * `scope serve <dir>`: the site that `scope build <dir>` would write, rendered on request. Any change under the
 * folder (or to a mounted file) rebuilds the model; open pages update in place, or reload when navigation changed.
 */
export type SiteServer = Server & { site: () => Site };

export async function serveSite(dir: string, opts: SiteServeOptions): Promise<SiteServer> {
  const root = resolve(dir);
  const log = opts.log ?? ((s: string) => console.log(s));
  const clients = new Map<ServerResponse, string>();
  let site: Site = loadSite(root, { title: opts.title });
  let watchers: FSWatcher[] = [];

  const navKey = (s: Site) => JSON.stringify(s.pages.map((p) => [p.src, p.out, p.title, p.group, p.nav, p.order]).concat([[s.title]]));
  const problems = (s: Site, src: string) => s.pages.find((p) => p.src === src)?.reports.filter((r) => r.severity === 'error').map(formatReport) ?? [];

  const rewatch = () => {
    for (const w of watchers) w.close();
    // The folder recursively, plus the folders of files mounted from outside it.
    const outside = new Set(site.pages.flatMap((p) => p.files).filter((f) => !f.startsWith(root + sep)).map(dirname));
    watchers = [];
    try {
      watchers.push(watch(root, { recursive: true }, (_e, name) => {
        const n = name?.toString() ?? '';
        if (!n || /(^|[\\/])(\.|node_modules)/.test(n)) return;
        schedule();
      }));
    } catch (e) {
      log(`scope: cannot watch ${root}: ${(e as Error).message}`);
    }
    for (const d of outside) watchers.push(watch(d, () => schedule()));
  };

  let timer: NodeJS.Timeout | null = null;
  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(reload, 80);
  };
  const reload = () => {
    timer = null;
    const prev = site;
    try {
      site = loadSite(root, { title: opts.title });
    } catch (e) {
      log(`scope: cannot read ${dir}: ${(e as Error).message}`);
      return;
    }
    const navChanged = navKey(prev) !== navKey(site);
    const changed = site.pages.filter((p) => prev.pages.find((q) => q.src === p.src)?.source !== p.source);
    if (!navChanged && !changed.length) return;
    for (const [res, src] of clients) {
      if (navChanged) res.write('event: reload\ndata: {}\n\n');
      else {
        const p = changed.find((x) => x.src === src);
        if (p) res.write(`event: source\ndata: ${JSON.stringify({ src: p.source, title: p.title, problems: problems(site, src) })}\n\n`);
      }
    }
    rewatch();
    const errors = site.pages.flatMap((p) => p.reports).filter((r) => r.severity === 'error');
    log(`${time()} reloaded ${navChanged ? 'site' : changed.map((p) => p.src).join(', ')}${errors.length ? ` — ${errors.length} error${errors.length === 1 ? '' : 's'}` : ''}`);
    for (const r of errors.slice(0, 10)) log('  ' + formatReport(r));
  };

  const send = (res: ServerResponse, type: string, body: string | Buffer, cache = 'no-store') => {
    res.writeHead(200, { 'content-type': type, 'cache-control': cache });
    res.end(body);
  };

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    let path: string;
    try {
      path = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    } catch {
      res.writeHead(400).end();
      return;
    }
    if (path === '__scope/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write(`retry: 500\n\n`);
      clients.set(res, url.searchParams.get('page') ?? '');
      req.on('close', () => clients.delete(res));
      return;
    }
    // Shared scripts are referenced as `name.js?v=<hash>`; no-cache makes the browser revalidate them anyway.
    const scripts = siteScripts(site);
    const js = path === 'scope.js' ? scripts.scope : path === 'site.js' ? scripts.site : path === 'search-index.js' ? scripts.search : null;
    if (js !== null) return send(res, 'text/javascript; charset=utf-8', js, 'no-cache');
    if (path === '' || path.endsWith('/')) path += 'index.html';
    const page = site.pages.find((p) => p.out === path) ?? site.pages.find((p) => p.out === path + '.html');
    if (page) return send(res, 'text/html; charset=utf-8', renderSitePage(site, page, { live: true }));
    const asset = readAsset(site, path);
    if (asset) return send(res, MIME[path.slice(path.lastIndexOf('.') + 1).toLowerCase()] ?? 'application/octet-stream', asset);
    res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><meta charset="utf-8"><title>Not found</title><body style="font:15px system-ui;padding:40px">Not found: ${path.replace(/[&<>"']/g, '')}. <a href="/">Back to the site</a>`);
  });

  const port = await listen(server, opts.port, opts.host);
  rewatch();
  const url = `http://${opts.host === '0.0.0.0' ? 'localhost' : opts.host}:${port}/`;
  return {
    url,
    site: () => site,
    close: () =>
      new Promise<void>((done) => {
        if (timer) clearTimeout(timer);
        for (const w of watchers) w.close();
        for (const c of clients.keys()) c.end();
        server.close(() => done());
      }),
  };
}

function load(path: string): State {
  const expanded = expandMounts(path);
  return { expanded, src: sourceOf(expanded) };
}

/** Listen on `port`, or the next free one (up to 20 tries). */
function listen(server: ReturnType<typeof createServer>, port: number, host: string): Promise<number> {
  return new Promise((ok, fail) => {
    let p = port;
    const attempt = () => {
      const onError = (e: NodeJS.ErrnoException) => {
        if (e.code === 'EADDRINUSE' && p < port + 20) {
          p++;
          attempt();
        } else fail(e);
      };
      server.once('error', onError);
      server.listen(p, host, () => {
        server.off('error', onError);
        const a = server.address();
        ok(typeof a === 'object' && a ? a.port : p);
      });
    };
    attempt();
  });
}

const time = () => new Date().toTimeString().slice(0, 8);
