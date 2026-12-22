import * as vscode from 'vscode';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve as resolvePath } from 'node:path';
import { expandMounts, lint, parse, sourceOf, type MountHost, type Diagnostic, type ScopeDoc } from '@scope/core';
import { installSkill } from '../../cli/src/skill.ts';
import {
  completionAt,
  describeNode,
  escapeHtml,
  foldingRanges,
  nodeAtLine,
  outline,
  parseSrc,
  refAt,
  standaloneHtml,
  type CandidateKind,
  type OutlineSymbol,
} from './logic.ts';
import { scopeFencePlugin, type MarkdownIt } from './markdown.ts';
import type { FromWebview, PreviewState, ThemeKind, ToWebview } from './protocol.ts';

const LANGUAGE = 'scope';
const VIEW_TYPE = 'scope.preview';
const UPDATE_DELAY = 120;
const DIAGNOSTICS_DELAY = 250;
const CURSOR_THROTTLE = 100;

// ------------------------------------------------------------------ mounts

/** Mounted files are read from disk; the document itself from the editor buffer (unsaved edits included). */
const diskHost: MountHost = {
  read(file) {
    const open = vscode.workspace.textDocuments.find((d) => d.uri.scheme === 'file' && d.uri.fsPath === file);
    if (open) return open.getText();
    try {
      return readFileSync(file, 'utf8');
    } catch {
      return null;
    }
  },
  resolve: (from, ref) => resolvePath(dirname(from), ref),
};

type Source = { text: string; origin: (line: number) => { file: string; line: number } | null };

/** The text the preview renders: `@ path` mounts inlined for files on disk, with a map back to real lines. */
function previewSource(document: vscode.TextDocument): Source {
  const text = document.getText();
  if (document.uri.scheme !== 'file' || !/@\s*\S/.test(text)) return { text, origin: (line) => ({ file: document.uri.fsPath, line }) };
  const expanded = expandMounts(document.uri.fsPath, diskHost, text);
  return {
    text: sourceOf(expanded),
    origin: (line) => {
      const l = expanded.lines[line - 1];
      return l ? { file: l.file, line: l.line } : null;
    },
  };
}

// ------------------------------------------------------------------ parsing

type Analysis = { version: number; doc: ScopeDoc; lines: string[] };
const analyses = new WeakMap<vscode.TextDocument, Analysis>();

/** Parse a document once per version. */
function analyze(document: vscode.TextDocument): Analysis {
  let a = analyses.get(document);
  if (a?.version !== document.version) {
    const text = document.getText();
    a = { version: document.version, doc: parse(text), lines: text.split(/\r\n?|\n/) };
    analyses.set(document, a);
  }
  return a;
}

const isScope = (document: vscode.TextDocument) => document.languageId === LANGUAGE;

function lineRange(document: vscode.TextDocument, line: number): vscode.Range {
  const l = document.lineAt(Math.max(0, Math.min(line - 1, document.lineCount - 1)));
  return new vscode.Range(l.lineNumber, l.firstNonWhitespaceCharacterIndex, l.lineNumber, l.range.end.character);
}

function themeKind(): ThemeKind {
  const k = vscode.window.activeColorTheme.kind;
  return k === vscode.ColorThemeKind.Light || k === vscode.ColorThemeKind.HighContrastLight ? 'light' : 'dark';
}

// ------------------------------------------------------------------ preview

class Preview {
  static readonly open = new Map<string, Preview>();

  readonly panel: vscode.WebviewPanel;
  private document: vscode.TextDocument;
  private readonly extensionUri: vscode.Uri;
  /** Where to open the source when it is not visible; undefined means "the other column". */
  private readonly sourceColumn: vscode.ViewColumn | undefined;
  private readonly disposables: vscode.Disposable[] = [];
  private updateTimer: ReturnType<typeof setTimeout> | undefined;
  private cursorTimer: ReturnType<typeof setTimeout> | undefined;
  private cursorLine = 0;
  private lastFocus = '';
  private source: Source | null = null;

  constructor(
    panel: vscode.WebviewPanel,
    document: vscode.TextDocument,
    extensionUri: vscode.Uri,
    sourceColumn: vscode.ViewColumn | undefined,
  ) {
    this.panel = panel;
    this.document = document;
    this.extensionUri = extensionUri;
    this.sourceColumn = sourceColumn;
    const dist = vscode.Uri.joinPath(extensionUri, 'dist');
    panel.webview.options = { enableScripts: true, localResourceRoots: [dist] };
    panel.title = `Preview ${basename(document.uri)}`;
    panel.webview.html = this.html();
    Preview.open.set(this.key, this);
    this.disposables.push(
      panel.webview.onDidReceiveMessage((m: FromWebview) => this.onMessage(m)),
      panel.onDidDispose(() => this.dispose()),
    );
  }

