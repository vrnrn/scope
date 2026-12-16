// Messages between the extension host and the preview webview.

export type ThemeKind = 'light' | 'dark';

export type ToWebview =
  | { type: 'update'; text: string }
  | { type: 'theme'; theme: ThemeKind }
  | { type: 'focus'; world: string; path: string };

export type FromWebview =
  | { type: 'ready' }
  /** Reveal a source line; `focus` moves keyboard focus to the editor. */
  | { type: 'reveal'; line: number; focus: boolean };

/** Persisted with `vscode.setState`; restored by the WebviewPanelSerializer after a reload. */
export type PreviewState = { uri: string; scrollY?: number };
