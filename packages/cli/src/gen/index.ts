// `scope gen`: turn a repository into a zoomable .scope architecture document.
import { readFileSync, statSync } from 'node:fs';
import { basename, join, relative, resolve, sep } from 'node:path';
import { extOf, isSource, LANGUAGES, listFiles, looksGenerated } from './discover.ts';
import { emitWorldBody, ENTRIES_PREFIX, SUMMARY_PREFIX, type TourStop } from './emit.ts';
import { extractTs, TS_EXTS } from './lang-ts.ts';
import { extractTreeSitter, TREE_SITTER_EXTS } from './lang-treesitter.ts';
import type { FileOutline } from './model.ts';
import { detectPackages } from './packages.ts';
import { Resolver } from './resolve.ts';
import { summarize } from './text.ts';
import { assignIds, buildTree, callEdges, prune, selectEdges, type GEdge, type GNode } from './tree.ts';

export { replaceGenerated } from './emit.ts';

export type GenOptions = {
  name?: string;
  /** Deepest level drawn; the system is 1, packages 2, … (default: everything). */
  depth?: number;
  includeTests?: boolean;
  /** Classes + functions + methods per file (default 40). */
  maxSymbols?: number;
  /** File dependency edges (default 1500); call edges have their own budget of the same size. */
  maxEdges?: number;
  /**
   * Directory the document will be written to: files, classes and functions get `{src: "path:line"}` relative to it,
   * so the document keeps pointing at the code when it moves with the repository. Default: the working
   * directory. `null` leaves `src` out.
   */
  srcBase?: string | null;
};

export type GenStats = {
  files: number;
  packages: number;
  nodes: number;
  functions: number;
  depEdges: number;
  callEdges: number;
  languages: [string, number][];
  ms: number;
};

export type GenResult = { doc: string; world: string; stats: GenStats };

const MAX_BYTES = 1_000_000;

export async function generate(repoDir: string, opts: GenOptions = {}): Promise<GenResult> {
  const t0 = performance.now();
  const root = resolve(repoDir);
  const all = listFiles(root);
  const filter = { includeTests: !!opts.includeTests };

  const outlines: FileOutline[] = [];
  for (const path of all) {
    if (!isSource(path, filter)) continue;
    const abs = join(root, path);
    let text: string;
    try {
      if (statSync(abs).size > MAX_BYTES) continue;
      text = readFileSync(abs, 'utf8');
    } catch {
      continue; // deleted but still tracked, or unreadable
    }
    if (looksGenerated(text)) continue;
    outlines.push(await extract(path, text));
  }

  const pkgs = detectPackages(root, all);
  const rootPkg = pkgs.find((p) => p.dir === '');
  const name = opts.name ?? rootPkg?.name ?? basename(root);
  const tree = buildTree(outlines, pkgs, { name, maxSymbols: opts.maxSymbols ?? 40 });

  // Import edges at file level: the renderer folds them onto whatever is visible.
  const resolver = new Resolver(root, all, new Set(outlines.map((o) => o.path)), pkgs);
  const deps: GEdge[] = [];
  for (const o of outlines) {
    const from = tree.files.get(o.path)!;
    for (const imp of o.imports)
      for (const t of resolver.resolve(o, imp)) {
        const to = tree.files.get(t) ?? tree.dirs.get(t);
        if (to && to !== from) deps.push({ from, to, arrow: imp.dynamic ? '~>' : '->' });
      }
  }

  if (opts.depth) prune(tree.root, opts.depth);
  assignIds(tree.root);
  const maxEdges = opts.maxEdges ?? 1500;
  const depEdges = selectEdges(deps, tree.root, maxEdges);
  const calls = selectEdges(callEdges(tree.files.values()), tree.root, maxEdges);

  const langs = new Map<string, number>();
  for (const o of outlines) langs.set(o.lang, (langs.get(o.lang) ?? 0) + 1);
  const languages = [...langs].sort((a, b) => b[1] - a[1]);
  let nodes = 0;
  let functions = 0;
  const count = (n: GNode) => {
    nodes++;
    if (n.kind === 'fn') functions++;
    n.children.forEach(count);
  };
  count(tree.root);
  const packages = tree.packages.length;

  const summary = `${plural(outlines.length, 'source file')}${inPackages(packages)}; ${plural(functions, 'function')} and methods drawn.`;
  tree.root.note = [tree.root.note?.replace(/([^.!?…:])$/, '$1.'), summary].filter(Boolean).join(' ');

  const tour = entryTour(tree.root, tree.packages);
  const base = opts.srcBase === null ? null : resolve(opts.srcBase ?? '.');
  const srcOf = (n: GNode): string | null => {
    if (base === null || !n.path || !['file', 'class', 'type', 'fn'].includes(n.kind)) return null;
    const rel = relative(base, join(root, n.path)).split(sep).join('/');
    return n.kind === 'file' || !n.line ? rel : `${rel}:${n.line}`;
  };
  const world = emitWorldBody(tree.root, depEdges, calls, tour, srcOf);
  const stats: GenStats = {
    files: outlines.length,
    packages,
    nodes,
    functions,
    depEdges: depEdges.length,
    callEdges: calls.length,
    languages,
    ms: Math.round(performance.now() - t0),
  };
  return { doc: document(name, rootPkg?.description ?? null, stats, tree.root, tour, world), world, stats };
}

