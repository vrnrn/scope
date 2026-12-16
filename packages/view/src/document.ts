import { expandMounts, findNode, parse, sourceOf, type Block, type MountHost, type ScopeDoc, type World } from '@scope/core';
import { renderInline } from './inline-html.ts';
import { WorldViewer, type ViewerOptions } from './viewer.ts';
import { injectStyles } from './styles.ts';

export type DocumentOptions = ViewerOptions & {
  /** Called when a block is clicked; useful for "reveal source line". */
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
};

/**
 * Renders a whole .scope document into `root`: prose as HTML, worlds as live canvases.
 * Call `update(src)` on edits — worlds are reused (camera preserved) when their id matches.
 */
export class ScopeDocumentView {
  root: HTMLElement;
  doc!: ScopeDoc;
  viewers = new Map<string, WorldViewer>();
  private opts: DocumentOptions;
  private article: HTMLElement;
  private diag: HTMLElement;

  constructor(root: HTMLElement, src: string, opts: DocumentOptions = {}) {
    injectStyles(root.getRootNode() as Document | ShadowRoot, opts.styleNonce);
    this.root = root;
    this.opts = opts;
    root.classList.add('scope-doc');
    if (opts.className) root.classList.add(opts.className);
    if (opts.theme && opts.theme !== 'auto') root.dataset.theme = opts.theme;
    this.article = document.createElement('article');
    this.diag = document.createElement('div');
    this.diag.className = 'scope-diagnostics';
    root.append(this.diag, this.article);
    this.update(src);
  }

  update(src: string) {
    if (this.opts.mounts) src = sourceOf(expandMounts(this.opts.mounts.file, this.opts.mounts.host, src));
    const doc = parse(src);
    this.doc = doc;
    const theme = doc.meta.theme as DocumentOptions['theme'] | undefined;
    if (theme && theme !== 'auto' && !this.opts.theme) this.root.dataset.theme = theme;

    const keep = new Map(this.viewers);
    this.viewers.clear();
    const frag = document.createDocumentFragment();
    if (doc.meta.title && !doc.blocks.some((b) => b.t === 'heading' && b.level === 1)) {
      const h = document.createElement('h1');
      h.textContent = doc.meta.title;
      frag.appendChild(h);
    }
    let lastWorld: World | null = doc.worlds[0] ?? null;
    for (const b of doc.blocks) {
      if (b.t === 'world') lastWorld = b.world;
      frag.appendChild(this.block(b, lastWorld, keep));
    }
    for (const [, v] of keep) v?.destroy();
    // reuse figure elements: move them into the new tree
    this.article.replaceChildren(frag);

    this.diag.replaceChildren();
    for (const d of doc.diagnostics.slice(0, 20)) {
      const p = document.createElement('div');
      p.className = `scope-diag ${d.severity}`;
      p.textContent = `Line ${d.line}: ${d.message}`;
      p.addEventListener('click', () => this.opts.onBlockClick?.(d.line));
      this.diag.appendChild(p);
    }
  }

  private block(b: Block, ctxWorld: World | null, keep: Map<string, WorldViewer>): Node {
    const onRef = (world: string | null, path: string) => this.followRef(world ?? ctxWorld?.id ?? null, path);
    let el: HTMLElement;
    switch (b.t) {
      case 'heading':
        el = document.createElement(`h${b.level}`);
        el.id = b.id;
        el.appendChild(renderInline(b.c, onRef));
        break;
      case 'para':
        el = document.createElement('p');
        el.appendChild(renderInline(b.c, onRef));
        break;
      case 'quote':
        el = document.createElement('blockquote');
        el.appendChild(renderInline(b.c, onRef));
        break;
      case 'list':
        el = document.createElement(b.ordered ? 'ol' : 'ul');
        for (const it of b.items) {
          const li = document.createElement('li');
          li.appendChild(renderInline(it, onRef));
          el.appendChild(li);
        }
        break;
      case 'code': {
        el = document.createElement('pre');
        const c = document.createElement('code');
        c.textContent = b.v;
        if (b.lang) c.dataset.lang = b.lang;
        el.appendChild(c);
        break;
      }
      case 'rule':
        el = document.createElement('hr');
        break;
      case 'table': {
        el = document.createElement('table');
        const thead = document.createElement('thead');
        const tr = document.createElement('tr');
        for (const h of b.head) {
          const th = document.createElement('th');
          th.appendChild(renderInline(h, onRef));
          tr.appendChild(th);
        }
        thead.appendChild(tr);
        const tbody = document.createElement('tbody');
        for (const r of b.rows) {
          const row = document.createElement('tr');
          for (const c of r) {
            const td = document.createElement('td');
            td.appendChild(renderInline(c, onRef));
            row.appendChild(td);
          }
          tbody.appendChild(row);
        }
        el.append(thead, tbody);
        break;
      }
      case 'world': {
        const w = b.world;
        const old = keep.get(w.id);
        if (old) {
          keep.delete(w.id);
          old.setWorld(w);
          this.viewers.set(w.id, old);
          const fig = old.el.parentElement!;
          (fig.querySelector('figcaption') as HTMLElement).textContent = w.title;
          fig.dataset.line = String(b.line);
          setHeight(old.el, w);
          return fig;
        }
        const fig = document.createElement('figure');
        fig.className = 'scope-world';
        fig.id = `world-${w.id}`;
        fig.dataset.line = String(b.line);
        const host = document.createElement('div');
        setHeight(host, w);
        const cap = document.createElement('figcaption');
        cap.textContent = w.title;
        fig.append(host, cap);
        // must be in the DOM to size; defer creation
        queueMicrotask(() => {
          if (!host.isConnected) return;
          const v = new WorldViewer(host, w, { wheel: 'gentle', ...this.opts });
          this.viewers.set(w.id, v);
        });
        this.viewers.set(w.id, null as unknown as WorldViewer);
        return fig;
      }
    }
    el.dataset.line = String(b.line);
    if (this.opts.onBlockClick) el.addEventListener('dblclick', () => this.opts.onBlockClick!(b.line));
    return el;
  }

  /**
   * Scroll to a world and fly its camera to a node. `focus: false` leaves keyboard focus
   * where it is (e.g. in an editor driving the preview). Returns false if nothing matched.
   */
  followRef(worldId: string | null, path: string, opts: { focus?: boolean } = {}): boolean {
    const w = this.doc.worlds.find((x) => x.id === worldId) ?? this.doc.worlds[0];
    if (!w) return false;
    const v = this.viewers.get(w.id);
    if (!v) return false;
    const idx = path ? findNode(w, path) : 0;
    if (idx < 0) return false;
    const fig = v.el.parentElement!;
    const r = fig.getBoundingClientRect();
    if (r.bottom < 80 || r.top > innerHeight - 80) fig.scrollIntoView({ behavior: 'smooth', block: 'center' });
    v.select(idx === 0 ? -1 : idx);
    v.flyTo(idx);
    if (opts.focus !== false) v.el.focus({ preventScroll: true });
    return true;
  }

  /** Re-read theme (data-theme / CSS variables / color scheme) in every viewer. */
  refreshTheme() {
    for (const v of this.viewers.values()) v?.setTheme('auto');
  }

  destroy() {
    for (const v of this.viewers.values()) v?.destroy();
    this.root.replaceChildren();
  }
}

function setHeight(el: HTMLElement, w: World) {
  const h = Number(w.attrs.height);
  el.style.height = `${Number.isFinite(h) && h > 10 ? h : 62}vh`;
}
