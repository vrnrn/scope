import {
  expandMounts,
  findNode,
  inlineText,
  isHidden,
  parse,
  parseInline,
  sourceOf,
  type Block,
  type CalloutKind,
  type MountHost,
  type ScopeDoc,
  type World,
} from '@scope/core';
import { footnoteId, footnoteRefId, imageEl, renderInline, type RefHandler } from './inline-html.ts';
import { WorldViewer, type ViewerOptions } from './viewer.ts';
import { injectStyles } from './styles.ts';
import { highlight } from './highlight.ts';

export type DocumentOptions = Omit<ViewerOptions, 'linkFor' | 'home'> & {
  /** Called when a block is double-clicked (or a diagnostic clicked); useful for "reveal source line". */
  onBlockClick?: (line: number) => void;
  /** Extra CSS class on the root. */
  className?: string;
  /** CSP nonce for the injected stylesheet. */
  styleNonce?: string;
  /**
   * Resolve `@ path` mounts (SPEC §2.8). `file` names this document for the host; `host.read` must be
   * synchronous, so prefetch mounted files in browsers. Line numbers then refer to the expanded text.
   */
  mounts?: { host: MountHost; file: string };
  /** Rewrites link hrefs and image srcs, e.g. `other.scope` → `other.html` in a built site. */
  resolveHref?: (href: string) => string;
  /**
   * Builds the shareable URL of a node for the viewers' "copy link" control. Default: this page's URL
   * with `#world/path` (only on http(s)/file pages). `null` hides the control.
   */
  linkFor?: ((world: string, path: string) => string) | null;
  /** Follow `#heading` / `#world/path` on load and on `hashchange`, and write the hash on anchor clicks. Default true. */
  deepLinks?: boolean;
  /** `false` never shows the contents sidebar (front matter `toc: false` does the same per document). */
  toc?: boolean;
};

type Ctx = {
  world: World | null;
  keep: Map<string, WorldViewer>;
  seen: Map<string, number>;
  /** References rendered so far per footnote id. */
  fn: Map<string, number>;
};

const CALLOUT_LABEL: Record<CalloutKind, string> = {
  note: 'Note',
  tip: 'Tip',
  important: 'Important',
  warning: 'Warning',
  danger: 'Danger',
  decision: 'Decision',
};

const STATUS_TONE: Record<string, string> = {
  draft: 'neutral',
  wip: 'neutral',
  proposed: 'amber',
  proposal: 'amber',
  review: 'amber',
  'in review': 'amber',
  rfc: 'amber',
  accepted: 'green',
  approved: 'green',
  final: 'green',
  published: 'green',
  stable: 'green',
  current: 'green',
  implemented: 'green',
  deprecated: 'red',
  superseded: 'red',
  rejected: 'red',
  obsolete: 'red',
  archived: 'red',
};

const LANG_NAME: Record<string, string> = {
  ts: 'TypeScript', typescript: 'TypeScript', tsx: 'TSX', js: 'JavaScript', javascript: 'JavaScript', jsx: 'JSX',
  json: 'JSON', py: 'Python', python: 'Python', go: 'Go', rs: 'Rust', rust: 'Rust', sh: 'Shell', bash: 'Bash',
  shell: 'Shell', zsh: 'zsh', console: 'Console', yaml: 'YAML', yml: 'YAML', sql: 'SQL', scope: 'Scope',
};

/**
 * Renders a whole .scope document into `root`: prose as HTML, worlds and embedded views as live canvases.
 * Call `update(src)` on edits — viewers are reused (camera preserved) when their world id / view position matches.
 */
export class ScopeDocumentView {
  root: HTMLElement;
  doc!: ScopeDoc;
  /** Viewers by world id; embedded views are keyed `view:<world>/<path>#<n>`. */
  viewers = new Map<string, WorldViewer>();
  /** World id → key of its first embedded view (where links to a hidden world go). */
  private firstView = new Map<string, string>();
  private opts: DocumentOptions;
  private page: HTMLElement;
  private article: HTMLElement;
  private toc: HTMLElement;
  private diag: HTMLElement;
  private io: IntersectionObserver | null = null;
  private tocLinks = new Map<string, HTMLElement>();
  private tocHeads: HTMLElement[] = [];
  private disposed = false;

