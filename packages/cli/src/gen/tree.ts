// From file outlines to the diagram tree: system → packages → directories → files → classes → functions.
import { posix } from 'node:path';
import type { FileOutline, Sym } from './model.ts';
import type { Pkg } from './packages.ts';
import { IdScope } from './text.ts';

export type GKind = 'system' | 'service' | 'module' | 'file' | 'class' | 'type' | 'fn';

export type GNode = {
  kind: GKind;
  /** Source name; the id is derived from it. */
  name: string;
  label: string;
  signature: string | null;
  note: string | null;
  children: GNode[];
  parent: GNode | null;
  /** Assigned by `assignIds`. */
  id: string;
  /** Full dotted reference from the world root. */
  ref: string;
  /** Functions: what they call (see Sym.calls). */
  sym?: Sym;
  /** Repo-relative path of the file / directory / package this node stands for (the file, for symbols). */
  path?: string;
  /** Symbols: 1-based line of the declaration in `path`. */
  line?: number;
  /** Files: how many other files import this one, when that makes it one of the most used. */
  usedBy?: number;
};

export type GEdge = { from: GNode; to: GNode; arrow: '->' | '~>' };

export type TreeOptions = { name: string; maxSymbols: number };

export type Tree = {
  root: GNode;
  /** file path → node */
  files: Map<string, GNode>;
  /** directory path → the node that shows it (after chain collapsing) */
  dirs: Map<string, GNode>;
  /** package nodes, in order */
  packages: GNode[];
};

function gnode(kind: GKind, name: string, parent: GNode | null, init: Partial<GNode> = {}): GNode {
  const n: GNode = { kind, name, label: name, signature: null, note: null, children: [], parent, id: '', ref: '', ...init };
  parent?.children.push(n);
  return n;
}

type Trie = { path: string; dirs: Map<string, Trie>; files: string[] };

function trie(path: string, files: string[]): Trie {
  const root: Trie = { path, dirs: new Map(), files: [] };
  const pre = path ? path + '/' : '';
  for (const f of files) {
    const parts = f.slice(pre.length).split('/');
    let t = root;
    for (let i = 0; i < parts.length - 1; i++) {
      let next = t.dirs.get(parts[i]);
      if (!next) t.dirs.set(parts[i], (next = { path: t.path ? `${t.path}/${parts[i]}` : parts[i], dirs: new Map(), files: [] }));
      t = next;
    }
    t.files.push(f);
  }
  return root;
}

/** Files whose doc describes their directory. */
const INDEX_FILE = /^(index\.[cm]?[jt]sx?|__init__\.py|mod\.rs|lib\.rs|doc\.go)$/;

