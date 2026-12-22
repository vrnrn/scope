import type { Attrs, Diagnostic, Edge, EdgeArrow, Inline, ScopeNode, Tour, World } from './types.ts';
import { FIGURE_OF_WORD } from './figures.ts';
import { DEFAULT_STYLE, KINDS, KIND_ALIASES, applyStyle, type KindDef } from './kinds.ts';
import { parseInline, inlineText } from './inline.ts';

export type SrcLine = { text: string; line: number };

const ID = /^[A-Za-z_$][\w$-]*/;
const REF = /^[A-Za-z_$][\w$]*(?:[.-][\w$]+)*/;
const ARROW = /^(<->|->|~>|=>|--)/;

type RawEdge = { scope: number; refs: string[]; arrows: EdgeArrow[]; label: string | null; attrs: Attrs; line: number };
type RawTour = { id: string; title: string; steps: { ref: string; to: string | null; caption: string; line: number }[]; line: number };

export function slug(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'world';
}

export function parseWorld(title: string, attrs: Attrs, body: SrcLine[], start: number, end: number): World {
  const diagnostics: Diagnostic[] = [];
  const nodes: ScopeNode[] = [];
  const edgesRaw: RawEdge[] = [];
  const tours: RawTour[] = [];
  const styleByKind: Record<string, Record<string, string>> = {};
  const styleByTag: Record<string, Record<string, string>> = {};
  const declaredKinds: Record<string, KindDef & { base?: string }> = {};

  // Pre-pass: kind declarations, so nodes can use kinds declared later in the file.
  for (const l of body) {
    const m = /^kind\s+([A-Za-z_$][\w$-]*)\s*(\{.*\})?\s*$/.exec(l.text);
    if (m && indentOf(l.text) === 0) {
      const a = m[2] ? parseAttrs(m[2]) : {};
      declaredKinds[m[1]] = { ...(a as KindDef), ...(a.color ? { hue: a.color } : {}) };
    }
  }

  const isKind = (w: string) => w in KINDS || w in KIND_ALIASES || w in declaredKinds;
  /** the kinds that came with figures (0.5): a document that already declared one of them keeps its own */
  const givesWay = (w: string) => w in declaredKinds && !!KINDS[KIND_ALIASES[w] ?? w]?.figure && (KIND_ALIASES[w] ?? w) !== 'queue';
  const canonKind = (w: string) => (givesWay(w) ? w : (KIND_ALIASES[w] ?? w));

  const root: ScopeNode = mkNode(0, '', '', 'world', title, null, [], {}, -1, 0, start);
  nodes.push(root);

  const stack: { indent: number; idx: number }[] = [{ indent: -1, idx: 0 }];
  let lastNode = -1; // node that receives notes
  let lastNoteIndent = -1;
  let notes: Map<number, string[]> = new Map();
  /** `topic` and `stream` are queues that are drawn differently */
  const wordFigure = new Map<number, string>();
  let curTour: RawTour | null = null;
  let tourIndent = -1;

  for (const { text, line } of body) {
    const trimmed = text.trim();
    if (!trimmed || trimmed.startsWith('//')) {
      if (!trimmed && lastNode >= 0) {
        // blank line ends a note run but keeps the node
        lastNoteIndent = -1;
      }
      continue;
    }
    const indent = indentOf(text);

    // Tour steps
    if (curTour) {
      if (indent > tourIndent) {
        const m = REF.exec(trimmed);
        if (!m) {
          diagnostics.push({ line, message: `Tour step must start with a reference`, severity: 'error' });
        } else {
          // a step may be a node (`a caption`) or an edge (`a -> b caption`)
          let rest = trimmed.slice(m[0].length);
          let to: string | null = null;
          const em = /^\s*(?:->|~>|=>|<->|--)\s*/.exec(rest);
          if (em) {
            const m2 = REF.exec(rest.slice(em[0].length));
            if (m2) {
              to = m2[0];
              rest = rest.slice(em[0].length + m2[0].length);
            }
          }
          curTour.steps.push({ ref: m[0], to, caption: rest.trim(), line });
        }
        continue;
      }
      curTour = null;
    }

    while (stack.length > 1 && stack[stack.length - 1].indent >= indent) stack.pop();
    const owner = stack[stack.length - 1].idx;

    // Directives at indent 0
    if (indent === 0) {
      let m: RegExpExecArray | null;
      if ((m = /^style\s+(#?[A-Za-z_$][\w$-]*)\s*(\{.*\})\s*$/.exec(trimmed))) {
        const a = parseAttrs(m[2]);
        if (m[1].startsWith('#')) styleByTag[m[1].slice(1)] = { ...styleByTag[m[1].slice(1)], ...a };
        else styleByKind[canonKind(m[1])] = { ...styleByKind[canonKind(m[1])], ...a };
        continue;
      }
      if (/^kind\s+/.test(trimmed)) continue; // handled in pre-pass
      if ((m = /^tour\s+([A-Za-z_$][\w$-]*)(?:\s+"([^"]*)")?\s*$/.exec(trimmed))) {
        curTour = { id: m[1], title: m[2] ?? m[1], steps: [], line };
        tourIndent = indent;
        tours.push(curTour);
        lastNode = -1;
        continue;
      }
    }

    // Note
    if (trimmed.startsWith('>') && !trimmed.startsWith('>>')) {
      const target = owner;
      if (target <= 0) {
        diagnostics.push({ line, message: 'Note (>) must be indented under a node', severity: 'warning' });
        continue;
      }
      const arr = notes.get(target) ?? [];
      arr.push(trimmed.replace(/^>\s?/, ''));
      notes.set(target, arr);
      lastNoteIndent = indent;
      continue;
    }

    // Edge with implicit source
    if (ARROW.test(trimmed)) {
      const e = parseEdge('@' + trimmed, line, owner, diagnostics);
      if (e) edgesRaw.push(e);
      continue;
    }

    // Edge line
    const rm = REF.exec(trimmed);
    if (rm && ARROW.test(trimmed.slice(rm[0].length).trimStart())) {
      const e = parseEdge(trimmed, line, owner, diagnostics);
      if (e) edgesRaw.push(e);
      continue;
    }

    // Node line
    const parsed = parseNodeLine(trimmed, isKind, canonKind);
    if (!parsed) {
      diagnostics.push({ line, message: `Cannot read line: "${trimmed}"`, severity: 'error' });
      continue;
    }
    const parent = owner;
    const p = nodes[parent];
    // Re-open an existing sibling with the same id
    const existing = p.children.find((c) => nodes[c].id === parsed.id);
    let idx: number;
    if (existing !== undefined && (!parsed.explicitKind || nodes[existing].kind === parsed.kind)) {
      idx = existing;
      const n = nodes[idx];
      if (parsed.label !== null) n.label = parsed.label;
      if (parsed.signature !== null) n.signature = parsed.signature;
      Object.assign(n.attrs, parsed.attrs);
      for (const t of parsed.tags) if (!n.tags.includes(t)) n.tags.push(t);
      if (parsed.mount) n.mount = parsed.mount;
    } else {
      if (existing !== undefined) {
        diagnostics.push({ line, message: `Duplicate id "${parsed.id}" in the same scope`, severity: 'warning' });
      }
      idx = nodes.length;
      const path = p.path ? `${p.path}.${parsed.id}` : parsed.id;
      const n = mkNode(
        idx,
        parsed.id,
        path,
        parsed.kind,
        parsed.label ?? parsed.id,
        parsed.signature,
        parsed.tags,
        parsed.attrs,
        parent,
        p.depth + 1,
        line,
      );
      n.mount = parsed.mount;
      if (parsed.figure) wordFigure.set(idx, parsed.figure);
      nodes.push(n);
      p.children.push(idx);
    }
    stack.push({ indent, idx });
    lastNode = idx;
    lastNoteIndent = -1;
  }
  void lastNoteIndent;

  // Attach notes
  for (const [idx, lines] of notes) {
    const paras: string[][] = [[]];
    for (const l of lines) {
      if (l.trim() === '') paras.push([]);
      else paras[paras.length - 1].push(l.trim());
    }
    const ps = paras.filter((p) => p.length).map((p) => parseInline(p.join(' ')));
    nodes[idx].note = ps;
    nodes[idx].noteText = ps.map(inlineText).join('\n');
  }

  // Style cascade
  for (const n of nodes) {
    let s = { ...DEFAULT_STYLE };
    const builtin = KINDS[n.kind];
    const dk = declaredKinds[n.kind];
    if (builtin && !givesWay(n.kind)) s = applyStyle(s, builtin);
    if (wordFigure.has(n.idx)) s.figure = wordFigure.get(n.idx)!;
    if (dk) s = applyStyle(s, dk);
    if (styleByKind[n.kind]) s = applyStyle(s, styleByKind[n.kind]);
    for (const t of n.tags) if (styleByTag[t]) s = applyStyle(s, styleByTag[t]);
    s = applyStyle(s, n.attrs);
    n.style = s;
  }

  // Resolve references
  const byId = new Map<string, number>(); // unique id -> idx, -1 when ambiguous
  for (const n of nodes) {
    if (n.idx === 0) continue;
    byId.set(n.id, byId.has(n.id) ? -1 : n.idx);
  }
  const resolve = (scope: number, ref: string): number => resolveRef(nodes, byId, scope, ref);

  const edges: Edge[] = [];
  for (const r of edgesRaw) {
    const ids: number[] = [];
    let ok = true;
    for (const ref of r.refs) {
      const idx = ref === '@' ? r.scope : resolve(r.scope, ref);
      if (idx < 0 || (ref === '@' && idx === 0)) {
        diagnostics.push({
          line: r.line,
          message: ref === '@' ? 'Edge without a source must be indented under a node' : `Unknown reference "${ref}"`,
          severity: 'error',
        });
        ok = false;
        break;
      }
      ids.push(idx);
    }
    if (!ok) continue;
    for (let i = 0; i < r.arrows.length; i++) {
      // Labels/attrs apply to the last hop of a chain only when it has one hop; otherwise to every hop.
      edges.push({
        idx: edges.length,
        from: ids[i],
        to: ids[i + 1],
        arrow: r.arrows[i],
        label: r.label,
        attrs: r.attrs,
        line: r.line,
      });
    }
  }

  const outTours: Tour[] = tours.map((t) => ({
    id: t.id,
    title: t.title,
    line: t.line,
    steps: t.steps.flatMap((s) => {
      const idx = resolve(0, s.ref);
      const to = s.to === null ? -1 : resolve(0, s.to);
      if (idx < 0 || (s.to !== null && to < 0)) {
        const bad = idx < 0 ? s.ref : s.to;
        diagnostics.push({ line: s.line, message: `Unknown reference "${bad}" in tour`, severity: 'error' });
        return [];
      }
      return [{ node: idx, to, caption: parseInline(s.caption) as Inline[], line: s.line }];
    }),
  }));

  return {
    id: attrs.id ?? slug(title),
    title,
    attrs,
    nodes,
    edges,
    tours: outTours,
    kinds: Object.keys(declaredKinds),
    diagnostics,
    start,
    end,
  };
}

export function resolveRef(nodes: ScopeNode[], byId: Map<string, number>, scope: number, ref: string): number {
  const segs = ref.split('.');
  let cur = -1;
  // First segment: walk up scopes
  for (let s = scope; s >= 0; s = nodes[s].parent) {
    const hit = childById(nodes, s, segs[0]);
    if (hit >= 0) {
      cur = hit;
      break;
    }
    // A reference to the scope node itself by its own id
    if (nodes[s].id === segs[0] && s !== 0) {
      cur = s;
      break;
    }
  }
  if (cur < 0) {
    const u = byId.get(segs[0]);
    if (u === undefined || u < 0) return -1;
    cur = u;
  }
  for (let i = 1; i < segs.length; i++) {
    let next = childById(nodes, cur, segs[i]);
    if (next < 0) next = uniqueDescendant(nodes, cur, segs[i]);
    if (next < 0) return -1;
    cur = next;
  }
  return cur;
}

function childById(nodes: ScopeNode[], p: number, id: string): number {
  for (const c of nodes[p].children) if (nodes[c].id === id) return c;
  return -1;
}

function uniqueDescendant(nodes: ScopeNode[], p: number, id: string): number {
  let found = -1;
  const st = [...nodes[p].children];
  while (st.length) {
    const c = st.pop()!;
    if (nodes[c].id === id) {
      if (found >= 0) return -1;
      found = c;
    }
    st.push(...nodes[c].children);
  }
  return found;
}

function mkNode(
  idx: number,
  id: string,
  path: string,
  kind: string,
  label: string,
  signature: string | null,
  tags: string[],
  attrs: Attrs,
  parent: number,
  depth: number,
  line: number,
): ScopeNode {
  return {
    idx,
    id,
    path,
    kind,
    label,
    signature,
    note: null,
    noteText: '',
    tags,
    attrs,
    style: { ...DEFAULT_STYLE },
    parent,
    children: [],
    depth,
    line,
    mount: null,
  };
}

export function indentOf(s: string): number {
  let n = 0;
  for (const c of s) {
    if (c === ' ') n++;
    else if (c === '\t') n += 4;
    else break;
  }
  return n;
}

type ParsedNode = {
  kind: string;
  explicitKind: boolean;
  id: string;
  label: string | null;
  signature: string | null;
  tags: string[];
  attrs: Attrs;
  mount: string | null;
  /** the figure its kind word asks for, where that is not the one of its kind */
  figure: string | null;
};

export function parseNodeLine(
  s: string,
  isKind: (w: string) => boolean,
  canonKind: (w: string) => string,
): ParsedNode | null {
  let m = ID.exec(s);
  if (!m) return null;
  let kind = 'box';
  let explicitKind = false;
  let figure: string | null = null;
  let rest = s.slice(m[0].length);
  let id = m[0];
  if (isKind(m[0])) {
    const r2 = rest.replace(/^\s+/, '');
    const m2 = r2 !== rest ? ID.exec(r2) : null;
    if (m2) {
      kind = canonKind(m[0]);
      explicitKind = true;
      figure = FIGURE_OF_WORD[m[0]] ?? null;
      id = m2[0];
      rest = r2.slice(m2[0].length);
    }
  }
  let signature: string | null = null;
  if (rest.startsWith('(')) {
    const close = balanced(rest, 0);
    if (close < 0) return null;
    signature = rest.slice(0, close + 1);
    rest = rest.slice(close + 1);
    const rt = /^\s*(:|->)\s*/.exec(rest);
    if (rt) {
      const end = returnTypeEnd(rest, rt[0].length);
      const type = rest.slice(rt[0].length, end).trim();
      if (type) {
        signature += `: ${type}`;
        rest = rest.slice(end);
      }
    }
  }
  let label: string | null = null;
  const tags: string[] = [];
  let attrs: Attrs = {};
  let mount: string | null = null;
  rest = rest.trim();
  while (rest) {
    if (rest.startsWith('"')) {
      const q = readQuoted(rest);
      if (!q) return null;
      label = q.value;
      rest = rest.slice(q.end).trim();
    } else if (rest.startsWith('#')) {
      const t = /^#([\w$-]+)/.exec(rest);
      if (!t) return null;
      tags.push(t[1]);
      rest = rest.slice(t[0].length).trim();
    } else if (rest.startsWith('{')) {
      const j = balanced(rest, 0, '{', '}');
      if (j < 0) return null;
      attrs = { ...attrs, ...parseAttrs(rest.slice(0, j + 1)) };
      rest = rest.slice(j + 1).trim();
    } else if (rest.startsWith('@')) {
      const t = /^@\s*(\S+)/.exec(rest);
      if (!t) return null;
      mount = t[1];
      rest = rest.slice(t[0].length).trim();
    } else {
      return null;
    }
  }
  return { kind, explicitKind, id, label, signature, tags, attrs, mount, figure };
}

/** A double-quoted string starting at s[0]; `\\"` and `\\\\` are escapes. */
function readQuoted(s: string): { value: string; end: number } | null {
  let v = '';
  for (let i = 1; i < s.length; i++) {
    const c = s[i];
    if (c === '\\' && (s[i + 1] === '"' || s[i + 1] === '\\')) {
      v += s[++i];
    } else if (c === '"') return { value: v, end: i + 1 };
    else v += c;
  }
  return null;
}

/**
 * End of a return type: brackets of every kind are balanced, so `{ a: B }` and `Map<K, V>` work;
 * it stops at top level before ` "label"`, ` #tag`, ` {attrs}`, ` @ mount` or the end of the line.
 */
function returnTypeEnd(s: string, from: number): number {
  let depth = 0;
  for (let i = from; i < s.length; i++) {
    const c = s[i];
    if (depth === 0 && i > from && /\s/.test(s[i - 1]) && (c === '"' || c === '#' || c === '@' || (c === '{' && /^\{\s*[\w-]+\s*:/.test(s.slice(i)) && isAttrBlock(s, i)))) {
      return i;
    }
    if ('({[<'.includes(c)) depth++;
    else if (')}]>'.includes(c) && depth > 0 && !(c === '>' && (s[i - 1] === '=' || s[i - 1] === '-'))) depth--;
  }
  return s.length;
}

/** `{...}` at position i is a trailing attribute block (it closes at the end of the line). */
function isAttrBlock(s: string, i: number): boolean {
  const j = balanced(s, i, '{', '}');
  return j >= 0 && s.slice(j + 1).trim() === '';
}

function balanced(s: string, at: number, open = '(', close = ')'): number {
  let d = 0;
  for (let i = at; i < s.length; i++) {
    if (s[i] === open) d++;
    else if (s[i] === close && --d === 0) return i;
  }
  return -1;
}

export function parseAttrs(s: string): Attrs {
  const out: Attrs = {};
  const body = s.trim().replace(/^\{|\}$/g, '');
  const re = /\s*([\w-]+)\s*:\s*("([^"]*)"|[^,]+)\s*,?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) {
    out[m[1]] = (m[3] ?? m[2]).trim();
  }
  return out;
}

function parseEdge(s: string, line: number, scope: number, diags: Diagnostic[]): RawEdge | null {
  const refs: string[] = [];
  const arrows: EdgeArrow[] = [];
  let rest = s;
  if (rest.startsWith('@')) {
    refs.push('@');
    rest = rest.slice(1);
  } else {
    const m = REF.exec(rest);
    if (!m) return null;
    refs.push(m[0]);
    rest = rest.slice(m[0].length);
  }
  for (;;) {
    rest = rest.trimStart();
    const a = ARROW.exec(rest);
    if (!a) break;
    rest = rest.slice(a[0].length).trimStart();
    const r = REF.exec(rest);
    if (!r) {
      diags.push({ line, message: `Expected a reference after "${a[0]}"`, severity: 'error' });
      return null;
    }
    arrows.push(a[0] as EdgeArrow);
    refs.push(r[0]);
    rest = rest.slice(r[0].length);
  }
  rest = rest.trim();
  let label: string | null = null;
  let attrs: Attrs = {};
  if (rest.startsWith('"')) {
    const q = readQuoted(rest);
    if (q) {
      label = q.value;
      rest = rest.slice(q.end).trim();
    }
  } else if (rest.startsWith(':')) {
    // tolerate `a -> b: label`
    const t = rest.slice(1).trim();
    const brace = t.indexOf('{');
    label = (brace >= 0 ? t.slice(0, brace) : t).trim().replace(/^"|"$/g, '') || null;
    rest = brace >= 0 ? t.slice(brace) : '';
  }
  if (rest.startsWith('{')) {
    attrs = parseAttrs(rest);
    rest = '';
  }
  if (rest) diags.push({ line, message: `Unexpected text after edge: "${rest}"`, severity: 'warning' });
  if (!arrows.length) return null;
  return { scope, refs, arrows, label, attrs, line };
}