  constructor(root: HTMLElement, src: string, opts: DocumentOptions = {}) {
    injectStyles(root.getRootNode() as Document | ShadowRoot, opts.styleNonce);
    this.root = root;
    this.opts = opts;
    root.classList.add('scope-doc');
    if (opts.className) root.classList.add(opts.className);
    if (opts.theme && opts.theme !== 'auto') root.dataset.theme = opts.theme;
    this.page = el('div', 'scope-page');
    this.article = document.createElement('article');
    this.toc = el('nav', 'scope-toc');
    this.toc.setAttribute('aria-label', 'Contents');
    this.diag = el('div', 'scope-diagnostics');
    this.page.append(this.article, this.toc);
    root.append(this.diag, this.page);
    this.article.addEventListener('click', this.onArticleClick);
    this.article.addEventListener('dblclick', this.onArticleDblClick);
    addEventListener('beforeprint', this.beforePrint);
    addEventListener('afterprint', this.afterPrint);
    if (opts.deepLinks !== false) addEventListener('hashchange', this.onHash);
    this.update(src);
    if (opts.deepLinks !== false) this.afterViewers(() => this.applyHash(false));
  }

  update(src: string) {
    if (this.opts.mounts) src = sourceOf(expandMounts(this.opts.mounts.file, this.opts.mounts.host, src));
    const doc = parse(src);
    this.doc = doc;
    const theme = doc.meta.theme as DocumentOptions['theme'] | undefined;
    if (theme && theme !== 'auto' && !this.opts.theme) this.root.dataset.theme = theme;

    const ctx: Ctx = { world: doc.worlds[0] ?? null, keep: new Map(this.viewers), seen: new Map(), fn: new Map() };
    this.viewers.clear();
    this.firstView.clear();
    const frag = document.createDocumentFragment();
    let blocks = doc.blocks;
    const first = blocks[0];
    const lead = first?.t === 'heading' && first.level === 1 ? first : null;
    if (lead) blocks = blocks.slice(1);
    const header = this.header(doc, lead, ctx);
    if (header) frag.appendChild(header);
    frag.appendChild(this.blocks(blocks, ctx));
    // Viewers whose block went away. Their figures were moved into the new tree only if reused.
    for (const [, v] of ctx.keep) v?.destroy();
    this.article.replaceChildren(frag);

    this.diag.replaceChildren();
    for (const d of doc.diagnostics.slice(0, 20)) {
      const p = el('div', `scope-diag ${d.severity}`);
      p.textContent = `Line ${d.line}: ${d.message}`;
      p.addEventListener('click', () => this.opts.onBlockClick?.(d.line));
      this.diag.appendChild(p);
    }
    this.buildToc();
  }

  // ---------------------------------------------------------------- header