export function buildTree(outlines: FileOutline[], pkgs: Pkg[], opts: TreeOptions): Tree {
  const byPath = new Map(outlines.map((o) => [o.path, o]));
  const files = new Map<string, GNode>();
  const dirs = new Map<string, GNode>();
  const root = gnode('system', opts.name, null);
  dirs.set('', root);

  const rootPkg = pkgs.find((p) => p.dir === '');
  if (rootPkg?.description) root.note = rootPkg.description;
  const hoisted = pkgs.filter((p) => p.dir !== '');
  const owner = (f: string) => {
    let best: Pkg | null = null;
    for (const p of hoisted) if (f.startsWith(p.dir + '/') && (!best || p.dir.length > best.dir.length)) best = p;
    return best;
  };
  const owned = new Map<Pkg, string[]>();
  const loose: string[] = [];
  for (const o of outlines) {
    const p = owner(o.path);
    if (p) owned.set(p, [...(owned.get(p) ?? []), o.path]);
    else loose.push(o.path);
  }

  const fill = (n: GNode, t: Trie) => {
    // A container with no files and one directory absorbs it: `pkg/src/*` shows directly under pkg.
    while (!t.files.length && t.dirs.size === 1) {
      t = t.dirs.values().next().value!;
      dirs.set(t.path, n);
    }
    for (const [name, sub0] of [...t.dirs].sort(([a], [b]) => a.localeCompare(b))) {
      const parts = [name];
      let sub = sub0;
      const chain = [sub.path];
      while (!sub.files.length && sub.dirs.size === 1) {
        const [k, v] = sub.dirs.entries().next().value!;
        parts.push(k);
        sub = v;
        chain.push(sub.path);
      }
      const d = gnode('module', parts.join('/'), n, { path: sub.path });
      for (const c of chain) dirs.set(c, d);
      fill(d, sub);
    }
    for (const f of [...t.files].sort()) {
      const o = byPath.get(f)!;
      const fileNode = gnode('file', posix.basename(f), n, { path: f });
      files.set(f, fileNode);
      addSymbols(fileNode, o, opts.maxSymbols);
      if (n.kind === 'module' && !n.note && o.doc && INDEX_FILE.test(fileNode.name)) n.note = o.doc;
    }
  };

  const packages: GNode[] = [];
  for (const p of hoisted) {
    const mine = owned.get(p);
    if (!mine) continue; // a manifest without any source (docs site, config package)
    // Two packages with the same name (an npm app and a Rust crate, say) are told apart by directory.
    const dupe = hoisted.some((q) => q !== p && q.name === p.name);
    const n = gnode(p.app ? 'service' : 'module', dupe ? p.dir : p.name.replace(/^@[^/]+\//, ''), root, {
      label: dupe ? `${p.name} (${p.dir})` : p.name,
      path: p.dir,
      note: [p.description?.replace(/([^.!?…:])$/, '$1.'), `In \`${p.dir}/\`.`].filter(Boolean).join(' '),
    });
    dirs.set(p.dir, n);
    packages.push(n);
    fill(n, trie(p.dir, mine));
  }
  if (loose.length) fill(root, trie('', loose));
  return { root, files, dirs, packages };
}

/** Classes, types and functions of a file, keeping at most `cap` entries: exported ones first. */
function addSymbols(file: GNode, o: FileOutline, cap: number) {
  if (o.doc) file.note = o.doc;
  type Entry = { s: Sym; owner: Sym | null; rank: number };
  const entries: Entry[] = [];
  for (const s of o.symbols) {
    entries.push({ s, owner: null, rank: s.exported ? 0 : 2 });
    for (const m of s.children) entries.push({ s: m, owner: s, rank: m.exported ? 1 : 3 });
  }
  const keep = new Set<Sym>();
  // of equally public symbols, the ones the rest of the file leans on say the most about it
  const callers = new Map<string, number>();
  for (const e of entries) for (const c of e.s.calls) callers.set(c, (callers.get(c) ?? 0) + 1);
  const called = (e: Entry) => callers.get(e.owner ? `#${e.s.name}` : e.s.name) ?? 0;
  for (const e of [...entries].sort((a, b) => a.rank - b.rank || called(b) - called(a) || a.s.line - b.s.line).slice(0, cap)) {
    keep.add(e.s);
    if (e.owner) keep.add(e.owner);
  }
  const hidden = entries.length - entries.filter((e) => keep.has(e.s)).length;
  if (hidden > 0) file.note = `${file.note ? file.note + ' ' : ''}*(${hidden} more symbols not shown.)*`;
  const fnNode = (s: Sym, parent: GNode) => gnode('fn', s.name, parent, { signature: s.signature, note: s.doc, sym: s, path: o.path, line: s.line });
  for (const s of o.symbols) {
    if (!keep.has(s)) continue;
    if (s.kind === 'fn') {
      fnNode(s, file);
      continue;
    }
    const c = gnode(s.kind, s.name, file, { note: s.doc, path: o.path, line: s.line });
    for (const m of s.children) if (keep.has(m)) fnNode(m, c);
  }
}

/** Drop everything deeper than `depth` (the system is depth 1). */
export function prune(root: GNode, depth: number) {
  const visit = (n: GNode, d: number) => {
    if (d >= depth) n.children = [];
    for (const c of n.children) visit(c, d + 1);
  };
  visit(root, 1);
}

