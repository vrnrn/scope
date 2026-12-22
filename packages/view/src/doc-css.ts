/** Callout icons, drawn with CSS masks so they take the callout's colour. */
const svg = (body: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'>${body}</svg>`,
  )}")`;
const ICONS: Record<string, string> = {
  note: svg(`<circle cx='8' cy='8' r='6.25'/><path d='M8 7.25v3.75'/><circle cx='8' cy='5' r='.4' fill='black'/>`),
  tip: svg(`<path d='M6 12.5h4M6.5 14.5h3M8 1.75a4.25 4.25 0 0 0-2.4 7.76c.35.24.6.62.6 1.05v.44h3.6v-.44c0-.43.25-.81.6-1.05A4.25 4.25 0 0 0 8 1.75z'/>`),
  important: svg(`<path d='M2.25 3.25a1 1 0 0 1 1-1h9.5a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H8.5L5.25 14v-2.75h-2a1 1 0 0 1-1-1z'/><path d='M8 4.75v3'/><circle cx='8' cy='9.4' r='.4' fill='black'/>`),
  warning: svg(`<path d='M7.13 2.5a1 1 0 0 1 1.74 0l5.4 9.6a1 1 0 0 1-.87 1.5H2.6a1 1 0 0 1-.87-1.5z'/><path d='M8 6.25v3'/><circle cx='8' cy='11.2' r='.4' fill='black'/>`),
  danger: svg(`<path d='M5.4 1.75h5.2l3.65 3.65v5.2l-3.65 3.65H5.4L1.75 10.6V5.4z'/><path d='M8 4.75v3.75'/><circle cx='8' cy='10.9' r='.4' fill='black'/>`),
  decision: svg(`<circle cx='8' cy='8' r='6.25'/><path d='M5.25 8.25l1.9 1.9 3.6-4.1'/>`),
};

const LIGHT_VARS = `
  --scope-bg: #f7f7f5; --scope-fg: #1d2026; --scope-muted: #6b7280; --scope-line: rgba(0,0,0,.09);
  --scope-accent: #2563eb; --scope-paper: #ffffff; --scope-code: rgba(0,0,0,.045);
  --scope-soft: #f6f7f9; --scope-code-bg: #f7f8fa; --scope-code-line: rgba(0,0,0,.07);
  --scope-tok-kw: #a626a4; --scope-tok-str: #3f7d1a; --scope-tok-com: #8a8f98; --scope-tok-num: #b45309;
  --scope-tok-type: #0e7490; --scope-tok-fn: #2557c9; --scope-tok-lit: #c2410c; --scope-tok-key: #9f1239;
  --scope-tok-var: #b4235a; --scope-tok-attr: #7c5a10; --scope-tok-tag: #7c3aed; --scope-tok-note: #6b7280; --scope-tok-meta: #64748b;
  --scope-c-note: #2563eb; --scope-c-tip: #15803d; --scope-c-important: #7c3aed; --scope-c-warning: #b45309;
  --scope-c-danger: #dc2626; --scope-c-decision: #0f766e; --scope-callout-mix: 6%;`;
const DARK_VARS = `
  --scope-bg: #101215; --scope-fg: #e8e9ec; --scope-muted: #9aa1ad; --scope-line: rgba(255,255,255,.1);
  --scope-accent: #60a5fa; --scope-paper: #16181c; --scope-code: rgba(255,255,255,.07);
  --scope-soft: #1c1f24; --scope-code-bg: #1b1e23; --scope-code-line: rgba(255,255,255,.08);
  --scope-tok-kw: #d19af5; --scope-tok-str: #a5d68a; --scope-tok-com: #7d8590; --scope-tok-num: #f5b06b;
  --scope-tok-type: #67d3e6; --scope-tok-fn: #82aaff; --scope-tok-lit: #fb923c; --scope-tok-key: #f19cb4;
  --scope-tok-var: #f38ba8; --scope-tok-attr: #e3c27a; --scope-tok-tag: #c4a5ff; --scope-tok-note: #9aa1ad; --scope-tok-meta: #94a3b8;
  --scope-c-note: #60a5fa; --scope-c-tip: #4ade80; --scope-c-important: #b197fc; --scope-c-warning: #fbbf24;
  --scope-c-danger: #f87171; --scope-c-decision: #2dd4bf; --scope-callout-mix: 9%;`;

