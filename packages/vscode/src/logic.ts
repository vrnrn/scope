// Editor-independent logic behind the extension's language features and previews.
// No `vscode` import: everything here is unit-tested with `node --test`.
//
// Line numbers are 1-based (as in @scope/core); columns are 0-based UTF-16 offsets.

import { findNode, indentOf, inlineText, KINDS, KIND_ALIASES, resolveRef, type ScopeDoc, type World } from '@scope/core';
import type { ThemeKind } from './protocol.ts';

const ID = /^[A-Za-z_$][\w$-]*/;
const REF = /^[A-Za-z_$][\w$]*(?:[.-][\w$]+)*/;
const ARROW = /^(?:<->|->|~>|=>|--)/;
const WORLD_OPENER = /^\s*:::\s*\S/m;
const DOC_REF = /\[\[([^\]|]*)(?:\|[^\]]*)?\]\]/g;

export { indentOf };

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

// ------------------------------------------------------------------ worlds & lines

/** Turn the body of a ```scope fence into a complete document. */
export function wrapFence(src: string): string {
  return WORLD_OPENER.test(src) ? src : `::: Diagram\n${src.replace(/\s+$/, '')}\n:::\n`;
}

/** A document may force `theme: light|dark` in its front matter; otherwise it follows the editor. */
export function effectiveTheme(meta: Record<string, string>, editor: ThemeKind): ThemeKind {
  return meta.theme === 'light' || meta.theme === 'dark' ? meta.theme : editor;
}

/** The world whose `:::` block contains `line` (header and closing line included). */
export function worldAt(doc: ScopeDoc, line: number): World | null {
  return doc.worlds.find((w) => line >= w.start && line <= w.end) ?? null;
}

/** The world a `[[ref]]` without a world id resolves against: the nearest preceding one, else the first. */
export function contextWorld(doc: ScopeDoc, line: number): World | null {
  let ctx: World | null = null;
  for (const w of doc.worlds) if (w.start <= line) ctx = w;
  return ctx ?? doc.worlds[0] ?? null;
}

/** Whether `line` is inside a world's body (not its `:::` header or closing line). */
export function inWorldBody(w: World, lines: readonly string[], line: number): boolean {
  if (line <= w.start || line > w.end) return false;
  return line < w.end || lines[w.end - 1]?.trim() !== ':::';
}

/** The node the preview should fly to for an editor cursor on `line`: nearest node at or above it. */
export function nodeAtLine(doc: ScopeDoc, line: number): { world: string; path: string } | null {
  const w = worldAt(doc, line);
  if (!w) return null;
  let best = 0;
  for (const n of w.nodes) if (n.idx > 0 && n.line <= line && n.line > w.nodes[best].line) best = n.idx;
  return { world: w.id, path: w.nodes[best].path };
}

/** Last line of the indentation block that starts at `line`, not past `limit`. */
export function blockEnd(lines: readonly string[], line: number, limit: number): number {
  const base = indentOf(lines[line - 1] ?? '');
  let end = line;
  for (let l = line + 1; l <= limit; l++) {
    const text = lines[l - 1];
    if (!text.trim()) continue;
    if (indentOf(text) <= base) break;
    end = l;
  }
  return end;
}

function isEdgeLine(trimmed: string): boolean {
  if (ARROW.test(trimmed)) return true;
  const m = REF.exec(trimmed);
  return !!m && ARROW.test(trimmed.slice(m[0].length).trimStart());
}

const isDirective = (trimmed: string, indent: number) => indent === 0 && /^(style|kind|tour)\s/.test(trimmed);

/** Id declared by a node line: the second word when two identifiers lead the line (`kind id`), else the first. */
function nodeLineId(trimmed: string): { id: string; offset: number } | null {
  const m = /^([A-Za-z_$][\w$-]*)(\s+)([A-Za-z_$][\w$-]*)/.exec(trimmed);
  if (m) return { id: m[3], offset: m[1].length + m[2].length };
  const one = ID.exec(trimmed);
  return one ? { id: one[0], offset: 0 } : null;
}

/**
 * Replays the parser's indentation stack up to `line` to find the node that owns it
 * (the scope its references resolve in), and whether the line is a tour step.
 */
