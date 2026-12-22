// Preview panel script (bundled as an IIFE into dist/webview.js).
import { ScopeDocumentView } from '@scope/view';
import { effectiveTheme } from './logic.ts';
import type { FromWebview, PreviewState, ThemeKind, ToWebview } from './protocol.ts';

type VsCodeApi = {
  postMessage(message: FromWebview): void;
  getState(): PreviewState | undefined;
  setState(state: PreviewState): void;
};
declare function acquireVsCodeApi(): VsCodeApi;

type SelectDetail = { world: string; path: string; line: number };

const vscode = acquireVsCodeApi();
const root = document.getElementById('scope-root') as HTMLElement;
// the nonce of this script, reused for the injected stylesheet (styles are nonce-restricted by the CSP)
const styleNonce = (document.currentScript as HTMLScriptElement | null)?.nonce || undefined;
const state: PreviewState = vscode.getState() ?? { uri: root.dataset.uri ?? '' };
vscode.setState(state);

let editorTheme = (root.dataset.theme === 'light' ? 'light' : 'dark') as ThemeKind;
let view: ScopeDocumentView | null = null;
let pendingScroll = state.scrollY;
/** The last node clicked in the preview: "Open source" in its inspector resolves paths against its file. */
let selected: SelectDetail | null = null;

const post = (message: FromWebview) => vscode.postMessage(message);

/** Apply the effective theme and make every viewer re-read its colors from CSS. */
function syncTheme() {
  if (!view) return;
  root.dataset.theme = effectiveTheme(view.doc.meta, editorTheme);
  view.refreshTheme();
}

function render(text: string) {
  if (view) view.update(text);
  else
    view = new ScopeDocumentView(root, text, {
      styleNonce,
      onBlockClick: (line) => post({ type: 'reveal', line, focus: true }),
      openSource: (src) => post({ type: 'openSource', src, line: selected?.line }),
      // webview URLs cannot be shared, and the hash is not ours to change
      deepLinks: false,
    });
  syncTheme();
  if (pendingScroll !== undefined) {
    const y = pendingScroll;
    pendingScroll = undefined;
    requestAnimationFrame(() => scrollTo(0, y));
  }
}

/** Fly a world's camera to a node without stealing keyboard focus from the editor. */
function focusNode(worldId: string, path: string) {
  view?.followRef(worldId, path, { focus: false, inspect: false });
}

window.addEventListener('message', (e: MessageEvent<ToWebview>) => {
  const m = e.data;
  switch (m.type) {
    case 'update':
      render(m.text);
      break;
    case 'theme':
      editorTheme = m.theme;
      syncTheme();
      break;
    case 'focus':
      focusNode(m.world, m.path);
      break;
  }
});

root.addEventListener('scope-select', (e) => {
  selected = (e as CustomEvent<SelectDetail>).detail;
  post({ type: 'reveal', line: selected.line, focus: false });
});

let scrollTimer: ReturnType<typeof setTimeout> | undefined;
addEventListener('scroll', () => {
  clearTimeout(scrollTimer);
  scrollTimer = setTimeout(() => vscode.setState({ ...state, scrollY: scrollY }), 150);
});

post({ type: 'ready' });
