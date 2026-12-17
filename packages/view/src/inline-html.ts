import type { Inline } from '@scope/core';

export type RefHandler = (world: string | null, path: string, el: HTMLElement) => void;
export type InlineOptions = {
  /** Rewrites link hrefs and image srcs (e.g. `other.scope` → `other.html` in a built site). */
  resolveHref?: (href: string) => string;
  /**
   * Footnote references seen so far, by id. Gives each reference a unique id (`fnref-x`, `fnref-x-2`, …)
   * so the footnote can link back to it. Pass one map per rendered document.
   */
  footnotes?: Map<string, number>;
};

/** Element id of a footnote, and of the k-th (1-based) reference to it. */
export const footnoteId = (id: string) => `fn-${id}`;
export const footnoteRefId = (id: string, k: number) => `fnref-${id}${k > 1 ? `-${k}` : ''}`;

/** Build DOM for inline content. Never uses innerHTML with source text. */
export function renderInline(c: Inline[], onRef: RefHandler, opts: InlineOptions = {}): DocumentFragment {
  const f = document.createDocumentFragment();
  for (const x of c) f.appendChild(inlineNode(x, onRef, opts));
  return f;
}

/** Links keep relative URLs and http(s)/mailto/tel; any other scheme (javascript:, vbscript:, data:, …) becomes "#". */
export function safeHref(href: string): string {
  const h = href.trim();
  const m = /^([a-z][\w+.-]*):/i.exec(h.replace(/[\s\0-\x1f]/g, ''));
  if (m && !/^(https?|mailto|tel)$/i.test(m[1])) return '#';
  return h;
}

/** Image sources: like links, plus inline raster data URLs. */
export function safeSrc(src: string): string {
  const s = src.trim();
  if (/^data:image\/(png|jpe?g|gif|webp|avif);base64,/i.test(s)) return s;
  const h = safeHref(s);
  return h === '#' ? '' : h;
}

function resolved(href: string, opts: InlineOptions): string {
  if (!opts.resolveHref) return href;
  try {
    return opts.resolveHref(href);
  } catch {
    return href;
  }
}

export function imageEl(src: string, alt: string, title: string | null, opts: InlineOptions): HTMLImageElement {
  const e = document.createElement('img');
  const s = safeSrc(resolved(src, opts));
  if (s) e.src = s;
  e.alt = alt;
  if (title) e.title = title;
  e.loading = 'lazy';
  e.decoding = 'async';
  return e;
}

function inlineNode(x: Inline, onRef: RefHandler, opts: InlineOptions): Node {
  switch (x.t) {
    case 'text':
      return document.createTextNode(x.v);
    case 'code': {
      const e = document.createElement('code');
      e.textContent = x.v;
      return e;
    }
    case 'strong':
    case 'em': {
      const e = document.createElement(x.t);
      e.appendChild(renderInline(x.c, onRef, opts));
      return e;
    }
    case 'strike':
    case 'mark': {
      const e = document.createElement(x.t === 'strike' ? 'del' : 'mark');
      e.appendChild(renderInline(x.c, onRef, opts));
      return e;
    }
    case 'br':
      return document.createElement('br');
    case 'fnref': {
      const sup = document.createElement('sup');
      sup.className = 'scope-fnref';
      const a = document.createElement('a');
      const k = (opts.footnotes?.get(x.id) ?? 0) + 1;
      opts.footnotes?.set(x.id, k);
      a.id = footnoteRefId(x.id, k);
      a.href = `#${footnoteId(x.id)}`;
      a.setAttribute('role', 'doc-noteref');
      a.setAttribute('aria-label', `Footnote ${x.n}`);
      a.textContent = String(x.n);
      sup.appendChild(a);
      return sup;
    }
    case 'image':
      return imageEl(x.src, x.alt, x.title, opts);
    case 'link': {
      const e = document.createElement('a');
      const href = x.href.startsWith('#') ? x.href : resolved(x.href, opts);
      e.href = safeHref(href);
      if (x.title) e.title = x.title;
      if (/^https?:/i.test(href)) {
        e.target = '_blank';
        e.rel = 'noopener noreferrer';
      }
      e.appendChild(renderInline(x.c, onRef, opts));
      return e;
    }
    case 'ref': {
      const e = document.createElement('a');
      e.className = 'scope-ref';
      e.href = '#';
      e.dataset.path = x.path;
      if (x.world) e.dataset.world = x.world;
      e.textContent = x.text ?? (x.path.split('.').pop() || x.world || x.path);
      e.addEventListener('click', (ev) => {
        ev.preventDefault();
        onRef(x.world, x.path, e);
      });
      return e;
    }
  }
}