/** Ids unique among siblings, and full references from the world root. */
export function assignIds(root: GNode) {
  const visit = (n: GNode, scope: IdScope, prefix: string) => {
    n.id = scope.take(n.name);
    n.ref = prefix ? `${prefix}.${n.id}` : n.id;
    const inner = new IdScope();
    for (const c of n.children) visit(c, inner, n.ref);
  };
  visit(root, new IdScope(), '');
}

const depthOf = (n: GNode) => {
  let d = 0;
  for (let p = n.parent; p; p = p.parent) d++;
  return d;
};

const isAncestor = (a: GNode, b: GNode) => {
  for (let p: GNode | null = b; p; p = p.parent) if (p === a) return true;
  return false;
};

/** The node still in the (possibly pruned) tree that shows `n`. */
function visible(n: GNode, alive: Set<GNode>): GNode | null {
  for (let p: GNode | null = n; p; p = p.parent) if (alive.has(p)) return p;
  return null;
}

function lcaDepth(a: GNode, b: GNode): number {
  const seen = new Set<GNode>();
  for (let p: GNode | null = a; p; p = p.parent) seen.add(p);
  for (let p: GNode | null = b; p; p = p.parent) if (seen.has(p)) return depthOf(p);
  return 0;
}

/**
 * Fold edges onto nodes that survived pruning, drop self-loops and containment pairs, deduplicate,
 * and keep at most `max`, preferring edges that cross the biggest boundaries.
 */
export function selectEdges(edges: GEdge[], root: GNode, max: number): GEdge[] {
  const alive = new Set<GNode>();
  const st = [root];
  while (st.length) {
    const n = st.pop()!;
    alive.add(n);
    st.push(...n.children);
  }
  const seen = new Map<string, GEdge & { rank: number; order: number }>();
  edges.forEach((e, order) => {
    const from = visible(e.from, alive);
    const to = visible(e.to, alive);
    if (!from || !to || isAncestor(from, to) || isAncestor(to, from)) return;
    const key = `${from.ref}>${to.ref}`;
    const prev = seen.get(key);
    if (prev) {
      if (prev.arrow === '~>' && e.arrow === '->') prev.arrow = '->'; // a static import wins over a lazy one
      return;
    }
    seen.set(key, { from, to, arrow: e.arrow, rank: lcaDepth(from, to), order });
  });
  return [...seen.values()]
    .sort((a, b) => a.rank - b.rank || a.order - b.order)
    .slice(0, max)
    .sort((a, b) => a.order - b.order)
    .map(({ from, to, arrow }) => ({ from, to, arrow }));
}

/** The files most other files import, most used first. A handful of names tells a newcomer where to look. */
export function hubs(deps: GEdge[], files: number): GNode[] {
  const users = new Map<GNode, Set<GNode>>();
  for (const { from, to } of deps) if (to.kind === 'file') (users.get(to) ?? users.set(to, new Set()).get(to)!).add(from);
  const most = Math.min(8, Math.max(1, Math.round(files / 8)));
  const top = [...users].filter(([, u]) => u.size >= 4).sort((a, b) => b[1].size - a[1].size || a[0].path!.localeCompare(b[0].path!));
  return top.slice(0, most).map(([n, u]) => {
    n.usedBy = u.size;
    return n;
  });
}

/** Calls between functions of the same file (and between methods of the same class). */
export function callEdges(files: Iterable<GNode>): GEdge[] {
  const out: GEdge[] = [];
  for (const file of files) {
    const top = new Map<string, GNode>();
    for (const c of file.children) if (c.kind === 'fn') top.set(c.name, c);
    const fns: GNode[] = [];
    for (const c of file.children) {
      if (c.kind === 'fn') fns.push(c);
      else fns.push(...c.children.filter((m) => m.kind === 'fn'));
    }
    for (const fn of fns) {
      const siblings = fn.parent !== file ? new Map(fn.parent!.children.map((m) => [m.name, m])) : null;
      for (const name of fn.sym?.calls ?? []) {
        const target = name.startsWith('#') ? siblings?.get(name.slice(1)) : top.get(name);
        if (target && target !== fn) out.push({ from: fn, to: target, arrow: '->' });
      }
    }
  }
  return out;
}