export function scopeAt(w: World, lines: readonly string[], line: number): { owner: number; inTour: boolean } {
  const stack = [{ indent: -1, idx: 0 }];
  let tourIndent = -1;
  const pop = (indent: number) => {
    while (stack.length > 1 && stack[stack.length - 1].indent >= indent) stack.pop();
  };
  for (let l = w.start + 1; l < line; l++) {
    const text = lines[l - 1];
    const t = text.trim();
    if (!t || t.startsWith('//')) continue;
    const indent = indentOf(text);
    if (tourIndent >= 0) {
      if (indent > tourIndent) continue;
      tourIndent = -1;
    }
    pop(indent);
    if (indent === 0 && /^tour\s/.test(t)) tourIndent = 0;
    if (isDirective(t, indent) || t.startsWith('>') || isEdgeLine(t)) continue;
    const decl = nodeLineId(t);
    const parent = stack[stack.length - 1].idx;
    const child = decl && w.nodes[parent].children.find((c) => w.nodes[c].id === decl.id);
    if (child !== undefined && child !== null) stack.push({ indent, idx: child });
  }
  const indent = indentOf(lines[line - 1] ?? '');
  if (tourIndent >= 0 && indent > tourIndent) return { owner: 0, inTour: true };
  pop(indent);
  return { owner: stack[stack.length - 1].idx, inTour: false };
}

// ------------------------------------------------------------------ references

const byIdCache = new WeakMap<World, Map<string, number>>();

/** Resolve a reference the way the parser does, from the scope of node `scope`. */
export function resolveIn(w: World, scope: number, ref: string): number {
  let byId = byIdCache.get(w);
  if (!byId) {
    byId = new Map();
    for (const n of w.nodes) if (n.idx > 0) byId.set(n.id, byId.has(n.id) ? -1 : n.idx);
    byIdCache.set(w, byId);
  }
  return resolveRef(w.nodes, byId, scope, ref);
}

export type RefHit = { world: World; node: number; start: number; end: number };

/** The node referenced (or declared) at a position: `[[refs]]`, edge endpoints, tour steps and node ids. */
export function refAt(doc: ScopeDoc, lines: readonly string[], line: number, col: number): RefHit | null {
  const text = lines[line - 1] ?? '';
  for (const m of text.matchAll(DOC_REF)) {
    const start = m.index;
    const end = start + m[0].length;
    if (col < start || col > end) continue;
    let target = m[1].trim();
    let w = contextWorld(doc, line);
    const slash = target.indexOf('/');
    if (slash >= 0) {
      w = doc.worlds.find((x) => x.id === target.slice(0, slash)) ?? null;
      target = target.slice(slash + 1);
    }
    const node = w ? findNode(w, target) : -1;
    return w && node >= 0 ? { world: w, node, start, end } : null;
  }

  const w = worldAt(doc, line);
  if (!w || !inWorldBody(w, lines, line)) return null;
  const t = text.trim();
  const lead = text.length - text.trimStart().length;
  if (!t || t.startsWith('//') || t.startsWith('>') || isDirective(t, lead)) return null;
  const { owner, inTour } = scopeAt(w, lines, line);

  const resolveToken = (tok: { start: number; ref: string }, scope: number): RefHit | null => {
    // Resolve up to the end of the dotted segment under the cursor: `planner|.replan` -> `planner`.
    const dot = tok.ref.indexOf('.', col - tok.start);
    const ref = dot < 0 ? tok.ref : tok.ref.slice(0, dot);
    const node = resolveIn(w, scope, ref);
    return node > 0 ? { world: w, node, start: tok.start, end: tok.start + ref.length } : null;
  };
  const within = (tok: { start: number; ref: string }) => col >= tok.start && col <= tok.start + tok.ref.length;

  if (inTour) {
    const m = REF.exec(t);
    const tok = m && { start: lead, ref: m[0] };
    return tok && within(tok) ? resolveToken(tok, 0) : null;
  }
  if (isEdgeLine(t)) {
    const tok = edgeTokens(text).find(within);
    return tok ? resolveToken(tok, owner) : null;
  }
  const decl = nodeLineId(t);
  if (!decl) return null;
  const start = lead + decl.offset;
  if (col < start || col > start + decl.id.length) return null;
  const node = w.nodes[owner].children.find((c) => w.nodes[c].id === decl.id);
  return node === undefined ? null : { world: w, node, start, end: start + decl.id.length };
}

/** Reference tokens of an edge line (`a -> b.c ~> d "label"`), with their columns. */
export function edgeTokens(text: string): { start: number; ref: string }[] {
  const out: { start: number; ref: string }[] = [];
  let i = text.length - text.trimStart().length;
  const skipWs = () => {
    while (i < text.length && /\s/.test(text[i])) i++;
  };
  const takeRef = () => {
    const m = REF.exec(text.slice(i));
    if (!m) return false;
    out.push({ start: i, ref: m[0] });
    i += m[0].length;
    return true;
  };
  if (!ARROW.test(text.slice(i)) && !takeRef()) return out;
  for (;;) {
    skipWs();
    const a = ARROW.exec(text.slice(i));
    if (!a) return out;
    i += a[0].length;
    skipWs();
    if (!takeRef()) return out;
  }
}

