// Standalone single-file HTML: viewer + source inlined, opens offline in any browser.
import { parse, inlineText } from '@scope/core';
import { viewerSource } from './viewer.ts';

export type HtmlOptions = {
  /** Fallback title when the document has neither a `title:` nor an H1. */
  fallbackTitle?: string;
  /** Dev server mode: subscribe to `/__scope/events` and update in place. */
  live?: boolean;
};

export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** A JS string literal that is safe inside <script>: every `<` escaped, so no `</script` and no `<!--`. */
export const scriptString = (s: string) => JSON.stringify(s).replace(/</g, '\\u003c');

/** Inline code must not close its own <script> element. */
export const scriptCode = (js: string) => js.replace(/<\/(script)/gi, '<\\/$1');

export function documentTitle(src: string, fallback = 'Scope'): string {
  const doc = parse(src);
  const h1 = doc.blocks.find((b) => b.t === 'heading' && b.level === 1);
  return doc.meta.title || (h1 && h1.t === 'heading' ? inlineText(h1.c) : '') || fallback;
}

export function renderHtml(src: string, opts: HtmlOptions = {}): string {
  const doc = parse(src);
  const title = documentTitle(src, opts.fallbackTitle);
  const theme = doc.meta.theme === 'dark' || doc.meta.theme === 'light' ? doc.meta.theme : null;
  const description = doc.meta.description;
  const live = opts.live
    ? `
const es = new EventSource('/__scope/events');
const banner = document.getElementById('scope-host-errors');
es.addEventListener('source', (e) => {
  const m = JSON.parse(e.data);
  view.update(m.src);
  document.title = m.title;
  banner.textContent = m.problems.join('\\n');
  banner.hidden = !m.problems.length;
});`
    : '';
  return `<!doctype html>
<html lang="en"${theme ? ` data-theme="${theme}"` : ''}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="generator" content="scope">
<title>${escapeHtml(title)}</title>
${description ? `<meta name="description" content="${escapeHtml(description)}">\n` : ''}<style>
  html { background: #fff; color-scheme: light dark; }
  @media (prefers-color-scheme: dark) { html:not([data-theme=light]) { background: #16181c; } }
  html[data-theme=dark] { background: #16181c; }
  body { margin: 0; }
  #scope-doc { min-height: 100vh; }
  #scope-host-errors { position: fixed; bottom: 12px; left: 12px; right: 12px; z-index: 10; margin: 0; padding: 10px 14px;
    font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; white-space: pre-wrap;
    background: #fee2e2; color: #991b1b; border-radius: 8px; box-shadow: 0 4px 18px rgba(0,0,0,.15); }
</style>
</head>
<body>
<div id="scope-doc"></div>
${opts.live ? '<pre id="scope-host-errors" hidden></pre>\n' : ''}<script>${scriptCode(viewerSource())}</script>
<script>
const view = Scope.render(document.getElementById('scope-doc'), ${scriptString(src)});${live}
</script>
</body>
</html>
`;
}
