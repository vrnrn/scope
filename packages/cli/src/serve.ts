// `scope serve`: dev server with live reload. Watches the document and its mounts, pushes the new source
// over server-sent events, and the page calls `view.update(src)` so every camera stays where it was.
import { watch, type FSWatcher } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import { basename, dirname, resolve } from 'node:path';
import { checkExpanded, formatReport } from './check.ts';
import { documentTitle, renderHtml } from './html.ts';
import { expandMounts, sourceOf, type Expanded } from './mount.ts';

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