// ------------------------------------------------------------------ hover

/** Markdown describing a node, for hovers. */
export function describeNode(w: World, idx: number): string {
  const n = w.nodes[idx];
  const parts = [`**${n.label}** \`${n.kind}\``];
  if (n.signature) parts.push('```ts\n' + `${n.id}${n.signature}` + '\n```');
  if (n.noteText) parts.push(n.noteText);
  parts.push(`*${w.id}/${n.path}* · ${n.children.length ? `${n.children.length} inside` : 'leaf'}`);
  return parts.join('\n\n');
}

// ------------------------------------------------------------------ completion

export type CandidateKind = 'kind' | 'keyword' | 'node';
export type Candidate = { label: string; kind: CandidateKind; detail: string; documentation?: string };
export type Completion = { start: number; items: Candidate[] };

const DIRECTIVES: Candidate[] = [
  { label: 'style', kind: 'keyword', detail: 'style <kind|#tag> { attrs }' },
  { label: 'kind', kind: 'keyword', detail: 'kind <name> { attrs } — declare a kind' },
  { label: 'tour', kind: 'keyword', detail: 'tour <id> "Title" — a guided camera path' },
];

/** Kinds usable in a world: built-ins, aliases and kinds declared with `kind` inside it. */
export function kindCandidates(w: World): Candidate[] {
  const items: Candidate[] = Object.keys(KINDS).map((k) => ({ label: k, kind: 'kind', detail: 'kind' }));
  for (const [alias, canon] of Object.entries(KIND_ALIASES)) items.push({ label: alias, kind: 'kind', detail: `alias of ${canon}` });
  for (const k of w.kinds) if (!items.some((c) => c.label === k)) items.push({ label: k, kind: 'kind', detail: 'declared kind' });
  return items;
}

/** Every node of a world as a reference completion, optionally prefixed with `world/`. */
export function nodeCandidates(w: World, prefix = ''): Candidate[] {
  return w.nodes.slice(1).map((n) => ({
    label: prefix + n.path,
    kind: 'node',
    detail: n.label === n.id ? n.kind : `${n.kind} · ${n.label}`,
    documentation: [n.signature && n.id + n.signature, n.noteText].filter(Boolean).join('\n\n') || undefined,
  }));
}

/**
 * What to complete at a position: node paths inside `[[` (any line) and after an arrow (in worlds),
 * kinds and directives at the start of a world line, references at the start of a tour step.
 */