  private header(doc: ScopeDoc, lead: Extract<Block, { t: 'heading' }> | null, ctx: Ctx): HTMLElement | null {
    const m = doc.meta;
    const hasH1 = !!lead || doc.blocks.some((b) => b.t === 'heading' && b.level === 1);
    const title = lead ?? (m.title && !hasH1 ? m.title : null);
    const tags = (m.tags ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    if (!title && !m.description && !m.author && !m.date && !m.status && !tags.length) return null;

    const h = el('header', 'scope-doc-header');
    if (m.status || tags.length) {
      const eyebrow = el('div', 'scope-eyebrow');
      if (m.status) {
        const s = el('span', 'scope-status');
        s.dataset.tone = STATUS_TONE[m.status.toLowerCase()] ?? 'blue';
        s.textContent = m.status;
        eyebrow.appendChild(s);
      }
      for (const t of tags) {
        const c = el('span', 'scope-tag');
        c.textContent = t;
        eyebrow.appendChild(c);
      }
      h.appendChild(eyebrow);
    }
    if (title) {
      const h1 = document.createElement('h1');
      if (typeof title === 'string') h1.textContent = title;
      else {
        h1.id = title.id;
        h1.dataset.line = String(title.line);
        h1.appendChild(this.inline(title.c, ctx));
      }
      h.appendChild(h1);
    }
    if (m.description) {
      const p = el('p', 'scope-lead');
      p.appendChild(this.inline(parseInline(m.description), ctx));
      h.appendChild(p);
    }
    if (m.author || m.date) {
      const by = el('div', 'scope-byline');
      if (m.author) {
        const a = el('span', 'scope-author');
        a.textContent = m.author;
        by.appendChild(a);
      }
      if (m.author && m.date) by.appendChild(el('span', 'scope-dot')).textContent = '·';
      if (m.date) {
        const t = document.createElement('time');
        t.dateTime = m.date;
        t.textContent = formatDate(m.date);
        by.appendChild(t);
      }
      h.appendChild(by);
    }
    return h;
  }

  // ---------------------------------------------------------------- blocks

  private inline(c: Parameters<typeof renderInline>[0], ctx: Ctx) {
    const world = ctx.world;
    const onRef: RefHandler = (w, path) => this.followRef(w ?? world?.id ?? null, path);
    return renderInline(c, onRef, { resolveHref: this.opts.resolveHref, footnotes: ctx.fn });
  }

  private blocks(bs: Block[], ctx: Ctx): DocumentFragment {
    const f = document.createDocumentFragment();
    for (const b of bs) {
      if (b.t === 'world') ctx.world = b.world;
      f.appendChild(this.block(b, ctx));
    }
    return f;
  }

  private block(b: Block, ctx: Ctx): Node {
    let e: HTMLElement;
    switch (b.t) {
      case 'heading': {
        e = document.createElement(`h${Math.min(6, b.level)}`);
        e.id = b.id;
        e.appendChild(this.inline(b.c, ctx));
        if (b.level > 1) {
          // The "#" is drawn by CSS (::before), so it is never copied with the heading text and
          // never shows unstyled. The link stays focusable and named for keyboard and screen readers.
          const a = el('a', 'scope-anchor') as HTMLAnchorElement;
          a.href = `#${b.id}`;
          a.setAttribute('aria-label', `Link to section “${inlineText(b.c)}”`);
          e.appendChild(a);
        }
        break;
      }
      case 'para':
        e = document.createElement('p');
        e.appendChild(this.inline(b.c, ctx));
        break;
      case 'quote':
        e = document.createElement('blockquote');
        e.appendChild(this.blocks(b.blocks, ctx));
        break;
      case 'callout': {
        e = el('aside', 'scope-callout');
        e.dataset.kind = b.kind;
        e.setAttribute('role', 'note');
        const title = el('div', 'scope-callout-title');
        title.append(el('span', 'scope-callout-icon'), CALLOUT_LABEL[b.kind]);
        const body = el('div', 'scope-callout-body');
        body.appendChild(this.blocks(b.blocks, ctx));
        e.append(title, body);
        break;
      }
      case 'list': {
        const ol = document.createElement(b.ordered ? 'ol' : 'ul');
        if (b.ordered && b.start !== 1) (ol as HTMLOListElement).start = b.start;
        if (b.items.some((it) => it.task !== null)) ol.classList.add('scope-tasks');
        for (const it of b.items) {
          const li = document.createElement('li');
          if (it.task !== null) {
            li.classList.add('scope-task');
            const box = document.createElement('input');
            box.type = 'checkbox';
            box.checked = it.task;
            box.disabled = true;
            box.setAttribute('aria-label', it.task ? 'Done' : 'Not done');
            li.appendChild(box);
            if (it.task) li.classList.add('done');
          }
          li.appendChild(this.inline(it.c, ctx));
          if (it.sub.length) li.appendChild(this.blocks(it.sub, ctx));
          ol.appendChild(li);
        }
        e = ol;
        break;
      }
      case 'deflist': {
        e = document.createElement('dl');
        for (const it of b.items) {
          const dt = document.createElement('dt');
          dt.appendChild(this.inline(it.term, ctx));
          e.appendChild(dt);
          for (const d of it.defs) {
            const dd = document.createElement('dd');
            dd.appendChild(this.inline(d, ctx));
            e.appendChild(dd);
          }
        }
        break;
      }
      case 'code':
        e = this.code(b);
        break;
      case 'rule':
        e = document.createElement('hr');
        break;
      case 'table':
        e = this.table(b, ctx);
        break;
      case 'details': {
        e = el('details', 'scope-details');
        const sum = document.createElement('summary');
        sum.appendChild(this.inline(b.summary, ctx));
        const body = el('div', 'scope-details-body');
        body.appendChild(this.blocks(b.blocks, ctx));
        e.append(sum, body);
        break;
      }
      case 'footnotes': {
        e = el('section', 'scope-footnotes');
        e.setAttribute('role', 'doc-endnotes');
        e.setAttribute('aria-label', 'Footnotes');
        const title = el('div', 'scope-footnotes-title');
        title.textContent = 'Footnotes';
        const ol = document.createElement('ol');
        for (const f of b.items) {
          const li = document.createElement('li');
          li.id = footnoteId(f.id);
          li.value = f.n;
          li.dataset.line = String(f.line);
          li.appendChild(this.blocks(f.blocks, ctx));
          const refs = ctx.fn.get(f.id) ?? 0;
          const backs = el('span', 'scope-fn-backs');
          for (let k = 1; k <= refs; k++) {
            const back = el('a', 'scope-fn-back') as HTMLAnchorElement;
            back.href = `#${footnoteRefId(f.id, k)}`;
            back.setAttribute('role', 'doc-backlink');
            back.setAttribute('aria-label', refs > 1 ? `Back to reference ${f.n}.${k}` : `Back to reference ${f.n}`);
            back.textContent = refs > 1 ? `↩${k}` : '↩';
            backs.appendChild(back);
          }
          // Back-links sit at the end of the footnote's last paragraph when there is one.
          const last = li.lastElementChild;
          if (last?.tagName === 'P') last.append(' ', backs);
          else li.appendChild(backs);
          ol.appendChild(li);
        }
        e.append(title, ol);
        break;
      }
      case 'figure': {
        e = el('figure', 'scope-figure');
        e.appendChild(imageEl(b.src, b.alt, null, { resolveHref: this.opts.resolveHref }));
        if (b.caption.length) {
          const cap = document.createElement('figcaption');
          cap.appendChild(this.inline(b.caption, ctx));
          e.appendChild(cap);
        }
        break;
      }
      case 'view':
        return this.view(b, ctx);
      case 'world':
        return this.world(b.world, b.line, ctx);
    }
    e.dataset.line = String(b.line);
    return e;
  }

  private table(b: Extract<Block, { t: 'table' }>, ctx: Ctx): HTMLElement {
    const fig = el('figure', 'scope-table-figure');
    const scroller = el('div', 'scope-table');
    const table = document.createElement('table');
    const thead = document.createElement('thead');
    const tr = document.createElement('tr');
    const sortable = b.rows.length > 1;
    const tbody = document.createElement('tbody');
    const original: HTMLTableRowElement[] = [];
    b.head.forEach((h, col) => {
      const th = document.createElement('th');
      th.scope = 'col';
      if (b.align[col]) th.dataset.align = b.align[col]!;
      // A header that holds a link cannot also be a sort button.
      if (sortable && !h.some((x) => x.t === 'link' || x.t === 'ref' || x.t === 'fnref')) {
        const btn = el('button', 'scope-sort') as HTMLButtonElement;
        btn.type = 'button';
        btn.appendChild(this.inline(h, ctx));
        btn.appendChild(el('span', 'scope-sort-icon')).setAttribute('aria-hidden', 'true');
        btn.title = 'Sort by this column';
        btn.addEventListener('click', () => sortTable(table, tbody, original, col, th));
        th.appendChild(btn);
      } else th.appendChild(this.inline(h, ctx));
      tr.appendChild(th);
    });
    thead.appendChild(tr);
    for (const r of b.rows) {
      const row = document.createElement('tr');
      r.forEach((cell, col) => {
        const td = document.createElement('td');
        if (b.align[col]) td.dataset.align = b.align[col]!;
        td.appendChild(this.inline(cell, ctx));
        row.appendChild(td);
      });
      tbody.appendChild(row);
      original.push(row);
    }
    table.append(thead);
    if (b.rows.length) table.append(tbody);
    else table.classList.add('head-only');
    scroller.appendChild(table);
    fig.appendChild(scroller);
    if (b.caption) {
      const cap = document.createElement('figcaption');
      cap.id = `scope-table-${b.line}`;
      cap.appendChild(this.inline(b.caption, ctx));
      table.setAttribute('aria-labelledby', cap.id);
      fig.appendChild(cap);
    }
    // A wide table scrolls inside its frame; make that frame reachable by keyboard.
    scroller.tabIndex = -1;
    queueMicrotask(() => {
      if (scroller.scrollWidth > scroller.clientWidth + 1) {
        scroller.tabIndex = 0;
        scroller.setAttribute('role', 'region');
        scroller.setAttribute('aria-label', b.caption ? inlineText(b.caption) : 'Table');
        scroller.classList.add('scrolls');
      }
    });
    return fig;
  }

  private code(b: Extract<Block, { t: 'code' }>): HTMLElement {
    const wrap = el('div', 'scope-code');
    const copy = el('button', 'scope-copy') as HTMLButtonElement;
    copy.type = 'button';
    copy.textContent = 'Copy';
    copy.setAttribute('aria-label', 'Copy code');
    copy.addEventListener('click', () => copyText(b.v, copy, pre));
    if (b.title || b.lang) {
      const head = el('div', 'scope-code-head');
      const t = el('span', 'scope-code-title');
      t.textContent = b.title ?? '';
      const l = el('span', 'scope-code-lang');
      l.textContent = b.lang ? (LANG_NAME[b.lang.toLowerCase()] ?? b.lang) : '';
      head.append(t, l, copy);
      wrap.appendChild(head);
    } else {
      copy.classList.add('floating');
      wrap.appendChild(copy);
    }
    const pre = document.createElement('pre');
    const c = document.createElement('code');
    if (b.lang) c.dataset.lang = b.lang;
    for (const tok of highlight(b.v, b.lang)) {
      if (!tok.c) c.appendChild(document.createTextNode(tok.v));
      else {
        const s = el('span', `tok-${tok.c}`);
        s.textContent = tok.v;
        c.appendChild(s);
      }
    }
    pre.appendChild(c);
    wrap.appendChild(pre);
    return wrap;
  }

  private viewerOptions(worldId: string, home?: string): ViewerOptions {
    const { onBlockClick, className, styleNonce, mounts, resolveHref, linkFor, deepLinks, toc, ...rest } = this.opts;
    const o: ViewerOptions = { wheel: 'gentle', ...rest };
    const lf = this.linkFor(worldId);
    if (lf) o.linkFor = lf;
    if (home) o.home = home;
    return o;
  }

  private world(w: World, line: number, ctx: Ctx): Node {
    // A hidden world is only seen through its embedded views.
    if (isHidden(w)) return document.createComment(` world ${w.id} (hidden) `);
    const old = ctx.keep.get(w.id);
    if (old) {
      ctx.keep.delete(w.id);
      old.setWorld(w);
      this.viewers.set(w.id, old);
      const fig = old.el.parentElement!;
      (fig.querySelector('figcaption') as HTMLElement).textContent = w.title;
      fig.dataset.line = String(line);
      setHeight(old.el, w.attrs.height, 62);
      fitHeight(old.el, old);
      return fig;
    }
    const fig = el('figure', 'scope-world');
    fig.id = `world-${w.id}`;
    fig.dataset.line = String(line);
    const host = document.createElement('div');
    setHeight(host, w.attrs.height, 62);
    const cap = document.createElement('figcaption');
    cap.textContent = w.title;
    fig.append(host, cap);
    this.spawn(w.id, host, w, this.viewerOptions(w.id));
    return fig;
  }

  private view(b: Extract<Block, { t: 'view' }>, ctx: Ctx): Node {
    const w = b.world ? (this.doc.worlds.find((x) => x.id === b.world) ?? null) : ctx.world;
    const idx = w ? (b.path ? findNode(w, b.path) : 0) : -1;
    if (!w || idx < 0) {
      const miss = el('figure', 'scope-figure scope-missing');
      miss.dataset.line = String(b.line);
      miss.textContent = !w ? `No world${b.world ? ` “${b.world}”` : ''} to show here.` : `No node “${b.path}” in “${w.title}”.`;
      return miss;
    }
    const node = w.nodes[idx];
    const base = `view:${w.id}/${node.path}`;
    const n = (ctx.seen.get(base) ?? 0) + 1;
    ctx.seen.set(base, n);
    const key = `${base}#${n}`;
    if (!this.firstView.has(w.id)) this.firstView.set(w.id, key);
    const caption = b.caption ?? (idx === 0 ? w.title : node.label);
    const old = ctx.keep.get(key);
    if (old) {
      ctx.keep.delete(key);
      old.setWorld(w);
      this.viewers.set(key, old);
      const fig = old.el.parentElement!;
      (fig.querySelector('figcaption') as HTMLElement).textContent = caption;
      fig.dataset.line = String(b.line);
      setHeight(old.el, b.attrs.height, 42);
      fitHeight(old.el, old);
      return fig;
    }
    const fig = el('figure', 'scope-world scope-view');
    fig.dataset.line = String(b.line);
    fig.dataset.world = w.id;
    fig.dataset.path = node.path;
    const host = document.createElement('div');
    setHeight(host, b.attrs.height, 42);
    const cap = document.createElement('figcaption');
    cap.textContent = caption;
    fig.append(host, cap);
    this.spawn(key, host, w, this.viewerOptions(w.id, node.path || undefined));
    return fig;
  }

  /** Viewers must be in the DOM to size, so they are created in a microtask. */
  private spawn(key: string, host: HTMLElement, w: World, o: ViewerOptions) {
    this.viewers.set(key, null as unknown as WorldViewer);
    queueMicrotask(() => {
      if (!host.isConnected || this.disposed || this.viewers.get(key) !== null) return;
      const v = new WorldViewer(host, w, o);
      this.viewers.set(key, v);
      fitHeight(host, v);
    });
  }

  // ---------------------------------------------------------------- contents

  private buildToc() {
    this.io?.disconnect();
    this.io = null;
    this.tocLinks.clear();
    this.toc.replaceChildren();
    const heads = Array.from(this.article.querySelectorAll<HTMLElement>(':scope > h2[id], :scope > h3[id]'));
    const show = heads.length >= 3 && this.doc.meta.toc?.toLowerCase() !== 'false' && this.opts.toc !== false;
    this.page.classList.toggle('has-toc', show);
    this.tocHeads = show ? heads : [];
    if (!show) return;
    const title = el('div', 'scope-toc-title');
    title.textContent = 'On this page';
    const list = el('ol', 'scope-toc-list');
    for (const h of heads) {
      const li = el('li', `lvl-${h.tagName[1]}`);
      const a = el('a') as HTMLAnchorElement;
      a.href = `#${h.id}`;
      a.textContent = headingText(h);
      li.appendChild(a);
      list.appendChild(li);
      this.tocLinks.set(h.id, a);
    }
    this.toc.append(title, list);
    this.toc.onclick = (ev) => {
      const a = (ev.target as HTMLElement).closest('a');
      if (!a) return;
      ev.preventDefault();
      this.navigate(decodeURIComponent(a.hash.slice(1)));
    };
    if (typeof IntersectionObserver === 'function') {
      this.io = new IntersectionObserver(() => this.syncToc(), { rootMargin: '0px 0px -65% 0px' });
      for (const h of heads) this.io.observe(h);
    }
    this.syncToc();
  }

  private syncToc() {
    if (!this.tocHeads.length) return;
    const line = innerHeight * 0.35;
    let active = this.tocHeads[0];
    for (const h of this.tocHeads) {
      if (h.getBoundingClientRect().top <= line) active = h;
      else break;
    }
    for (const [id, a] of this.tocLinks) a.classList.toggle('active', id === active.id);
  }

  // ---------------------------------------------------------------- links & navigation

  private linkFor(worldId: string): ((path: string) => string) | undefined {
    const custom = this.opts.linkFor;
    if (custom === null) return undefined;
    if (custom) return (path) => custom(worldId, path);
    if (this.opts.deepLinks === false) return undefined;
    try {
      if (!/^(https?|file):$/.test(location.protocol)) return undefined;
    } catch {
      return undefined;
    }
    return (path) => {
      const base = location.href.split('#')[0];
      return `${base}#${encodeURI(worldId)}${path ? '/' + encodeURI(path) : ''}`;
    };
  }

  private onHash = () => this.applyHash(true);

  private applyHash(smooth: boolean) {
    let h = '';
    try {
      h = decodeURIComponent(location.hash.slice(1));
    } catch {
      return;
    }
    if (h) this.navigate(h, smooth, false);
  }

  /**
   * Go to `#target` without the `#`: a heading id, a world id (frames the whole world) or `world/path`.
   * Returns false if nothing matched.
   */
  navigate(target: string, smooth = true, writeHash = true): boolean {
    const slash = target.indexOf('/');
    if (slash < 0) {
      const h = this.article.querySelector<HTMLElement>(`[id="${cssEscape(target)}"]`);
      if (h && !h.classList.contains('scope-world')) {
        h.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
        if (writeHash) this.setHash(target);
        return true;
      }
    }
    const worldId = slash < 0 ? target : target.slice(0, slash);
    const path = slash < 0 ? '' : target.slice(slash + 1);
    const w = this.doc.worlds.find((x) => x.id === worldId);
    if (!w || (isHidden(w) && !this.firstView.has(w.id))) return false;
    const go = () => {
      const v = this.viewerFor(w.id);
      if (!v) return;
      if (!smooth) v.el.parentElement?.scrollIntoView({ block: 'center' });
      this.followRef(w.id, path, { focus: false });
    };
    if (this.viewerFor(w.id)) go();
    else this.afterViewers(go);
    if (writeHash) this.setHash(target);
    return true;
  }

  private setHash(h: string) {
    if (this.opts.deepLinks === false) return;
    try {
      history.replaceState(history.state, '', `#${encodeURI(h)}`);
    } catch {
      /* sandboxed frames and webviews may refuse */
    }
  }

  /** Run after pending viewers exist and have been sized (microtask, then two frames). */
  private afterViewers(fn: () => void) {
    queueMicrotask(() => {
      let done = false;
      const run = () => {
        if (done || this.disposed) return;
        done = true;
        fn();
      };
      requestAnimationFrame(() => requestAnimationFrame(run));
      setTimeout(run, 250); // rAF does not run in background tabs
    });
  }

  private onArticleClick = (ev: MouseEvent) => {
    if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
    const a = (ev.target as HTMLElement).closest?.('a');
    if (!a || a.classList.contains('scope-ref')) return;
    const href = a.getAttribute('href') ?? '';
    if (!href.startsWith('#') || href.length < 2) return;
    let target = href.slice(1);
    try {
      target = decodeURIComponent(target);
    } catch {
      /* keep raw */
    }
    if (this.navigate(target)) ev.preventDefault();
  };

  private onArticleDblClick = (ev: MouseEvent) => {
    if (!this.opts.onBlockClick) return;
    const t = ev.target as HTMLElement;
    if (t.closest?.('.scope-world')) return;
    const b = t.closest?.<HTMLElement>('[data-line]');
    if (b) this.opts.onBlockClick(Number(b.dataset.line));
  };

  /**
   * Scroll to a world and fly its camera to a node. `focus: false` leaves keyboard focus
   * where it is (e.g. in an editor driving the preview); `inspect: false` highlights the node
   * without opening its details. Returns false if nothing matched.
   */
  followRef(worldId: string | null, path: string, opts: { focus?: boolean; inspect?: boolean } = {}): boolean {
    const w = this.doc.worlds.find((x) => x.id === worldId) ?? this.doc.worlds[0];
    if (!w) return false;
    const v = this.viewerFor(w.id);
    if (!v) return false;
    const idx = path ? findNode(w, path) : 0;
    if (idx < 0) return false;
    const fig = v.el.parentElement!;
    const r = fig.getBoundingClientRect();
    if (r.bottom < 80 || r.top > innerHeight - 80) fig.scrollIntoView({ behavior: 'smooth', block: 'center' });
    v.select(idx === 0 ? -1 : idx, opts);
    v.flyTo(idx);
    if (opts.focus !== false) v.el.focus({ preventScroll: true });
    return true;
  }

  /** The viewer that shows a world: its own figure, else (hidden worlds) its first embedded view. */
  private viewerFor(worldId: string): WorldViewer | null {
    const own = this.viewers.get(worldId);
    if (own) return own;
    const key = this.firstView.get(worldId);
    return (key && this.viewers.get(key)) || null;
  }

  // ---------------------------------------------------------------- print

  /** Canvases do not print reliably: swap in a snapshot of each one for the duration of printing. */
  private printOpened: HTMLDetailsElement[] = [];

  private beforePrint = () => {
    this.afterPrint();
    // Closed sections would print as just their summary.
    for (const d of Array.from(this.article.querySelectorAll<HTMLDetailsElement>('details:not([open])'))) {
      d.open = true;
      this.printOpened.push(d);
    }
    for (const v of this.viewers.values()) {
      if (!v) continue;
      try {
        const img = el('img', 'scope-print-img') as HTMLImageElement;
        img.src = v.snapshot('light'); // paper is white, whatever the screen theme
        img.alt = v.el.parentElement?.querySelector('figcaption')?.textContent ?? '';
        v.el.before(img);
      } catch {
        /* tainted or zero-sized canvas */
      }
    }
  };

  private afterPrint = () => {
    for (const img of Array.from(this.root.querySelectorAll('.scope-print-img'))) img.remove();
    for (const d of this.printOpened) d.open = false;
    this.printOpened = [];
  };

  /** Re-read theme (data-theme / CSS variables / color scheme) in every viewer. */
  refreshTheme() {
    for (const v of this.viewers.values()) v?.setTheme('auto');
  }

  destroy() {
    this.disposed = true;
    removeEventListener('beforeprint', this.beforePrint);
    removeEventListener('afterprint', this.afterPrint);
    removeEventListener('hashchange', this.onHash);
    this.io?.disconnect();
    for (const v of this.viewers.values()) v?.destroy();
    this.viewers.clear();
    this.root.replaceChildren();
  }
}

function el(tag: string, cls?: string): HTMLElement {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  return e;
}

function setHeight(e: HTMLElement, attr: string | undefined, fallback: number) {
  const h = Number(attr);
  const own = Number.isFinite(h) && h > 10;
  e.style.height = `${own ? Math.min(h, 100) : fallback}vh`;
  e.style.width = e.style.maxHeight = e.style.minHeight = e.style.aspectRatio = '';
  e.dataset.auto = own ? '' : String(fallback);
}

/** Without a height of its own, a wide diagram takes the height it needs instead of leaving a gap above and below. */
function fitHeight(e: HTMLElement, v: WorldViewer) {
  if (!e.dataset.auto) return;
  const r = v.homeAspect();
  if (!(r > 0)) return;
  e.style.maxHeight = `${e.dataset.auto}vh`;
  e.style.minHeight = `min(300px, ${e.dataset.auto}vh)`;
  e.style.aspectRatio = String(+(r * 0.78).toFixed(3)); // room for the controls
  e.style.width = '100%';
  e.style.height = 'auto';
}

/** Numbers (with optional sign, currency, thousands separators, unit or %) sort numerically. */
function sortKey(text: string): { n: number | null; s: string } {
  const s = text.trim();
  const m = /^[-+−]?\s*[$€£¥]?\s*-?(\d[\d,\u00a0\u202f ]*)?(\.\d+)?\s*(%|[a-zA-Zµ]{1,3})?$/.exec(s);
  if (!m || !/\d/.test(s)) return { n: null, s };
  const n = parseFloat(s.replace(/−/g, '-').replace(/[^\d.-]/g, ''));
  return { n: Number.isFinite(n) ? n : null, s };
}

const collator = typeof Intl !== 'undefined' ? new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }) : null;