async function extract(path: string, text: string): Promise<FileOutline> {
  const ext = extOf(path);
  if (TS_EXTS.includes(ext)) return extractTs(path, text);
  const ts = TREE_SITTER_EXTS[ext];
  if (ts) return extractTreeSitter(path, text, ts);
  return { path, lang: LANGUAGES[ext], doc: headerComment(text), symbols: [], imports: [] };
}

/** File-level description for languages without an extractor: the leading comment block. */
function headerComment(text: string): string | null {
  const lines: string[] = [];
  let block = false;
  for (const raw of text.split('\n', 40)) {
    const l = raw.trim();
    if (block) {
      lines.push(l.replace(/\*\/.*$/, '').replace(/^\*\s?/, ''));
      if (l.includes('*/')) break;
    } else if (l.startsWith('/*')) {
      lines.push(l.replace(/^\/\*+!?\s?/, '').replace(/\*\/.*$/, ''));
      if (l.includes('*/', 2)) break;
      block = true;
    } else if (l.startsWith('#!') || (!l && !lines.length)) {
      continue;
    } else if (/^(\/\/|--|;;|#(?!\s*(include|import|pragma|define|if|ifn?def|endif)\b))/.test(l)) {
      lines.push(l.replace(/^(\/\/+|--|;;+|#+)\s?/, ''));
    } else break;
  }
  return summarize(lines.join('\n'));
}

const ENTRY = ['main', 'cli', 'server', 'app', 'index', '__main__', 'lib', 'mod'];

/** One stop per package at its most likely entry point (main/cli/server/app/index at the package root). */
function entryTour(root: GNode, packages: GNode[]): TourStop[] {
  const stem = (n: GNode) => n.name.replace(/\.[^.]+$/, '');
  const pick = (pkg: GNode): GNode | null => {
    const near = [...pkg.children, ...pkg.children.filter((c) => c.kind === 'module' && /^(src|cmd|bin|app)(\/|$)/.test(c.name)).flatMap((c) => c.children)];
    const files = near.filter((c) => c.kind === 'file');
    for (const e of ENTRY) {
      const hit = files.find((f) => stem(f) === e);
      if (hit) return hit;
    }
    return null;
  };
  const stops: TourStop[] = [{ node: root, caption: `**${root.label}** — zoom in to see packages, then files, classes and functions.`, title: root.label }];
  for (const pkg of packages.length ? packages : [root]) {
    const f = pick(pkg);
    if (!f) continue;
    const what = f.note ? f.note.replace(/\s*\*\(\d+ more symbols not shown\.\)\*/, '') : 'Entry point.';
    stops.push({ node: f, caption: `**${pkg.label}** starts in \`${f.label}\`: ${what}`, title: pkg === root ? f.label : `${pkg.label}/${f.label}` });
    if (stops.length > 15) break;
  }
  return stops.length > 1 ? stops : [];
}

const plural = (n: number, w: string) => `${n.toLocaleString('en-US')} ${w}${n === 1 ? '' : 's'}`;
const inPackages = (n: number) => (n ? ` in ${plural(n, 'package')}` : '');

function document(name: string, description: string | null, s: GenStats, root: GNode, tour: TourStop[], world: string): string {
  const langs = s.languages.map(([l, n]) => `${languageName(l)} (${n})`).join(', ');
  const entries = tour.slice(1).map((t) => `[[${t.node.ref}|${t.title}]]`);
  const prose = [
    `---`,
    `title: ${name} — architecture`,
    `description: Zoomable architecture of ${name}, generated from its source by scope gen.`,
    `---`,
    ``,
    `# ${name}`,
    ``,
    ...(description ? [description, ``] : []),
    `${SUMMARY_PREFIX} ${plural(s.files, 'file')}${inPackages(s.packages)}, ` +
      `with ${plural(s.functions, 'function')} and methods. Languages: ${langs || 'none detected'}.`,
    ``,
    `**Zoom into any box to see what is inside it.** Packages open into directories and files, files into classes ` +
      `and functions, and each function shows its signature and what it does. Arrows are imports between files ` +
      `and calls between functions of the same file; they fold onto whatever is visible.`,
    ``,
    ...(entries.length ? [`${ENTRIES_PREFIX} ${entries.join(', ')}. Press **t** in the diagram for a tour.`, ``] : []),
    `::: ${name} {id: arch, height: 80}`,
    world,
    `:::`,
    ``,
    `Regenerate with \`scope gen\`; text outside the generated block is kept. Back to [[${root.ref}|the top]].`,
    ``,
  ];
  return prose.join('\n');
}

const LANGUAGE_NAMES: Record<string, string> = { typescript: 'TypeScript', javascript: 'JavaScript', php: 'PHP', sql: 'SQL', graphql: 'GraphQL', 'objective-c': 'Objective-C' };
const languageName = (l: string) => LANGUAGE_NAMES[l] ?? l[0].toUpperCase() + l.slice(1);
