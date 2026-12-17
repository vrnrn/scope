// Browser code of a multi-page site (written once as site.js). Both functions are serialised with
// `Function.prototype.toString`, so they must stay self-contained: no imports, no module-level references.

/** Site configuration baked into site.js at build time. */
export type ClientConfig = {
  /** Source path → output path, both relative to the site root: `guides/a.scope` → `guides/a.html`. */
  pages: Record<string, string>;
  /** The search index script, relative to the site root, with its `?v=` content hash. */
  search: string;
};

/** Set inline by every page before site.js loads. */
export type PageConfig = {
  /** Relative path from this page to the site root: `''` or `../`. */
  root: string;
  /** This page's source path relative to the site root. */
  src: string;
};

/** What the search index script assigns to `window.SCOPE_SEARCH`. */
export type SearchIndex = {
  pages: {
    url: string;
    title: string;
    description?: string;
    headings: { id: string; text: string }[];
    worlds: { id: string; title: string; nodes: { path: string; label: string; kind: string; note?: string }[] }[];
  }[];
};

/**
 * Map a link to another .scope document onto the page built from it, relative to the current page.
 * `foo.scope` / `foo.scope#x` / `../a/b.scope` / `/a/b.scope` (site root); any other href is returned as is.
 */
export function resolveSiteHref(href: string, from: string, pages: Record<string, string>): string {
  if (/^[a-z][a-z0-9+.-]*:|^\/\/|^#/i.test(href)) return href;
  const cut = href.search(/[?#]/);
  const path = cut < 0 ? href : href.slice(0, cut);
  const tail = cut < 0 ? '' : href.slice(cut);
  if (!/\.scope$/i.test(path)) return href;
  let decoded = path;
  try {
    decoded = decodeURI(path);
  } catch {
    // keep the raw path
  }
  const segments = (p: string) => {
    const out: string[] = [];
    for (const s of p.split('/')) {
      if (!s || s === '.') continue;
      if (s === '..') out.pop();
      else out.push(s);
    }
    return out;
  };
  const fromDir = from.split('/').slice(0, -1).join('/');
  const target = segments(decoded.startsWith('/') ? decoded : `${fromDir}/${decoded}`).join('/');
  const html = (p: string) => pages[p] ?? p.replace(/\.scope$/i, '.html');
  const here = html(from).split('/').slice(0, -1);
  const there = html(target).split('/');
  let i = 0;
  while (i < here.length && i < there.length - 1 && here[i] === there[i]) i++;
  const rel = '../'.repeat(here.length - i) + there.slice(i).join('/');
  return encodeURI(rel) + tail;
}

type Entry = { kind: string; label: string; where: string; note: string; href: string; label_: string; path_: string; note_: string; rank: number };
type ViewLike = { update(src: string): void; refreshTheme?: () => void };

/** Navigation drawer, theme switch and site search. Runs once per page. */
export function siteClient(cfg: ClientConfig, resolve: typeof resolveSiteHref): void {
  const w = window as unknown as { SCOPE_PAGE: PageConfig; SCOPE_SEARCH?: SearchIndex; ScopeSite: unknown };
  const page = w.SCOPE_PAGE;
  const html = document.documentElement;
  const $ = <T extends Element>(sel: string) => document.querySelector<T>(sel);
  let view: ViewLike | null = null;

  // ---------------------------------------------------------------- navigation drawer (narrow screens)
  const menu = $<HTMLButtonElement>('.site-menu');
  const setOpen = (open: boolean) => {
    document.body.classList.toggle('site-nav-open', open);
    menu?.setAttribute('aria-expanded', String(open));
  };
  menu?.addEventListener('click', () => setOpen(!document.body.classList.contains('site-nav-open')));
  $('.site-scrim')?.addEventListener('click', () => setOpen(false));
  $('[aria-current=page]')?.scrollIntoView({ block: 'nearest' });

  // ---------------------------------------------------------------- theme: auto → light → dark
  const themeBtn = $<HTMLButtonElement>('.site-theme');
  const LABEL: Record<string, string> = { auto: 'Theme: system', light: 'Theme: light', dark: 'Theme: dark' };
  let theme = 'auto';
  try {
    theme = localStorage.getItem('scope-theme') || 'auto';
  } catch {
    // storage disabled
  }
  const applyTheme = (t: string, save: boolean) => {
    theme = t;
    const docEl = document.getElementById('scope-doc');
    const forced = t === 'auto' ? html.dataset.pageTheme : t;
    for (const el of [html, docEl]) {
      if (!el) continue;
      if (forced) el.dataset.theme = forced;
      else delete el.dataset.theme;
    }
    if (themeBtn) {
      themeBtn.dataset.mode = t;
      themeBtn.title = LABEL[t];
      themeBtn.setAttribute('aria-label', LABEL[t]);
    }
    if (save)
      try {
        localStorage.setItem('scope-theme', t);
      } catch {
        // storage disabled
      }
    view?.refreshTheme?.();
  };
  themeBtn?.addEventListener('click', () => applyTheme(theme === 'auto' ? 'light' : theme === 'light' ? 'dark' : 'auto', true));
  applyTheme(theme, false);

  // ---------------------------------------------------------------- search
  const input = $<HTMLInputElement>('.site-search input');
  const box = $<HTMLElement>('.site-results');
  let entries: Promise<Entry[]> | null = null;
  let hits: Entry[] = [];
  let active = 0;

  const load = () =>
    (entries ??= new Promise<SearchIndex | null>((done) => {
      if (w.SCOPE_SEARCH) return done(w.SCOPE_SEARCH);
      const s = document.createElement('script');
      s.src = page.root + cfg.search + (location.protocol.startsWith('http') ? `${cfg.search.includes('?') ? '&' : '?'}t=${Date.now()}` : '');
      s.onload = () => done(w.SCOPE_SEARCH ?? null);
      s.onerror = () => done(null);
      document.head.append(s);
    }).then((idx) => {
      const out: Entry[] = [];
      const add = (kind: string, label: string, where: string, note: string, href: string, path: string, rank: number) =>
        out.push({ kind, label, where, note, href, rank, label_: label.toLowerCase(), path_: path.toLowerCase(), note_: note.toLowerCase() });
      for (const p of idx?.pages ?? []) {
        add('page', p.title, p.url.replace(/\.html$/, ''), p.description ?? '', p.url, p.url, 30);
        for (const h of p.headings) add('§', h.text, p.title, '', `${p.url}#${h.id}`, '', 18);
        for (const wd of p.worlds) {
          add('map', wd.title, p.title, '', `${p.url}#${wd.id}`, wd.id, 12);
          for (const n of wd.nodes) add(n.kind, n.label, `${p.title} › ${n.path}`, n.note ?? '', `${p.url}#${wd.id}/${n.path}`, n.path, 0);
        }
      }
      return out;
    }));

  const score = (e: Entry, terms: string[]) => {
    let s = e.rank;
    for (const t of terms) {
      const at = e.label_.indexOf(t);
      if (e.label_ === t) s += 100;
      else if (at === 0) s += 60;
      else if (at > 0 && /[^a-z0-9]/.test(e.label_[at - 1])) s += 40;
      else if (at > 0) s += 25;
      else if (e.path_.includes(t)) s += 15;
      else if (e.note_.includes(t)) s += 4;
      else return -1;
    }
    return s;
  };

  const mark = (text: string, terms: string[]) => {
    const frag = document.createDocumentFragment();
    const lc = text.toLowerCase();
    let i = 0;
    while (i < text.length) {
      let best = -1;
      let len = 0;
      for (const t of terms) {
        const at = lc.indexOf(t, i);
        if (at >= 0 && (best < 0 || at < best)) [best, len] = [at, t.length];
      }
      if (best < 0) break;
      frag.append(text.slice(i, best));
      const m = document.createElement('mark');
      m.textContent = text.slice(best, best + len);
      frag.append(m);
      i = best + len;
    }
    frag.append(text.slice(i));
    return frag;
  };

  const el = (tag: string, cls: string, content?: string | Node) => {
    const e = document.createElement(tag);
    e.className = cls;
    if (content !== undefined) e.append(content);
    return e;
  };

  const select = (i: number) => {
    if (!box || !hits.length) return;
    active = (i + hits.length) % hits.length;
    box.querySelectorAll('.site-hit').forEach((a, k) => a.setAttribute('aria-selected', String(k === active)));
    box.querySelectorAll('.site-hit')[active]?.scrollIntoView({ block: 'nearest' });
  };

  const close = () => {
    if (box) box.hidden = true;
    input?.setAttribute('aria-expanded', 'false');
  };

  const run = async () => {
    if (!input || !box) return;
    const q = input.value.trim().toLowerCase();
    if (!q) return close();
    const all = await load();
    if (input.value.trim().toLowerCase() !== q) return; // typed on while loading
    const terms = q.split(/\s+/).filter(Boolean);
    hits = all
      .map((e) => ({ e, s: score(e, terms) }))
      .filter((x) => x.s >= 0)
      .sort((a, b) => b.s - a.s || a.e.label.length - b.e.label.length)
      .slice(0, 30)
      .map((x) => x.e);
    box.replaceChildren();
    if (!hits.length) box.append(el('div', 'site-empty', all.length ? `No results for “${input.value.trim()}”` : 'The search index could not be loaded.'));
    hits.forEach((h, k) => {
      const a = el('a', 'site-hit') as HTMLAnchorElement;
      a.href = page.root + h.href;
      a.id = `site-hit-${k}`;
      a.setAttribute('role', 'option');
      a.append(el('span', 'hit-kind', h.kind), el('span', 'hit-label', mark(h.label, terms)), el('span', 'hit-where', h.where));
      if (h.note) a.append(el('span', 'hit-note', mark(h.note, terms)));
      a.addEventListener('mousemove', () => active !== k && select(k));
      a.addEventListener('click', close);
      box.append(a);
    });
    box.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    select(0);
  };

  input?.addEventListener('input', () => void run());
  input?.addEventListener('focus', () => {
    void load();
    if (input.value.trim()) void run();
  });
  input?.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      select(active + (e.key === 'ArrowDown' ? 1 : -1));
    } else if (e.key === 'Enter') {
      const hit = hits[active];
      if (hit && box && !box.hidden) {
        e.preventDefault();
        close();
        setOpen(false);
        input.blur();
        location.href = page.root + hit.href;
      }
    } else if (e.key === 'Escape') {
      if (input.value) input.value = '';
      close();
      input.blur();
    }
  });
  document.addEventListener('click', (e) => {
    if (!(e.target as Element).closest?.('.site-search')) close();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') setOpen(false);
    const t = e.target as HTMLElement;
    if (t.closest?.('input, textarea, select, [contenteditable], .scope-world')) return;
    if ((e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey) || (e.key === 'k' && (e.metaKey || e.ctrlKey))) {
      e.preventDefault();
      if (getComputedStyle($('.site-nav') ?? html).visibility === 'hidden' || innerWidth <= 900) setOpen(true);
      input?.focus();
      input?.select();
    }
  });

  w.ScopeSite = {
    resolveHref: (href: string) => resolve(href, page.src, cfg.pages),
    theme: () => (theme === 'auto' ? html.dataset.pageTheme : theme) || undefined,
    attach(v: ViewLike) {
      view = v;
      view.refreshTheme?.();
    },
    /** The dev server calls this after an edit: the index is rebuilt on the next search. */
    invalidateSearch() {
      entries = null;
      w.SCOPE_SEARCH = undefined;
      document.querySelectorAll(`script[src*="${cfg.search.split('?')[0]}"]`).forEach((s) => s.remove());
    },
  };
}