/**
 * The order rows take when sorted by a column whose cell texts are `texts`: numbers numerically
 * (before text), text with a numeric-aware collation, empty cells always last, ties in source order.
 */
export function tableSortOrder(texts: string[], dir: 1 | -1): number[] {
  const keyed = texts.map((t, i) => ({ i, k: sortKey(t) }));
  keyed.sort((a, b) => {
    const ea = !a.k.s;
    const eb = !b.k.s;
    if (ea !== eb) return ea ? 1 : -1;
    let c: number;
    if (a.k.n !== null && b.k.n !== null) c = a.k.n - b.k.n;
    else if (a.k.n !== null) c = -1;
    else if (b.k.n !== null) c = 1;
    else c = collator ? collator.compare(a.k.s, b.k.s) : a.k.s < b.k.s ? -1 : a.k.s > b.k.s ? 1 : 0;
    return c * dir || a.i - b.i;
  });
  return keyed.map((x) => x.i);
}

/** Click a header: ascending, then descending, toggling. */
function sortTable(table: HTMLTableElement, tbody: HTMLElement, original: HTMLTableRowElement[], col: number, th: HTMLElement) {
  const dir = th.getAttribute('aria-sort') === 'ascending' ? -1 : 1;
  for (const h of Array.from(table.tHead?.rows[0]?.cells ?? [])) h.removeAttribute('aria-sort');
  th.setAttribute('aria-sort', dir === 1 ? 'ascending' : 'descending');
  const order = tableSortOrder(original.map((r) => r.cells[col]?.textContent ?? ''), dir);
  tbody.replaceChildren(...order.map((i) => original[i]));
}

