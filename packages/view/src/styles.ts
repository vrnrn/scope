export const CSS = /* css */ `
.scope-doc {
  --scope-bg: #f7f7f5; --scope-fg: #1d2026; --scope-muted: #6b7280; --scope-line: rgba(0,0,0,.09);
  --scope-accent: #2563eb; --scope-paper: #ffffff; --scope-code: rgba(0,0,0,.045);
  --scope-font: Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  --scope-mono: ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace;
  color: var(--scope-fg); background: var(--scope-paper); container: scope-doc / inline-size;
  font: 16px/1.65 var(--scope-font); -webkit-font-smoothing: antialiased;
}
@media (prefers-color-scheme: dark) {
  .scope-doc:not([data-theme=light]) {
    --scope-bg: #101215; --scope-fg: #e8e9ec; --scope-muted: #9aa1ad; --scope-line: rgba(255,255,255,.1);
    --scope-accent: #60a5fa; --scope-paper: #16181c; --scope-code: rgba(255,255,255,.06);
  }
}
.scope-doc[data-theme=dark] {
  --scope-bg: #101215; --scope-fg: #e8e9ec; --scope-muted: #9aa1ad; --scope-line: rgba(255,255,255,.1);
  --scope-accent: #60a5fa; --scope-paper: #16181c; --scope-code: rgba(255,255,255,.06);
}
.scope-doc article { max-width: 760px; margin: 0 auto; padding: 56px 28px 120px; }
.scope-doc h1, .scope-doc h2, .scope-doc h3, .scope-doc h4 { line-height: 1.25; letter-spacing: -.012em; margin: 1.8em 0 .5em; font-weight: 650; }
.scope-doc h1 { font-size: 2.1em; margin-top: .2em; letter-spacing: -.022em; }
.scope-doc h2 { font-size: 1.45em; }
.scope-doc h3 { font-size: 1.15em; }
.scope-doc p, .scope-doc ul, .scope-doc ol, .scope-doc blockquote, .scope-doc table, .scope-doc pre { margin: 0 0 1em; }
.scope-doc a { color: var(--scope-accent); text-decoration: none; }
.scope-doc a:hover { text-decoration: underline; }
.scope-doc code { font: .88em var(--scope-mono); background: var(--scope-code); padding: .12em .36em; border-radius: 5px; }
.scope-doc pre { background: var(--scope-code); padding: 14px 16px; border-radius: 10px; overflow: auto; }
.scope-doc pre code { background: none; padding: 0; }
.scope-doc blockquote { border-left: 3px solid var(--scope-line); padding-left: 14px; color: var(--scope-muted); }
.scope-doc hr { border: 0; border-top: 1px solid var(--scope-line); margin: 2.2em 0; }
.scope-doc table { border-collapse: collapse; width: 100%; font-size: .94em; }
.scope-doc th, .scope-doc td { border-bottom: 1px solid var(--scope-line); padding: 7px 10px; text-align: left; }
.scope-doc th { font-weight: 600; }
.scope-doc a.scope-ref { border-bottom: 1.5px dotted currentColor; text-decoration: none; font-weight: 500; }
.scope-doc a.scope-ref::before { content: "◎ "; font-size: .78em; opacity: .7; }
.scope-doc .scope-world { margin: 1.6em -140px 2em; }
@container scope-doc (max-width: 1060px) { .scope-doc .scope-world { margin-left: 0; margin-right: 0; } }
.scope-doc .scope-world figcaption { font-size: .82em; color: var(--scope-muted); text-align: center; margin-top: 8px; }
.scope-doc .scope-diagnostics { position: sticky; top: 0; z-index: 5; }
.scope-diag { font: 12px/1.4 var(--scope-mono); padding: 6px 14px; cursor: pointer; }
.scope-diag.error { background: #fee2e2; color: #991b1b; }
.scope-diag.warning { background: #fef3c7; color: #92400e; }

.scope-viewer {
  --scope-chrome: rgba(255,255,255,.86); --scope-chrome-line: rgba(0,0,0,.08);
  position: relative; overflow: hidden; border-radius: 14px; outline: none; cursor: grab;
  background: var(--scope-bg, transparent); box-shadow: 0 0 0 1px var(--scope-line, rgba(0,0,0,.08));
  touch-action: none; user-select: none; -webkit-user-select: none; min-height: 200px;
  font-family: var(--scope-font, system-ui);
}
@media (prefers-color-scheme: dark) {
  :not([data-theme=light]) > * > .scope-viewer, .scope-viewer:not([data-theme=light]) { --scope-chrome: rgba(24,26,30,.86); --scope-chrome-line: rgba(255,255,255,.1); }
}
[data-theme=dark] .scope-viewer { --scope-chrome: rgba(24,26,30,.86); --scope-chrome-line: rgba(255,255,255,.1); }
[data-theme=light] .scope-viewer { --scope-chrome: rgba(255,255,255,.86); --scope-chrome-line: rgba(0,0,0,.08); }
.scope-viewer.focused { box-shadow: 0 0 0 1.5px var(--scope-accent, #2563eb); }
.scope-viewer:fullscreen { border-radius: 0; }
.scope-canvas { display: block; position: absolute; inset: 0; }
.scope-viewer button { font: inherit; color: var(--scope-fg, #222); background: none; border: 0; cursor: pointer; }
.scope-crumbs { position: absolute; top: 10px; left: 10px; display: flex; gap: 2px; align-items: center; flex-wrap: nowrap; overflow: hidden; white-space: nowrap;
  max-width: calc(100% - 20px); padding: 3px 6px; border-radius: 9px; background: var(--scope-chrome);
  box-shadow: 0 0 0 1px var(--scope-chrome-line); backdrop-filter: blur(8px); font-size: 12.5px; }
.scope-crumbs button { padding: 2px 6px; border-radius: 6px; color: var(--scope-muted, #666); }
.scope-crumbs button:last-child { color: var(--scope-fg, #222); font-weight: 600; }
.scope-crumbs button:hover { background: var(--scope-chrome-line); }
.scope-crumbs .sep { color: var(--scope-muted, #888); opacity: .6; }
.scope-controls { position: absolute; right: 10px; bottom: 10px; display: flex; gap: 2px; padding: 3px; border-radius: 10px;
  background: var(--scope-chrome); box-shadow: 0 0 0 1px var(--scope-chrome-line); backdrop-filter: blur(8px); }
.scope-controls button { width: 30px; height: 28px; border-radius: 7px; font-size: 15px; line-height: 1; }
.scope-controls button:hover { background: var(--scope-chrome-line); }
.scope-hint { position: absolute; left: 50%; bottom: 14px; transform: translateX(-50%); font-size: 12px; color: var(--scope-muted, #777);
  background: var(--scope-chrome); padding: 4px 10px; border-radius: 99px; box-shadow: 0 0 0 1px var(--scope-chrome-line);
  pointer-events: none; transition: opacity .6s; white-space: nowrap; }
.scope-hint.gone, .scope-viewer.focused .scope-hint { opacity: 0; }
.scope-search { position: absolute; top: 10px; left: 50%; transform: translateX(-50%) translateY(-8px); opacity: 0; pointer-events: none; transition: .15s; }
.scope-search.on { opacity: 1; transform: translateX(-50%); pointer-events: auto; }
.scope-search input { width: min(340px, 70vw); padding: 8px 12px; border-radius: 10px; border: 0; outline: none; font: 14px var(--scope-font, system-ui);
  color: var(--scope-fg, #222); background: var(--scope-chrome); box-shadow: 0 0 0 1px var(--scope-chrome-line), 0 8px 30px rgba(0,0,0,.12); backdrop-filter: blur(8px); }
.scope-tour { position: absolute; left: 50%; bottom: 52px; transform: translateX(-50%) translateY(8px); opacity: 0; pointer-events: none;
  display: flex; align-items: center; gap: 6px; max-width: min(620px, calc(100% - 24px)); padding: 8px; border-radius: 12px;
  background: var(--scope-chrome); box-shadow: 0 0 0 1px var(--scope-chrome-line), 0 10px 40px rgba(0,0,0,.14); backdrop-filter: blur(10px); transition: .2s; }
.scope-tour.on { opacity: 1; transform: translateX(-50%); pointer-events: auto; }
.scope-tour > button { width: 30px; height: 30px; border-radius: 8px; font-size: 18px; flex: none; }
.scope-tour > button:hover { background: var(--scope-chrome-line); }
.scope-tour-body { flex: 1; padding: 0 4px; min-width: 0; }
.scope-tour-head { font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: var(--scope-muted, #777); }
.scope-tour-cap { font-size: 14px; line-height: 1.45; color: var(--scope-fg, #222); }
.scope-card { position: absolute; z-index: 3; max-width: 320px; padding: 9px 11px; border-radius: 10px; pointer-events: none;
  background: var(--scope-chrome); box-shadow: 0 0 0 1px var(--scope-chrome-line), 0 10px 30px rgba(0,0,0,.18); backdrop-filter: blur(10px);
  opacity: 0; transform: translateY(3px); transition: opacity .12s, transform .12s; font-size: 12.5px; line-height: 1.45; color: var(--scope-fg, #222); }
.scope-card.on { opacity: 1; transform: none; }
.scope-card-head { display: flex; gap: 10px; align-items: baseline; justify-content: space-between; }
.scope-card-title { font-weight: 650; font-size: 13.5px; }
.scope-card-kind { font-size: 10px; letter-spacing: .07em; text-transform: uppercase; color: var(--scope-muted, #777); }
.scope-card-sig { font: 11.5px var(--scope-mono, monospace); color: var(--scope-muted, #777); margin-top: 2px; word-break: break-word; }
.scope-card-note { margin-top: 5px; }
.scope-card-note code { font: .92em var(--scope-mono, monospace); }
.scope-card-meta { margin-top: 6px; font: 10.5px var(--scope-mono, monospace); color: var(--scope-muted, #888); opacity: .8; }
.scope-tour-cap code { font: .9em var(--scope-mono, monospace); }
`;

const done = new WeakSet<Document | ShadowRoot>();

/** Adds Scope's stylesheet once per document or shadow root. Pass the page's CSP nonce if styles are nonce-restricted. */
export function injectStyles(root: Document | ShadowRoot = document, nonce?: string) {
  if (done.has(root)) return;
  done.add(root);
  const s = document.createElement('style');
  if (nonce) s.nonce = nonce;
  s.textContent = CSS;
  if (root instanceof Document) root.head.appendChild(s);
  else root.appendChild(s);
}
