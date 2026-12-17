// Messages between the extension host and the preview webview.

export type ThemeKind = 'light' | 'dark';

export type ToWebview =
  | { type: 'update'; text: string }
  | { type: 'theme'; theme: ThemeKind }
  | { type: 'focus'; world: string; path: string };

export type FromWebview =
  | { type: 'ready' }
  /** Reveal a source line; `focus` moves keyboard focus to the editor. */
  | { type: 'reveal'; line: number; focus: boolean }
  /**
   * The inspector's "Open source" on a node with `{src: path[:line]}`. `line` is the node's line in the preview
   * text when known: it tells which file (the document or a mounted one) the path is relative to.
   */
  | { type: 'openSource'; src: string; line?: number };

/** Persisted with `vscode.setState`; restored by the WebviewPanelSerializer after a reload. */
export type PreviewState = { uri: string; scrollY?: number };