function headingText(h: HTMLElement): string {
  let s = '';
  for (const n of Array.from(h.childNodes)) if (!(n instanceof HTMLElement && n.classList.contains('scope-anchor'))) s += n.textContent;
  return s.trim();
}

function cssEscape(s: string): string {
  return typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(s) : s.replace(/["\\]/g, '\\$&');
}

/** `2026-12-01` → a localized long date; anything else is shown as written. */
function formatDate(s: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim());
  if (!m) return s;
  try {
    return new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }).format(
      Date.UTC(+m[1], +m[2] - 1, +m[3]),
    );
  } catch {
    return s;
  }
}

function copyText(text: string, btn: HTMLButtonElement, pre: HTMLElement) {
  const done = (label: string) => {
    btn.textContent = label;
    btn.classList.add('done');
    setTimeout(() => {
      btn.textContent = 'Copy';
      btn.classList.remove('done');
    }, 1600);
  };
  const fallback = () => {
    // Select the code so the reader can copy it themselves.
    try {
      const r = document.createRange();
      r.selectNodeContents(pre);
      const sel = getSelection();
      sel?.removeAllRanges();
      sel?.addRange(r);
      done(/Mac|iP/.test(navigator.platform) ? 'Press ⌘C' : 'Press Ctrl+C');
    } catch {
      done('Copy failed');
    }
  };
  try {
    const p = navigator.clipboard?.writeText(text);
    if (p) p.then(() => done('Copied'), fallback);
    else fallback();
  } catch {
    fallback();
  }
}
