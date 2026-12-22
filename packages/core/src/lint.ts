// Problems that do not stop a document from rendering but leave the reader with a dead link or a
// style that silently does nothing. `scope check` and VS Code report them; pages do not show them.
import { eachInline, findNodeIn, viewWorld } from './parse.ts';
import { FIGURES, FIGURE_STATES } from './figures.ts';
import type { Attrs, Diagnostic, Inline, ScopeDoc, World } from './types.ts';

/** Named colors. The view maps each to a hex value. */
export const COLORS = [
  'indigo', 'blue', 'sky', 'violet', 'purple', 'teal', 'emerald', 'green', 'lime', 'slate',
  'gray', 'neutral', 'amber', 'yellow', 'orange', 'red', 'rose', 'pink', 'cyan',
]; // prettier-ignore

const VALUES: Record<string, string[]> = {
  status: ['planned', 'new', 'changed', 'deprecated'],
  shape: ['box', 'round', 'cylinder', 'pipe', 'person', 'hex', 'note'],
  layout: ['flow', 'grid', 'row', 'column'],
  dir: ['down', 'right'],
  border: ['solid', 'dashed', 'none'],
  state: FIGURE_STATES,
  figure: [...Object.keys(FIGURES), 'none'],
};
const EDGE_VALUES: Record<string, string[]> = { style: ['solid', 'dashed', 'dotted'] };
const NODE_ATTRS = ['color', 'hue', 'open', 'mono', 'src', 'link', ...Object.keys(VALUES)];
const EDGE_ATTRS = ['color', 'weight', ...Object.keys(EDGE_VALUES)];

/** Warnings about links to nodes that do not exist and attributes that have no effect. `src` is the text `doc` was parsed from. */
export function lint(doc: ScopeDoc, src: string): Diagnostic[] {
  const lines = src.split(/\r\n?|\n/);
  const out: Diagnostic[] = [];
  const seen = new Set<string>();
  const warn = (line: number, message: string) => {
    const key = `${line}:${message}`;
    if (!seen.has(key)) out.push({ line, message, severity: 'warning' });
    seen.add(key);
  };

  /** A run of text only knows the line its block starts on; look for the link from there. */
  const lineOf = (from: number, ref: string) => {
    for (let i = from - 1; i < lines.length; i++) if (lines[i].includes(`[[${ref}`)) return i + 1;
    return from;
  };
  const refs = (c: Inline[], line: number, home: World | null) => {
    for (const x of c) {
      if (x.t !== 'ref') continue;
      const w = home && !x.world ? home : viewWorld(doc.worlds, x.world, line);
      const written = x.world === null ? x.path : `${x.world}/${x.path}`;
      if (!w) warn(lineOf(line, written), x.world ? `Link [[${written}]]: unknown world "${x.world}"` : `Link [[${written}]]: the document has no world`);
      else if (x.path && findNodeIn(w, x.path) < 0) warn(lineOf(line, written), `Link [[${written}]]: no node "${x.path}" in world "${w.id}"`);
    }
  };
  for (const b of doc.blocks) eachInline([b], (c) => refs(c, b.line, null));

  const attrs = (a: Attrs, line: number, known: string[], values: Record<string, string[]>) => {
    for (const [k, v] of Object.entries(a)) {
      if (!known.includes(k)) warn(line, `Unknown attribute "${k}" has no effect`);
      else if (values[k] && !values[k].includes(v)) warn(line, `Unknown ${k} "${v}": use ${values[k].join(', ')}`);
      else if ((k === 'color' || k === 'hue') && !COLORS.includes(v) && !/^#([\da-f]{3}|[\da-f]{6})$/i.test(v)) {
        warn(line, `Unknown color "${v}": use a name like blue, teal or red, or #rrggbb`);
      }
    }
  };
  for (const w of doc.worlds) {
    for (const n of w.nodes) {
      if (n.idx) attrs(n.attrs, n.line, NODE_ATTRS, VALUES);
      if (n.attrs.state && !n.style.figure) warn(n.line, `"state" has no effect: a ${n.kind} has no figure`);
      else if (n.attrs.state && n.children.length) warn(n.line, `"state" has no effect: a box with boxes inside shows those, not its figure`);
      for (const p of n.note ?? []) eachInline([{ t: 'para', c: p, line: n.line }], (c) => refs(c, n.line, w));
    }
    for (const e of w.edges) attrs(e.attrs, e.line, EDGE_ATTRS, EDGE_VALUES);
    for (const t of w.tours) for (const s of t.steps) eachInline([{ t: 'para', c: s.caption, line: s.line }], (c) => refs(c, s.line, w));
  }
  return out.sort((a, b) => a.line - b.line);
}