  /** Show the preview for a document, creating it if needed. */
  static show(document: vscode.TextDocument, extensionUri: vscode.Uri, toSide: boolean) {
    const existing = Preview.open.get(document.uri.toString());
    const column = toSide ? vscode.ViewColumn.Beside : vscode.ViewColumn.Active;
    if (existing) {
      existing.panel.reveal(column, toSide);
      return;
    }
    const sourceColumn = toSide ? vscode.window.activeTextEditor?.viewColumn : undefined;
    const panel = vscode.window.createWebviewPanel(
      VIEW_TYPE,
      `Preview ${basename(document.uri)}`,
      { viewColumn: column, preserveFocus: toSide },
      { enableScripts: true, enableFindWidget: true, retainContextWhenHidden: false },
    );
    new Preview(panel, document, extensionUri, sourceColumn);
  }

  get key() {
    return this.document.uri.toString();
  }

  /** Debounced live update with the full text. */
  scheduleUpdate(document: vscode.TextDocument) {
    this.document = document;
    clearTimeout(this.updateTimer);
    this.updateTimer = setTimeout(() => this.sendText(), UPDATE_DELAY);
  }

  private sendText() {
    this.source = previewSource(this.document);
    this.post({ type: 'update', text: this.source.text });
  }

  setTheme(theme: ThemeKind) {
    this.post({ type: 'theme', theme });
  }

  /** Throttled: fly the preview to the node under the editor cursor. */
  followCursor(document: vscode.TextDocument, line: number) {
    this.document = document;
    this.cursorLine = line;
    if (this.cursorTimer) return;
    this.flyToCursor();
    this.cursorTimer = setTimeout(() => {
      this.cursorTimer = undefined;
      this.flyToCursor();
    }, CURSOR_THROTTLE);
  }

  private flyToCursor() {
    const target = nodeAtLine(analyze(this.document).doc, this.cursorLine);
    if (!target) return;
    const key = `${target.world}/${target.path}`;
    if (key === this.lastFocus) return;
    this.lastFocus = key;
    this.post({ type: 'focus', ...target });
  }

  private onMessage(m: FromWebview) {
    switch (m.type) {
      case 'ready':
        this.lastFocus = '';
        this.post({ type: 'theme', theme: themeKind() });
        this.sendText();
        break;
      case 'reveal':
        void this.reveal(m.line, m.focus);
        break;
      case 'openSource':
        void this.openSource(m.src, m.line);
        break;
    }
  }

  /** Open a node's `src` (`path[:line]`) beside the preview; the path is relative to the file the node is written in. */
  private async openSource(src: string, previewLine: number | undefined) {
    const { path, line } = parseSrc(src);
    if (!path) return;
    // Which file declares the node: the clicked one if it carries this src, else the first node that does.
    let at: number | undefined;
    if (this.source) {
      const lines = parse(this.source.text).worlds.flatMap((w) => w.nodes.filter((x) => x.attrs.src === src).map((x) => x.line));
      at = previewLine !== undefined && lines.includes(previewLine) ? previewLine : lines[0];
    }
    const declaring = (at !== undefined && this.source?.origin(at)?.file) || (this.document.uri.scheme === 'file' ? this.document.uri.fsPath : undefined);
    let uri: vscode.Uri;
    if (isAbsolute(path)) uri = vscode.Uri.file(path);
    else if (declaring) uri = vscode.Uri.file(resolvePath(dirname(declaring), path));
    else {
      const folder = vscode.workspace.workspaceFolders?.[0];
      if (!folder) return void vscode.window.showWarningMessage(`Cannot resolve ${path}: save the document first.`);
      uri = vscode.Uri.joinPath(folder.uri, path);
    }
    try {
      const doc = await vscode.workspace.openTextDocument(uri);
      const editor = await vscode.window.showTextDocument(doc, { viewColumn: this.sourceColumn ?? otherColumn(this.panel.viewColumn), preview: true });
      if (line) {
        const r = lineRange(doc, line);
        editor.selection = new vscode.Selection(r.start, r.start);
        editor.revealRange(r, vscode.TextEditorRevealType.InCenter);
      }
    } catch {
      void vscode.window.showWarningMessage(`Scope: cannot open ${vscode.workspace.asRelativePath(uri)} (from src: ${src}).`);
    }
  }

