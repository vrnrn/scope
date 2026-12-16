import type { Inline } from '@scope/core';

export type RefHandler = (world: string | null, path: string, el: HTMLElement) => void;

/** Build DOM for inline content. Never uses innerHTML with source text. */
export function renderInline(c: Inline[], onRef: RefHandler): DocumentFragment {
  const f = document.createDocumentFragment();
  for (const x of c) f.appendChild(inlineNode(x, onRef));
  return f;
}

function inlineNode(x: Inline, onRef: RefHandler): Node {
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
      e.appendChild(renderInline(x.c, onRef));
      return e;
    }
    case 'link': {
      const e = document.createElement('a');
      const safe = /^(https?:|mailto:|#|\.{0,2}\/|[\w-]+\.[\w-]+)/i.test(x.href) && !/^javascript:/i.test(x.href);
      e.href = safe ? x.href : '#';
      e.rel = 'noopener noreferrer';
      if (/^https?:/i.test(x.href)) e.target = '_blank';
      e.appendChild(renderInline(x.c, onRef));
      return e;
    }
    case 'ref': {
      const e = document.createElement('a');
      e.className = 'scope-ref';
      e.href = '#';
      e.dataset.path = x.path;
      if (x.world) e.dataset.world = x.world;
      e.textContent = x.text ?? x.path.split('.').pop()!;
      e.addEventListener('click', (ev) => {
        ev.preventDefault();
        onRef(x.world, x.path, e);
      });
      return e;
    }
  }
}
