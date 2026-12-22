import { DOC_CSS } from './doc-css.ts';

/** Viewer (canvas chrome) styles. Document styles live in doc-css.ts. */
export const VIEWER_CSS = /* css */ `
.scope-viewer {
  --scope-chrome: rgba(255,255,255,.88); --scope-chrome-line: rgba(0,0,0,.08);
  --vfg: #1d2026; --vmuted: #6b7280; color: var(--vfg);
  position: relative; overflow: hidden; border-radius: 14px; outline: none; cursor: grab;
  background: var(--scope-bg, transparent); box-shadow: 0 0 0 1px var(--scope-line, rgba(0,0,0,.08));
  touch-action: none; user-select: none; -webkit-user-select: none; min-height: 200px;
  font-family: var(--scope-font, system-ui);
}
.scope-viewer.scope-dark { --scope-chrome: rgba(24,26,30,.88); --scope-chrome-line: rgba(255,255,255,.1);
  --vfg: #e8e9ec; --vmuted: #9aa1ad; }
.scope-viewer.gentle:not(.focused, :fullscreen) { touch-action: pan-y; }
.scope-viewer.focused { box-shadow: 0 0 0 1.5px var(--scope-accent, #2563eb); }
.scope-viewer:fullscreen { border-radius: 0; }
.scope-canvas { display: block; position: absolute; inset: 0; }
.scope-viewer button { font: inherit; color: var(--vfg); background: none; border: 0; cursor: pointer; }
.scope-crumbs { position: absolute; top: 10px; left: 10px; display: flex; gap: 2px; align-items: center; flex-wrap: nowrap; overflow: hidden; white-space: nowrap;
  max-width: calc(100% - 20px); padding: 3px 6px; border-radius: 9px; background: var(--scope-chrome);
  box-shadow: 0 0 0 1px var(--scope-chrome-line); backdrop-filter: blur(8px); font-size: 12px; }
.scope-crumbs button { padding: 2px 6px; border-radius: 6px; color: var(--vmuted); }
.scope-crumbs button:last-child { color: var(--vfg); font-weight: 600; }
.scope-crumbs button:hover { background: var(--scope-chrome-line); }
.scope-crumbs .sep { color: var(--vmuted); opacity: .6; }
.scope-controls { position: absolute; right: 10px; bottom: 10px; display: flex; gap: 2px; padding: 3px; border-radius: 10px;
  background: var(--scope-chrome); box-shadow: 0 0 0 1px var(--scope-chrome-line); backdrop-filter: blur(8px); }
.scope-controls button { width: 30px; height: 28px; border-radius: 7px; font-size: 15px; line-height: 1; }
.scope-controls button:hover { background: var(--scope-chrome-line); }
.scope-hint { position: absolute; left: 50%; bottom: 14px; transform: translateX(-50%); font-size: 12px; color: var(--vmuted);
  background: var(--scope-chrome); padding: 4px 10px; border-radius: 99px; box-shadow: 0 0 0 1px var(--scope-chrome-line);
  pointer-events: none; transition: opacity .6s; white-space: nowrap; }
.scope-hint.gone, .scope-viewer.focused .scope-hint { opacity: 0; }
.scope-search { position: absolute; top: 10px; left: 50%; transform: translateX(-50%) translateY(-8px); opacity: 0; pointer-events: none; transition: .15s; }
.scope-search.on { opacity: 1; transform: translateX(-50%); pointer-events: auto; }
.scope-search input { width: min(360px, 60cqw, 70vw); padding: 8px 12px; border-radius: 10px; border: 0; outline: none; font: 14px var(--scope-font, system-ui);
  color: var(--vfg); background: var(--scope-chrome); box-shadow: 0 0 0 1px var(--scope-chrome-line), 0 8px 30px rgba(0,0,0,.12); backdrop-filter: blur(8px); }
.scope-tour { position: absolute; left: 50%; bottom: 52px; transform: translateX(-50%) translateY(8px); opacity: 0; pointer-events: none;
  display: flex; align-items: center; gap: 6px; max-width: min(620px, calc(100% - 24px)); padding: 8px; border-radius: 12px;
  background: var(--scope-chrome); box-shadow: 0 0 0 1px var(--scope-chrome-line), 0 10px 40px rgba(0,0,0,.14); backdrop-filter: blur(10px); transition: .2s; }
.scope-tour.on { opacity: 1; transform: translateX(-50%); pointer-events: auto; }
.scope-tour > button { width: 30px; height: 30px; border-radius: 8px; font-size: 18px; flex: none; }
.scope-tour > button:hover { background: var(--scope-chrome-line); }
.scope-tour-body { flex: 1; padding: 0 4px; min-width: 0; }
.scope-tour-head { font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: var(--vmuted); }
.scope-tour-cap { font-size: 14px; line-height: 1.45; color: var(--vfg); }
.scope-card { position: absolute; z-index: 3; max-width: 320px; padding: 9px 11px; border-radius: 10px; pointer-events: none;
  background: var(--scope-chrome); box-shadow: 0 0 0 1px var(--scope-chrome-line), 0 10px 30px rgba(0,0,0,.18); backdrop-filter: blur(10px);
  opacity: 0; transform: translateY(3px); transition: opacity .12s, transform .12s; font-size: 12.5px; line-height: 1.45; color: var(--vfg); }
.scope-card.on { opacity: 1; transform: none; }
.scope-card-head { display: flex; gap: 10px; align-items: baseline; justify-content: space-between; }
.scope-card-title { font-weight: 650; font-size: 13.5px; }
.scope-card-kind { font-size: 10px; letter-spacing: .07em; text-transform: uppercase; color: var(--vmuted); }
.scope-card-sig { font: 11.5px var(--scope-mono, monospace); color: var(--vmuted); margin-top: 2px; word-break: break-word; }
.scope-card-note { margin-top: 5px; }
.scope-card-note code { font: .92em var(--scope-mono, monospace); }
.scope-card-meta { margin-top: 6px; font: 10.5px var(--scope-mono, monospace); color: var(--vmuted); opacity: .8; }
.scope-tour-cap code { font: .9em var(--scope-mono, monospace); }
.scope-results { margin-top: 6px; max-height: 300px; overflow: auto; border-radius: 10px; background: var(--scope-chrome);
  box-shadow: 0 0 0 1px var(--scope-chrome-line), 0 12px 34px rgba(0,0,0,.16); backdrop-filter: blur(10px); }
.scope-results:empty { display: none; }
.scope-result { display: grid !important; grid-template-columns: 1fr auto; gap: 0 10px; width: 100%; text-align: left; padding: 7px 12px !important; }
.scope-result.on, .scope-result:hover { background: var(--scope-chrome-line) !important; }
.scope-result-label { font-weight: 600; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.scope-result-kind { font-size: 10px; letter-spacing: .06em; text-transform: uppercase; color: var(--vmuted); align-self: center; }
.scope-result-path { grid-column: 1 / -1; font-size: 11.5px; color: var(--vmuted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.scope-result-none { padding: 9px 12px; font-size: 12.5px; color: var(--vmuted); }

.scope-panel, .scope-inspector, .scope-legend, .scope-menu { position: absolute; z-index: 4; border-radius: 12px; background: var(--scope-chrome);
  box-shadow: 0 0 0 1px var(--scope-chrome-line), 0 12px 40px rgba(0,0,0,.18); backdrop-filter: blur(12px);
  color: var(--vfg); font-size: 12.5px; line-height: 1.45; opacity: 0; pointer-events: none; transition: opacity .14s, transform .14s; }
.scope-inspector { top: 10px; right: 10px; width: min(300px, calc(100% - 20px)); max-height: calc(100% - 66px); overflow: auto; padding: 12px 14px 12px; transform: translateX(6px); }
.scope-inspector.on, .scope-legend.on, .scope-menu.on { opacity: 1; pointer-events: auto; transform: none; }
.scope-insp-head { display: flex; align-items: center; gap: 8px; }
.scope-insp-head > button { margin-left: auto; width: 24px; height: 24px; border-radius: 6px; font-size: 16px; color: var(--vmuted); }
.scope-insp-head > button:hover { background: var(--scope-chrome-line); }
.scope-insp-kind { font-size: 10px; letter-spacing: .08em; text-transform: uppercase; color: var(--vmuted); font-weight: 600; }
.scope-insp-title { font-size: 16px; font-weight: 650; letter-spacing: -.01em; margin: 2px 0 2px; word-break: break-word; }
.scope-insp-where { display: flex; flex-wrap: wrap; gap: 2px 4px; align-items: center; font-size: 11.5px; color: var(--vmuted); margin-bottom: 4px; }
.scope-insp-where .sep { opacity: .6; }
.scope-insp-sig { font: 11.5px/1.5 var(--scope-mono, monospace); color: var(--vmuted); margin: 6px 0 2px; word-break: break-word;
  padding: 6px 8px; border-radius: 7px; background: var(--scope-chrome-line); }
.scope-insp-note { margin-top: 7px; }
.scope-insp-note code { font: .92em var(--scope-mono, monospace); }
.scope-insp-fig { margin-top: 9px; }
.scope-insp-about { color: var(--vmuted); }
.scope-insp-states { display: flex; gap: 2px; margin: 9px 0 7px; padding: 2px; border-radius: 8px; background: var(--scope-chrome-line); }
.scope-insp-states > button { flex: 1; padding: 4px 6px; border-radius: 6px; font-size: 12px; }
.scope-insp-states > button[aria-pressed="true"] { background: var(--scope-chrome); font-weight: 600; }
.scope-insp-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
.scope-insp-actions > button, .scope-insp-actions > a { font-size: 12px !important; padding: 4px 9px !important; border-radius: 7px; color: var(--scope-accent, #2563eb) !important;
  background: var(--scope-chrome-line) !important; text-decoration: none; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.scope-insp-src { font: 11px var(--scope-mono, monospace); color: var(--vmuted); word-break: break-all; }
.scope-insp-sec { margin: 12px 0 4px; font-size: 10.5px; letter-spacing: .07em; text-transform: uppercase; color: var(--vmuted); font-weight: 600; }
.scope-insp-conn { display: flex; align-items: baseline; gap: 6px; padding: 2px 0; flex-wrap: wrap; }
.scope-insp-arrow { color: var(--vmuted); width: 12px; flex: none; }
.scope-insp-link { padding: 0 !important; color: var(--scope-accent, #2563eb) !important; font-weight: 550; text-align: left; }
.scope-insp-link:hover { text-decoration: underline; }
.scope-insp-in { color: var(--vmuted); font-size: 11px; opacity: .8; }
.scope-insp-elabel { font-style: italic; color: var(--vmuted); font-size: 11.5px; }
.scope-insp-more { display: block; color: var(--vmuted); font-size: 11.5px; padding-top: 2px; }
.scope-badge { display: inline-block; font-size: 9.5px; font-weight: 700; letter-spacing: .06em; padding: 1px 7px; border-radius: 99px; border: 1px solid; line-height: 1.5; }

.scope-legend { left: 10px; bottom: 10px; padding: 8px 12px 10px; display: grid; grid-template-columns: auto auto; gap: 0 18px; max-height: calc(100% - 70px); overflow: auto; transform: translateY(6px); }
.scope-legend-head { grid-column: 1 / -1; display: flex; align-items: center; justify-content: space-between; font-size: 10.5px; letter-spacing: .07em; text-transform: uppercase;
  color: var(--vmuted); font-weight: 600; margin-bottom: 4px; }
.scope-legend-head button { font-size: 15px; color: var(--vmuted); width: 22px; height: 22px; border-radius: 6px; }
.scope-legend-row { display: flex; align-items: center; gap: 9px; padding: 2.5px 0; color: var(--vfg); white-space: nowrap; }
.scope-swatch { width: 20px; height: 13px; border-radius: 4px; border: 1.4px solid; flex: none; }
.scope-swatch.shape-round, .scope-swatch.shape-person { border-radius: 99px; }
.scope-swatch.shape-cylinder { border-radius: 5px / 4px; }
.scope-edge-sample { flex: none; width: 34px; }
.scope-key-row { grid-column: 1 / -1; }
.scope-kbd { font: 11px var(--scope-mono, monospace); padding: 1px 6px; border-radius: 5px; background: var(--scope-chrome-line); min-width: 92px; }

.scope-menu { right: 10px; bottom: 52px; padding: 4px; min-width: 210px; transform: translateY(6px); }
.scope-menu button { display: flex; width: 100%; justify-content: space-between; gap: 16px; padding: 7px 10px; border-radius: 8px; font-size: 13px; text-align: left; }
.scope-menu button:hover { background: var(--scope-chrome-line); }
.scope-menu-key { color: var(--vmuted); font-size: 11.5px; }
.scope-toast { position: absolute; left: 50%; top: 14px; transform: translate(-50%, -6px); padding: 6px 12px; border-radius: 99px; font-size: 12.5px; z-index: 6;
  background: var(--scope-chrome); box-shadow: 0 0 0 1px var(--scope-chrome-line), 0 8px 24px rgba(0,0,0,.16); opacity: 0; pointer-events: none;
  transition: .18s; max-width: calc(100% - 40px); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--vfg); }
.scope-toast.on { opacity: 1; transform: translate(-50%, 0); }
@container (max-width: 640px) { .scope-hint { bottom: 52px; } }
@container (max-width: 560px) { .scope-inspector { top: auto; bottom: 52px; max-height: 46%; } }
@media (pointer: coarse) {
  .scope-controls button { width: 40px; height: 38px; font-size: 17px; }
  .scope-crumbs button { padding: 7px 8px; }
  .scope-tour > button { width: 38px; height: 40px; }
  .scope-tour { bottom: 62px; }
  .scope-search input { font-size: 16px; } /* below 16 px an iPhone zooms the page in */
}
@media (pointer: coarse) { @container (max-width: 640px) { .scope-hint { bottom: 62px; } } @container (max-width: 560px) { .scope-inspector { bottom: 62px; } } }
.scope-viewer { container-type: size; }
`;

export const CSS = DOC_CSS + VIEWER_CSS;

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