/** Document (prose) styles. */
export const DOC_CSS = /* css */ `
.scope-doc {${LIGHT_VARS}
  --scope-font: Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  --scope-mono: ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace;
  color: var(--scope-fg); background: var(--scope-paper); container: scope-doc / inline-size;
  font: 16px/1.65 var(--scope-font); -webkit-font-smoothing: antialiased; text-rendering: optimizeLegibility;
}
@media (prefers-color-scheme: dark) {
  .scope-doc:not([data-theme=light]) {${DARK_VARS} }
}
.scope-doc[data-theme=dark] {${DARK_VARS} }

/* ---- page layout: article, plus a contents sidebar when wide enough ---- */
.scope-doc article { max-width: 760px; margin: 0 auto; padding: 56px 28px 120px; }
.scope-doc .scope-toc { display: none; }
@container scope-doc (min-width: 1120px) {
  .scope-doc .scope-page.has-toc { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 760px) 220px minmax(0, 1fr); column-gap: 36px; }
  .scope-doc .scope-page.has-toc > article { grid-column: 2; margin: 0; max-width: none; min-width: 0; }
  .scope-doc .scope-page.has-toc > .scope-toc { display: block; grid-column: 3; }
  /* wide figures span the article and the sidebar column */
  /* figures stay in the text column: a canvas sliding under the sticky contents is clutter */
  .scope-doc .scope-page.has-toc .scope-world { margin-left: 0; margin-right: 0; }
}
.scope-doc .scope-toc { position: sticky; top: 0; align-self: start; max-height: 100vh; overflow: auto; box-sizing: border-box;
  padding: 64px 4px 40px 0; font-size: 13px; line-height: 1.4; scrollbar-width: none; }
.scope-doc .scope-toc-title { font-size: 11px; font-weight: 600; letter-spacing: .07em; text-transform: uppercase; color: var(--scope-muted); margin: 0 0 10px 12px; }
.scope-doc .scope-toc-list { list-style: none; margin: 0; padding: 0; border-left: 1px solid var(--scope-line); }
.scope-doc .scope-toc-list li { margin: 0; }
.scope-doc .scope-toc-list a { display: block; padding: 4px 8px 4px 12px; margin-left: -1px; border-left: 1.5px solid transparent;
  color: var(--scope-muted); text-decoration: none; transition: color .15s, border-color .15s; }
.scope-doc .scope-toc-list li.lvl-3 a { padding-left: 24px; font-size: 12.5px; }
.scope-doc .scope-toc-list a:hover { color: var(--scope-fg); text-decoration: none; }
.scope-doc .scope-toc-list a.active { color: var(--scope-accent); border-left-color: var(--scope-accent); font-weight: 500; }

/* ---- document header ---- */
.scope-doc .scope-doc-header { margin: 0 0 2.4em; padding-bottom: 1.6em; border-bottom: 1px solid var(--scope-line); }
.scope-doc .scope-doc-header h1 { margin: 0; }
.scope-doc .scope-eyebrow { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-bottom: 14px; }
.scope-doc .scope-status, .scope-doc .scope-tag { font-size: 11.5px; line-height: 1; padding: 5px 8px; border-radius: 99px; white-space: nowrap; }
.scope-doc .scope-status { --tone: var(--scope-accent); font-weight: 600; letter-spacing: .02em; text-transform: capitalize;
  color: var(--tone); background: color-mix(in srgb, var(--tone) 11%, transparent); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--tone) 22%, transparent); }
.scope-doc .scope-status::before { content: ""; display: inline-block; width: 6px; height: 6px; border-radius: 50%; background: currentColor; margin-right: 6px; vertical-align: 1px; }
.scope-doc .scope-status[data-tone=neutral] { --tone: var(--scope-muted); }
.scope-doc .scope-status[data-tone=amber] { --tone: var(--scope-c-warning); }
.scope-doc .scope-status[data-tone=green] { --tone: var(--scope-c-tip); }
.scope-doc .scope-status[data-tone=red] { --tone: var(--scope-c-danger); }
.scope-doc .scope-tag { color: var(--scope-muted); box-shadow: inset 0 0 0 1px var(--scope-line); }
.scope-doc .scope-lead { font-size: 1.2em; line-height: 1.55; color: var(--scope-muted); margin: .55em 0 0; letter-spacing: -.003em; }
.scope-doc .scope-byline { margin-top: 1.1em; font-size: .88em; color: var(--scope-muted); display: flex; gap: 8px; flex-wrap: wrap; }
.scope-doc .scope-author { color: var(--scope-fg); font-weight: 500; }

/* ---- prose ---- */
.scope-doc h1, .scope-doc h2, .scope-doc h3, .scope-doc h4, .scope-doc h5, .scope-doc h6 {
  line-height: 1.25; letter-spacing: -.012em; margin: 1.9em 0 .55em; font-weight: 650; scroll-margin-top: 24px; position: relative; }
.scope-doc h1 { font-size: 2.15em; margin-top: .2em; letter-spacing: -.024em; line-height: 1.15; }
.scope-doc h2 { font-size: 1.45em; }
.scope-doc h3 { font-size: 1.15em; }
.scope-doc h4 { font-size: 1em; }
.scope-doc h5, .scope-doc h6 { font-size: .9em; color: var(--scope-muted); }
.scope-doc a.scope-anchor { display: inline-block; margin-left: .3em; padding: 0 .2em; border-radius: 4px; font-weight: 400;
  color: var(--scope-muted); opacity: 0; text-decoration: none; user-select: none; -webkit-user-select: none; transition: opacity .12s, color .12s; }
.scope-doc a.scope-anchor::before { content: "#"; }
.scope-doc :is(h2, h3, h4, h5, h6):hover > a.scope-anchor, .scope-doc a.scope-anchor:focus-visible { opacity: .55; }
.scope-doc a.scope-anchor:hover { opacity: 1; color: var(--scope-accent); text-decoration: none; }
.scope-doc a.scope-anchor:focus-visible { opacity: 1; outline: 2px solid var(--scope-accent); outline-offset: 1px; }
.scope-doc p, .scope-doc ul, .scope-doc ol, .scope-doc dl, .scope-doc blockquote, .scope-doc .scope-table, .scope-doc .scope-code { margin: 0 0 1.1em; }
.scope-doc a { color: var(--scope-accent); text-decoration: none; }
.scope-doc a:hover { text-decoration: underline; text-underline-offset: 2px; }
.scope-doc del { color: var(--scope-muted); }
.scope-doc mark { color: inherit; background: color-mix(in srgb, var(--scope-c-warning) 22%, transparent); padding: .05em .2em; border-radius: 3px; -webkit-box-decoration-break: clone; box-decoration-break: clone; }
.scope-doc sup.scope-fnref { font-size: .72em; line-height: 0; margin-left: .1em; }
.scope-doc sup.scope-fnref a { font-weight: 600; padding: 0 .15em; border-radius: 3px; }
.scope-doc sup.scope-fnref a:target, .scope-doc .scope-footnotes li:target { background: color-mix(in srgb, var(--scope-accent) 14%, transparent); }
.scope-doc img { max-width: 100%; height: auto; border-radius: 6px; }
.scope-doc code { font: .875em var(--scope-mono); background: var(--scope-code); padding: .12em .36em; border-radius: 5px; }
.scope-doc ul, .scope-doc ol { padding-left: 1.5em; }
.scope-doc li { margin: .25em 0; }
.scope-doc li > ul, .scope-doc li > ol, .scope-doc li > p, .scope-doc li > .scope-code { margin: .3em 0 .4em; }
.scope-doc li::marker { color: var(--scope-muted); }
.scope-doc ul.scope-tasks { list-style: none; padding-left: .2em; }
.scope-doc ul.scope-tasks li.scope-task { padding-left: 1.6em; position: relative; }
.scope-doc li.scope-task > input { position: absolute; left: 0; top: .32em; width: 1em; height: 1em; margin: 0; accent-color: var(--scope-accent); }
.scope-doc ol.scope-tasks li.scope-task > input { position: static; margin-right: .45em; vertical-align: -.1em; }
.scope-doc li.scope-task.done { color: var(--scope-muted); }
.scope-doc dl dt { font-weight: 600; margin-top: .8em; }
.scope-doc dl dt:first-child { margin-top: 0; }
.scope-doc dl dd { margin: .2em 0 0 1.2em; color: var(--scope-fg); }
.scope-doc blockquote { border-left: 3px solid var(--scope-line); padding: .1em 0 .1em 16px; color: var(--scope-muted); margin-left: 0; margin-right: 0; }
.scope-doc blockquote blockquote { margin: .6em 0; }
.scope-doc blockquote > :last-child, .scope-doc .scope-callout-body > :last-child, .scope-doc li > :last-child,
.scope-doc .scope-details-body > :last-child, .scope-doc .scope-footnotes li > :last-child { margin-bottom: 0; }

/* ---- collapsible sections ---- */
.scope-doc details.scope-details { margin: 0 0 1.1em; border: 1px solid var(--scope-line); border-radius: 10px; }
.scope-doc details.scope-details > summary { list-style: none; cursor: pointer; padding: 10px 14px 10px 36px; position: relative; font-weight: 600; border-radius: 10px; }
.scope-doc details.scope-details > summary::-webkit-details-marker { display: none; }
.scope-doc details.scope-details > summary::before { content: ""; position: absolute; left: 15px; top: calc(.5em + 10px); width: 6px; height: 6px;
  border: solid var(--scope-muted); border-width: 0 1.5px 1.5px 0; transform: rotate(-45deg); transition: transform .15s; }
.scope-doc details.scope-details[open] > summary::before { transform: translateY(-2px) rotate(45deg); }
.scope-doc details.scope-details > summary:hover { background: var(--scope-code); }
.scope-doc details.scope-details > summary:focus-visible { outline: 2px solid var(--scope-accent); outline-offset: -2px; }
.scope-doc details.scope-details[open] > summary { border-bottom-left-radius: 0; border-bottom-right-radius: 0; }
.scope-doc .scope-details-body { padding: 2px 16px 14px 36px; }
.scope-doc .scope-details-body .scope-world { margin-left: 0; margin-right: 0; }

/* ---- footnotes ---- */
.scope-doc .scope-footnotes { margin-top: 3.2em; padding-top: 1.2em; border-top: 1px solid var(--scope-line); font-size: .9em; color: var(--scope-muted); }
.scope-doc .scope-footnotes-title { font-size: .78em; font-weight: 600; letter-spacing: .07em; text-transform: uppercase; margin-bottom: .6em; }
.scope-doc .scope-footnotes ol { margin: 0; padding-left: 1.4em; }
.scope-doc .scope-footnotes li { scroll-margin-top: 24px; border-radius: 4px; }
.scope-doc .scope-footnotes li > p { margin: 0 0 .4em; }
.scope-doc a.scope-fn-back { text-decoration: none; margin-left: .15em; font-size: .9em; }
.scope-doc sup.scope-fnref a { scroll-margin-top: 30vh; }
.scope-doc hr { border: 0; border-top: 1px solid var(--scope-line); margin: 2.4em 0; }

/* ---- tables ---- */
.scope-doc .scope-table-figure { margin: 0 0 1.25em; min-width: 0; max-width: 100%; }
.scope-doc .scope-table { overflow-x: auto; max-width: 100%; border: 1px solid var(--scope-line); border-radius: 10px; overscroll-behavior-x: contain; }
.scope-doc .scope-table.scrolls:focus-visible { outline: 2px solid var(--scope-accent); outline-offset: 2px; }
.scope-doc table { border-collapse: collapse; width: 100%; font-size: .92em; line-height: 1.5; }
.scope-doc th, .scope-doc td { padding: 8px 12px; text-align: left; vertical-align: top; border-bottom: 1px solid var(--scope-line); }
.scope-doc th { font-weight: 600; background: var(--scope-soft); font-size: .94em; white-space: nowrap; }
.scope-doc table.head-only th { border-bottom: 0; }
.scope-doc tbody tr:last-child td { border-bottom: 0; }
.scope-doc tbody tr { transition: background-color .1s; }
.scope-doc tbody tr:hover { background: color-mix(in srgb, var(--scope-fg) 3.5%, transparent); }
.scope-doc :is(th, td)[data-align=center] { text-align: center; }
.scope-doc :is(th, td)[data-align=right] { text-align: right; }
.scope-doc td[data-align=right] { font-variant-numeric: tabular-nums; white-space: nowrap; }
.scope-doc td code { white-space: nowrap; }
.scope-doc .scope-table-figure > figcaption { margin-top: 8px; }
.scope-doc button.scope-sort { all: unset; box-sizing: border-box; display: inline-flex; align-items: center; gap: 6px; cursor: pointer; border-radius: 4px; max-width: 100%; }
.scope-doc button.scope-sort:focus-visible { outline: 2px solid var(--scope-accent); outline-offset: 2px; }
.scope-doc th[data-align=right] button.scope-sort { flex-direction: row-reverse; }
.scope-doc .scope-sort-icon { width: 8px; height: 10px; flex: none; opacity: 0; transition: opacity .12s;
  position: relative; color: var(--scope-muted); }
.scope-doc .scope-sort-icon::before, .scope-doc .scope-sort-icon::after { content: ""; position: absolute; left: 0; border: 4px solid transparent; }
.scope-doc .scope-sort-icon::before { top: -4px; border-bottom-color: currentColor; }
.scope-doc .scope-sort-icon::after { bottom: -4px; border-top-color: currentColor; }
.scope-doc button.scope-sort:hover .scope-sort-icon, .scope-doc button.scope-sort:focus-visible .scope-sort-icon { opacity: .6; }
.scope-doc th[aria-sort] button.scope-sort .scope-sort-icon { opacity: 1; color: var(--scope-accent); }
.scope-doc th[aria-sort=ascending] .scope-sort-icon::after, .scope-doc th[aria-sort=descending] .scope-sort-icon::before { display: none; }
.scope-doc th[aria-sort=ascending] .scope-sort-icon::before { top: 0; }
.scope-doc th[aria-sort=descending] .scope-sort-icon::after { bottom: 0; }

/* ---- callouts ---- */
.scope-doc .scope-callout { --c: var(--scope-c-note); margin: 1.4em 0; padding: 12px 16px 12px 14px; border-radius: 10px;
  background: color-mix(in srgb, var(--c) var(--scope-callout-mix), transparent);
  box-shadow: inset 3px 0 0 var(--c), inset 0 0 0 1px color-mix(in srgb, var(--c) 16%, transparent); }
.scope-doc .scope-callout-title { display: flex; align-items: center; gap: 7px; font-weight: 600; font-size: .86em; letter-spacing: .01em; color: var(--c); margin-bottom: 4px; }
.scope-doc .scope-callout-icon { width: 16px; height: 16px; flex: none; background: currentColor; -webkit-mask: var(--icon) center / contain no-repeat; mask: var(--icon) center / contain no-repeat; }
${Object.entries(ICONS)
  .map(([k, url]) => `.scope-doc .scope-callout[data-kind=${k}] { --c: var(--scope-c-${k}); --icon: ${url}; }`)
  .join('\n')}

/* ---- code ---- */
.scope-doc .scope-code { position: relative; background: var(--scope-code-bg); border: 1px solid var(--scope-code-line); border-radius: 10px; overflow: hidden; }
.scope-doc .scope-code-head { display: flex; align-items: center; gap: 10px; padding: 6px 8px 6px 14px; border-bottom: 1px solid var(--scope-code-line);
  font-size: 12px; color: var(--scope-muted); min-height: 22px; }
.scope-doc .scope-code-title { font: 500 12px var(--scope-mono); color: var(--scope-fg); flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.scope-doc .scope-code-lang { font-size: 11px; letter-spacing: .03em; }
.scope-doc .scope-copy { font: 500 11.5px var(--scope-font); color: var(--scope-muted); background: transparent; border: 0; border-radius: 6px;
  padding: 4px 8px; cursor: pointer; transition: background .12s, color .12s, opacity .12s; }
.scope-doc .scope-copy:hover { background: var(--scope-code); color: var(--scope-fg); }
.scope-doc .scope-copy.done { color: var(--scope-c-tip); }
.scope-doc .scope-copy.floating { position: absolute; top: 6px; right: 6px; opacity: 0; background: var(--scope-code-bg); box-shadow: 0 0 0 1px var(--scope-code-line); }
.scope-doc .scope-code:hover .scope-copy.floating, .scope-doc .scope-copy.floating:focus-visible, .scope-doc .scope-copy.floating.done { opacity: 1; }
.scope-doc pre { margin: 0; padding: 14px 16px; overflow: auto; font-size: 14px; line-height: 1.6; tab-size: 4; }
.scope-doc pre code { background: none; padding: 0; border-radius: 0; font-size: .92em; }
.scope-doc .tok-kw { color: var(--scope-tok-kw); }
.scope-doc .tok-str { color: var(--scope-tok-str); }
.scope-doc .tok-com { color: var(--scope-tok-com); font-style: italic; }
.scope-doc .tok-num { color: var(--scope-tok-num); }
.scope-doc .tok-type { color: var(--scope-tok-type); }
.scope-doc .tok-fn { color: var(--scope-tok-fn); }
.scope-doc .tok-lit { color: var(--scope-tok-lit); }
.scope-doc .tok-key { color: var(--scope-tok-key); }
.scope-doc .tok-var { color: var(--scope-tok-var); }
.scope-doc .tok-attr { color: var(--scope-tok-attr); }
.scope-doc .tok-tag { color: var(--scope-tok-tag); }
.scope-doc .tok-note { color: var(--scope-tok-note); font-style: italic; }
.scope-doc .tok-meta { color: var(--scope-tok-meta); }
.scope-doc .tok-op { color: var(--scope-accent); }

/* ---- figures ---- */
.scope-doc .scope-figure { margin: 1.8em 0; text-align: center; }
.scope-doc .scope-figure img { display: block; margin: 0 auto; border-radius: 8px; box-shadow: 0 0 0 1px var(--scope-line); }
.scope-doc figcaption { font-size: .84em; color: var(--scope-muted); text-align: center; margin-top: 10px; line-height: 1.45; }
.scope-doc .scope-missing { padding: 18px; border: 1px dashed var(--scope-line); border-radius: 10px; color: var(--scope-muted); font-size: .9em; }
.scope-doc .scope-world { margin: 1.8em -140px 2.2em; position: relative; z-index: 1; }
@container scope-doc (max-width: 1060px) { .scope-doc .scope-world { margin-left: 0; margin-right: 0; } }
.scope-doc .scope-world.scope-view { margin-top: 1.4em; margin-bottom: 1.8em; }
.scope-doc .scope-print-img { display: none; }
.scope-doc a.scope-ref { border-bottom: 1.5px dotted currentColor; text-decoration: none; font-weight: 500; }
.scope-doc a.scope-ref::before { content: "◎\u00a0"; font-size: .78em; opacity: .7; }

/* ---- diagnostics ---- */
.scope-doc .scope-diagnostics { position: sticky; top: 0; z-index: 5; }
.scope-diag { font: 12px/1.4 var(--scope-mono); padding: 6px 14px; cursor: pointer; }
.scope-diag.error { background: #fee2e2; color: #991b1b; }
.scope-diag.warning { background: #fef3c7; color: #92400e; }

/* ---- narrow screens ---- */
@container scope-doc (max-width: 560px) {
  .scope-doc article { padding: 32px 18px 80px; }
  .scope-doc h1 { font-size: 1.8em; }
  .scope-doc pre { font-size: 13px; }
}

/* ---- print ---- */
@media print {
  .scope-doc, .scope-doc[data-theme=dark], .scope-doc:not([data-theme=light]) {${LIGHT_VARS} background: #fff; color: #000; font-size: 11pt; }
  .scope-doc article, .scope-doc .scope-page.has-toc > article { max-width: none; padding: 0; margin: 0; }
  .scope-doc .scope-page.has-toc { display: block; }
  .scope-doc .scope-toc, .scope-doc .scope-diagnostics, .scope-doc .scope-anchor, .scope-doc .scope-copy { display: none !important; }
  .scope-doc .scope-world, .scope-doc .scope-page.has-toc .scope-world { margin: 1.2em 0; }
  .scope-doc .scope-viewer { display: none !important; }
  .scope-doc .scope-print-img { display: block; width: 100%; height: auto; border-radius: 8px; box-shadow: 0 0 0 1px var(--scope-line); }
  .scope-doc .scope-sort-icon { display: none; }
  .scope-doc .scope-table { overflow: visible; }
  .scope-doc figure, .scope-doc .scope-code, .scope-doc .scope-callout, .scope-doc .scope-table, .scope-doc tr, .scope-doc dl { break-inside: avoid; }
  .scope-doc h1, .scope-doc h2, .scope-doc h3, .scope-doc h4, .scope-doc dt { break-after: avoid; }
  .scope-doc pre { white-space: pre-wrap; word-break: break-word; }
  .scope-doc a { color: inherit; text-decoration: underline; }
  .scope-doc a.scope-ref, .scope-doc .scope-toc a { text-decoration: none; }
}
`;