export function completionAt(doc: ScopeDoc, lines: readonly string[], line: number, col: number): Completion | null {
  const before = (lines[line - 1] ?? '').slice(0, col);
  const docRef = /\[\[([^\]|]*)$/.exec(before);
  if (docRef) {
    const ctx = contextWorld(doc, line);
    const items = doc.worlds.flatMap((w) => nodeCandidates(w, w === ctx ? '' : `${w.id}/`));
    return { start: col - docRef[1].length, items };
  }
  const w = worldAt(doc, line);
  if (!w || !inWorldBody(w, lines, line)) return null;
  const t = before.trimStart();
  if (t.startsWith('//') || t.startsWith('>')) return null;
  const afterArrow = /(?:<->|->|~>|=>|--)\s*([\w$.-]*)$/.exec(before);
  if (afterArrow) return { start: col - afterArrow[1].length, items: nodeCandidates(w) };
  const lineStart = /^(\s*)([\w$-]*)$/.exec(before);
  if (!lineStart) return null;
  const start = col - lineStart[2].length;
  if (scopeAt(w, lines, line).inTour) return { start, items: nodeCandidates(w) };
  const items = kindCandidates(w);
  return { start, items: lineStart[1] ? items : [...items, ...DIRECTIVES] };
}

// ------------------------------------------------------------------ outline & folding

export type SymbolKindName =
  | 'String'
  | 'Namespace'
  | 'Package'
  | 'Module'
  | 'Object'
  | 'File'
  | 'Class'
  | 'Function'
  | 'Method'
  | 'Struct'
  | 'Event'
  | 'Interface';

export type OutlineSymbol = {
  name: string;
  detail: string;
  kind: SymbolKindName;
  line: number;
  endLine: number;
  children: OutlineSymbol[];
};

const KIND_SYMBOL: Record<string, SymbolKindName> = {
  system: 'Package',
  service: 'Module',
  agent: 'Object',
  module: 'Module',
  file: 'File',
  class: 'Class',
  fn: 'Function',
  store: 'Struct',
  queue: 'Event',
  actor: 'Interface',
  external: 'Interface',
  ui: 'Interface',
  group: 'Namespace',
  box: 'Object',
};

/** Last non-blank line at or before `line`. */
function trimBack(lines: readonly string[], line: number, floor: number): number {
  while (line > floor && !lines[line - 1]?.trim()) line--;
  return line;
}

/** Heading sections: each heading runs until the next heading of the same or a higher level. */
function headingSections(doc: ScopeDoc, lines: readonly string[]) {
  const heads = doc.blocks.flatMap((b) => (b.t === 'heading' ? [b] : []));
  return heads.map((h, i) => {
    const next = heads.slice(i + 1).find((x) => x.level <= h.level);
    return { heading: h, endLine: trimBack(lines, next ? next.line - 1 : lines.length, h.line) };
  });
}

/** Document outline: headings nest by level; worlds sit in their section; nodes nest by containment. */
export function outline(doc: ScopeDoc, lines: readonly string[]): OutlineSymbol[] {
  const roots: OutlineSymbol[] = [];
  const stack: { level: number; sym: OutlineSymbol }[] = [];
  const sections = new Map(headingSections(doc, lines).map((s) => [s.heading, s.endLine]));
  const add = (sym: OutlineSymbol) => (stack.length ? stack[stack.length - 1].sym.children : roots).push(sym);

  for (const b of doc.blocks) {
    if (b.t === 'heading') {
      while (stack.length && stack[stack.length - 1].level >= b.level) stack.pop();
      const sym: OutlineSymbol = {
        name: inlineText(b.c) || '(heading)',
        detail: '',
        kind: 'String',
        line: b.line,
        endLine: sections.get(b) ?? b.line,
        children: [],
      };
      add(sym);
      stack.push({ level: b.level, sym });
    } else if (b.t === 'world') {
      add(worldSymbol(b.world, lines));
    }
  }
  return roots;
}

function worldSymbol(w: World, lines: readonly string[]): OutlineSymbol {
  const bodyEnd = w.end - 1;
  const nodeSym = (idx: number): OutlineSymbol => {
    const n = w.nodes[idx];
    const children = n.children.map(nodeSym);
    const kind = n.kind === 'fn' && w.nodes[n.parent].kind === 'class' ? 'Method' : (KIND_SYMBOL[n.kind] ?? 'Object');
    const endLine = Math.max(blockEnd(lines, n.line, bodyEnd), ...children.map((c) => c.endLine));
    const detail = [n.kind, n.signature, n.label !== n.id ? n.label : ''].filter(Boolean).join(' ');
    return { name: n.id, detail, kind, line: n.line, endLine, children };
  };
  return {
    name: w.title,
    detail: `world ${w.id}`,
    kind: 'Namespace',
    line: w.start,
    endLine: Math.max(w.start, w.end),
    children: w.nodes[0].children.map(nodeSym),
  };
}

export type Fold = { start: number; end: number };

/** Folding ranges: front matter, worlds, indentation blocks inside worlds, code fences and heading sections. */
export function foldingRanges(doc: ScopeDoc, lines: readonly string[]): Fold[] {
  const folds: Fold[] = [];
  const push = (start: number, end: number) => {
    if (end > start) folds.push({ start, end });
  };
  if (lines[0]?.trim() === '---') {
    const close = lines.findIndex((l, i) => i > 0 && l.trim() === '---');
    if (close > 0) push(1, close + 1);
  }
  for (const w of doc.worlds) {
    push(w.start, w.end);
    for (let l = w.start + 1; l < w.end; l++) {
      const t = lines[l - 1].trim();
      if (t && !t.startsWith('//')) push(l, trimBack(lines, blockEnd(lines, l, w.end - 1), l));
    }
  }
  for (const b of doc.blocks) {
    if (b.t !== 'code') continue;
    const fence = /^(`{3,}|~{3,})/.exec(lines[b.line - 1].trim())?.[1];
    if (!fence) continue;
    const close = lines.findIndex((l, i) => i >= b.line && l.trim().startsWith(fence));
    push(b.line, close >= 0 ? close + 1 : lines.length);
  }
  for (const s of headingSections(doc, lines)) push(s.heading.line, s.endLine);
  return folds;
}

// ------------------------------------------------------------------ export

/**
 * A self-contained HTML page: the viewer bundle and the document source are inlined,
 * so the file opens in any browser without a server.
 */
export function standaloneHtml(o: { title: string; source: string; script: string }): string {
  const json = JSON.stringify(o.source).replace(/</g, '\\u003c');
  const script = o.script.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Scope for VS Code">
<title>${escapeHtml(o.title)}</title>
<style>html, body { margin: 0; } #scope-root { min-height: 100vh; }</style>
</head>
<body>
<div id="scope-root"></div>
<script type="application/json" id="scope-source">${json}</script>
<script>${script}</script>
</body>
</html>
`;
}