  /** Select a source line in the editor, opening it if it is not visible. */
  private async reveal(previewLine: number, focus: boolean) {
    const origin = this.source?.origin(previewLine) ?? { file: this.document.uri.fsPath, line: previewLine };
    if (this.document.uri.scheme === 'file' && origin.file !== this.document.uri.fsPath) {
      // a node that comes from a mounted file: open that file at its line
      const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(origin.file));
      const ed = await vscode.window.showTextDocument(doc, { viewColumn: this.sourceColumn ?? otherColumn(this.panel.viewColumn), preserveFocus: !focus });
      const r = lineRange(doc, origin.line);
      ed.selection = new vscode.Selection(r.start, r.end);
      ed.revealRange(r, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
      return;
    }
    const line = origin.line;
    const visible = vscode.window.visibleTextEditors.find((e) => e.document.uri.toString() === this.key);
    let editor = visible;
    if (!editor || focus) {
      if (this.document.isClosed) this.document = await vscode.workspace.openTextDocument(this.document.uri);
      editor = await vscode.window.showTextDocument(this.document, {
        viewColumn: visible?.viewColumn ?? this.sourceColumn ?? otherColumn(this.panel.viewColumn),
        preserveFocus: !focus,
      });
    }
    const r = lineRange(editor.document, line);
    editor.selection = new vscode.Selection(r.start, r.end);
    editor.revealRange(r, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  }

  private post(message: ToWebview) {
    void this.panel.webview.postMessage(message);
  }

  private html(): string {
    const webview = this.panel.webview;
    const nonce = randomBytes(16).toString('base64');
    const asset = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'dist', name));
    const csp = [
      `default-src 'none'`,
      `style-src ${webview.cspSource} 'nonce-${nonce}'`,
      `script-src 'nonce-${nonce}'`,
      `img-src ${webview.cspSource} https: data:`,
      `font-src ${webview.cspSource}`,
    ].join('; ');
    const state: PreviewState = { uri: this.key };
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="${asset('preview.css')}">
</head>
<body>
<div id="scope-root" class="scope-vscode" data-uri="${escapeHtml(state.uri)}" data-theme="${themeKind()}"></div>
<script nonce="${nonce}" src="${asset('webview.js')}"></script>
</body>
</html>`;
  }

  private dispose() {
    clearTimeout(this.updateTimer);
    clearTimeout(this.cursorTimer);
    if (Preview.open.get(this.key) === this) Preview.open.delete(this.key);
    for (const d of this.disposables) d.dispose();
  }
}

function otherColumn(column: vscode.ViewColumn | undefined): vscode.ViewColumn {
  return column === vscode.ViewColumn.One ? vscode.ViewColumn.Two : vscode.ViewColumn.One;
}

function basename(uri: vscode.Uri): string {
  return uri.path.slice(uri.path.lastIndexOf('/') + 1);
}

/** The document a command applies to: the clicked resource, else the active Scope editor. */
async function targetDocument(uri: unknown): Promise<vscode.TextDocument | undefined> {
  if (uri instanceof vscode.Uri) return vscode.workspace.openTextDocument(uri);
  const document = vscode.window.activeTextEditor?.document;
  if (document && isScope(document)) return document;
  void vscode.window.showInformationMessage('Open a .scope file first.');
  return undefined;
}

// ------------------------------------------------------------------ export

async function exportHtml(extensionUri: vscode.Uri, document: vscode.TextDocument) {
  const bytes = await vscode.workspace.fs.readFile(vscode.Uri.joinPath(extensionUri, 'dist', 'standalone.js'));
  const name = basename(document.uri).replace(/\.scope$/i, '') || 'diagram';
  const html = standaloneHtml({
    title: analyze(document).doc.meta.title || name,
    source: previewSource(document).text,
    script: new TextDecoder().decode(bytes),
  });
  const target = document.isUntitled
    ? await vscode.window.showSaveDialog({ filters: { HTML: ['html'] }, saveLabel: 'Export' })
    : vscode.Uri.joinPath(document.uri, '..', `${name}.html`);
  if (!target) return;
  await vscode.workspace.fs.writeFile(target, new TextEncoder().encode(html));
  const open = 'Open in Browser';
  if ((await vscode.window.showInformationMessage(`Exported ${basename(target)}`, open)) === open) {
    await vscode.env.openExternal(target);
  }
}

// ------------------------------------------------------------------ language features

const SEVERITY = { error: vscode.DiagnosticSeverity.Error, warning: vscode.DiagnosticSeverity.Warning };

const COMPLETION_KIND: Record<CandidateKind, vscode.CompletionItemKind> = {
  kind: vscode.CompletionItemKind.TypeParameter,
  keyword: vscode.CompletionItemKind.Keyword,
  node: vscode.CompletionItemKind.Reference,
  property: vscode.CompletionItemKind.Property,
  value: vscode.CompletionItemKind.EnumMember,
};

function toDocumentSymbol(document: vscode.TextDocument, s: OutlineSymbol): vscode.DocumentSymbol {
  const head = lineRange(document, s.line);
  const range = new vscode.Range(head.start.with({ character: 0 }), lineRange(document, s.endLine).end);
  const sym = new vscode.DocumentSymbol(s.name, s.detail, vscode.SymbolKind[s.kind], range, head);
  sym.children = s.children.map((c) => toDocumentSymbol(document, c));
  return sym;
}

const languageFeatures: vscode.DocumentSymbolProvider &
  vscode.FoldingRangeProvider &
  vscode.DefinitionProvider &
  vscode.HoverProvider &
  vscode.CompletionItemProvider = {
  provideDocumentSymbols(document) {
    const { doc, lines } = analyze(document);
    return outline(doc, lines).map((s) => toDocumentSymbol(document, s));
  },

  provideFoldingRanges(document) {
    const { doc, lines } = analyze(document);
    return foldingRanges(doc, lines).map((f) => new vscode.FoldingRange(f.start - 1, f.end - 1));
  },

  provideDefinition(document, position) {
    const { doc, lines } = analyze(document);
    const hit = refAt(doc, lines, position.line + 1, position.character);
    const node = hit && hit.world.nodes[hit.node];
    if (!hit || !node || node.line === position.line + 1) return undefined;
    const target = lineRange(document, node.line);
    const link: vscode.LocationLink = {
      originSelectionRange: new vscode.Range(position.line, hit.start, position.line, hit.end),
      targetUri: document.uri,
      targetRange: target,
      targetSelectionRange: target,
    };
    return [link];
  },

  provideHover(document, position) {
    const { doc, lines } = analyze(document);
    const hit = refAt(doc, lines, position.line + 1, position.character);
    if (!hit) return undefined;
    return new vscode.Hover(
      new vscode.MarkdownString(describeNode(hit.world, hit.node)),
      new vscode.Range(position.line, hit.start, position.line, hit.end),
    );
  },

  provideCompletionItems(document, position) {
    const { doc, lines } = analyze(document);
    const c = completionAt(doc, lines, position.line + 1, position.character);
    if (!c) return undefined;
    const range = new vscode.Range(position.line, c.start, position.line, position.character);
    return c.items.map((it) => {
      const item = new vscode.CompletionItem(it.label, COMPLETION_KIND[it.kind]);
      item.detail = it.detail;
      if (it.documentation) item.documentation = it.documentation;
      item.range = range;
      return item;
    });
  },
};

/** Problems on the document's own lines, with its mounts in place so references into them resolve. */
function problems(document: vscode.TextDocument): Diagnostic[] {
  const { text, origin } = previewSource(document);
  const doc = parse(text);
  return [...doc.diagnostics, ...lint(doc, text)].flatMap((d) => {
    const at = origin(d.line);
    return at?.file === document.uri.fsPath ? [{ ...d, line: at.line }] : [];
  });
}

// ------------------------------------------------------------------ agent skill

async function addSkill() {
  type Item = vscode.QuickPickItem & { skills: string };
  const items: Item[] = [
    ...(vscode.workspace.workspaceFolders ?? [])
      .filter((f) => f.uri.scheme === 'file')
      .map((f) => ({ label: f.name, description: '.claude/skills', detail: 'Only this project. Commit it to share it with your team.', skills: join(f.uri.fsPath, '.claude/skills') })),
    { label: 'All my projects', description: '~/.claude/skills', detail: 'Your home folder on this computer.', skills: join(homedir(), '.claude/skills') },
  ];
  const picked = await vscode.window.showQuickPick(items, { title: 'Add the Scope skill for coding agents', placeHolder: 'Where should the skill go?' });
  if (!picked) return;
  try {
    let done = installSkill(picked.skills);
    if (done.result === 'differs') {
      const replace = 'Replace';
      const answer = await vscode.window.showWarningMessage(
        'A different copy of the Scope skill is already there.',
        { modal: true, detail: `${done.dir}\n\nIt is an older version, or someone edited it. Replacing it discards any edits.` },
        replace,
      );
      if (answer !== replace) return;
      done = installSkill(picked.skills, true);
    }
    const open = 'Open SKILL.md';
    const message = done.result === 'current' ? 'The Scope skill is already up to date.' : `Scope skill ${done.result}. Ask your coding agent to document this repository with Scope.`;
    if ((await vscode.window.showInformationMessage(message, open)) === open) await vscode.window.showTextDocument(vscode.Uri.file(join(done.dir, 'SKILL.md')));
  } catch (e) {
    void vscode.window.showErrorMessage(`Could not add the Scope skill: ${(e as Error).message}`);
  }
}

// ------------------------------------------------------------------ activation

export function activate(context: vscode.ExtensionContext) {
  const { extensionUri, subscriptions } = context;
  const diagnostics = vscode.languages.createDiagnosticCollection(LANGUAGE);
  const diagnosticTimers = new Map<string, ReturnType<typeof setTimeout>>();

  const publishDiagnostics = (document: vscode.TextDocument) => {
    diagnosticTimers.delete(document.uri.toString());
    if (document.isClosed) return;
    diagnostics.set(
      document.uri,
      problems(document).map((d) => {
        const diagnostic = new vscode.Diagnostic(lineRange(document, d.line), d.message, SEVERITY[d.severity]);
        diagnostic.source = 'scope';
        return diagnostic;
      }),
    );
  };
  const scheduleDiagnostics = (document: vscode.TextDocument) => {
    const key = document.uri.toString();
    clearTimeout(diagnosticTimers.get(key));
    diagnosticTimers.set(key, setTimeout(() => publishDiagnostics(document), DIAGNOSTICS_DELAY));
  };
  vscode.workspace.textDocuments.filter(isScope).forEach(publishDiagnostics);

  const selector: vscode.DocumentSelector = { language: LANGUAGE };
  subscriptions.push(
    diagnostics,
    { dispose: () => diagnosticTimers.forEach((t) => clearTimeout(t)) },

    vscode.commands.registerCommand('scope.openPreview', async (uri?: unknown) => {
      const document = await targetDocument(uri);
      if (document) Preview.show(document, extensionUri, false);
    }),
    vscode.commands.registerCommand('scope.openPreviewToSide', async (uri?: unknown) => {
      const document = await targetDocument(uri);
      if (document) Preview.show(document, extensionUri, true);
    }),
    vscode.commands.registerCommand('scope.exportHtml', async (uri?: unknown) => {
      const document = await targetDocument(uri);
      if (document) await exportHtml(extensionUri, document);
    }),
    vscode.commands.registerCommand('scope.addSkill', addSkill),

    vscode.window.registerWebviewPanelSerializer(VIEW_TYPE, {
      async deserializeWebviewPanel(panel, state: PreviewState | undefined) {
        try {
          if (!state?.uri) throw new Error('no document');
          const document = await vscode.workspace.openTextDocument(vscode.Uri.parse(state.uri));
          new Preview(panel, document, extensionUri, undefined);
        } catch {
          panel.dispose();
        }
      },
    }),

    vscode.workspace.onDidOpenTextDocument((document) => {
      if (isScope(document)) publishDiagnostics(document);
    }),
    vscode.workspace.onDidChangeTextDocument(({ document }) => {
      if (!isScope(document)) return;
      scheduleDiagnostics(document);
      Preview.open.get(document.uri.toString())?.scheduleUpdate(document);
    }),
    vscode.workspace.onDidCloseTextDocument((document) => {
      clearTimeout(diagnosticTimers.get(document.uri.toString()));
      diagnostics.delete(document.uri);
    }),
    vscode.window.onDidChangeTextEditorSelection((e) => {
      // Only user-driven moves: programmatic selections (click-to-source) must not echo back.
      const { kind, textEditor } = e;
      if (kind !== vscode.TextEditorSelectionChangeKind.Keyboard && kind !== vscode.TextEditorSelectionChangeKind.Mouse) return;
      if (!isScope(textEditor.document)) return;
      if (!vscode.workspace.getConfiguration('scope.preview', textEditor.document).get<boolean>('followCursor', true)) return;
      const preview = Preview.open.get(textEditor.document.uri.toString());
      if (preview?.panel.visible) preview.followCursor(textEditor.document, e.selections[0].active.line + 1);
    }),
    vscode.window.onDidChangeActiveColorTheme(() => {
      const theme = themeKind();
      for (const p of Preview.open.values()) p.setTheme(theme);
    }),

    vscode.languages.registerDocumentSymbolProvider(selector, languageFeatures, { label: 'Scope' }),
    vscode.languages.registerFoldingRangeProvider(selector, languageFeatures),
    vscode.languages.registerDefinitionProvider(selector, languageFeatures),
    vscode.languages.registerHoverProvider(selector, languageFeatures),
    vscode.languages.registerCompletionItemProvider(selector, languageFeatures, '[', '>', '.', '/', ':', '{', ','),
  );

  return {
    extendMarkdownIt(md: MarkdownIt) {
      return scopeFencePlugin(md);
    },
  };
}
