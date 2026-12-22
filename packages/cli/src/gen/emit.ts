// Write the diagram tree as .scope text (docs/SPEC.md).
import type { GEdge, GNode } from './tree.ts';
import { label, noteLines } from './text.ts';

const BEGIN = '// scope:gen:begin';
const END = '// scope:gen:end';

export type TourStop = { node: GNode; caption: string; /** Link text in the prose. */ title: string };

/** Where a node's source is, as a `src:` attribute value (`path` or `path:line`); null for none. */
export type SrcOf = (n: GNode) => string | null;

/** `{src: "a/b.ts:12"}`, quoted so colons and commas survive; paths the attribute syntax cannot hold are skipped. */
export function srcAttr(src: string | null): string {
  return src && !/["{}\n]/.test(src) ? ` {src: "${src}"}` : '';
}

/** The generated part of the world: nodes, edges and tour, between the markers. */
export function emitWorldBody(root: GNode, deps: GEdge[], calls: GEdge[], tour: TourStop[], srcOf: SrcOf = () => null): string {
  const out: string[] = [`${BEGIN} — written by \`scope gen\`; edits between these markers are replaced on the next run`];
  const visit = (n: GNode, indent: string) => {
    let line = `${indent}${n.kind} ${n.id}`;
    if (n.signature) line += n.signature;
    if (n.label !== n.id) line += ` "${label(n.label)}"`;
    if (n.usedBy) line += ' #hub';
    line += srcAttr(srcOf(n));
    out.push(line);
    if (n.note) for (const l of noteLines(n.note)) out.push(`${indent}  > ${l}`);
    for (const c of n.children) visit(c, indent + '  ');
  };
  visit(root, '');
  if (hasHub(root)) out.push('', 'style #hub { color: amber }');
  const edges = (title: string, list: GEdge[]) => {
    if (!list.length) return;
    out.push('', `// ${title}`);
    for (const e of list) out.push(`${e.from.ref} ${e.arrow} ${e.to.ref}`);
  };
  edges('Dependencies between files (imports)', deps);
  edges('Calls within a file', calls);
  if (tour.length) {
    out.push('', 'tour entry "Start here"');
    for (const s of tour) out.push(`  ${s.node.ref}  ${s.caption.replace(/\s+/g, ' ')}`);
  }
  out.push(END);
  return out.join('\n');
}

/** Prose lines that `scope gen` owns, recognised by how they start. */
export const SUMMARY_PREFIX = 'This map was generated from the source:';
export const ENTRIES_PREFIX = 'Entry points:';
export const HUBS_PREFIX = 'Most used files, by how many others import them:';

const hasHub = (n: GNode): boolean => !!n.usedBy || n.children.some(hasHub);

/**
 * Refresh an existing document: the world block between the markers and the generated summary lines
 * are replaced; everything hand-written around them is kept. Null when the markers are missing.
 */
export function replaceGenerated(existing: string, fresh: { doc: string; world: string }): string | null {
  const lines = existing.split('\n');
  const b = lines.findIndex((l) => l.trim().startsWith(BEGIN));
  const e = lines.findIndex((l, i) => i > b && l.trim() === END);
  if (b < 0 || e < 0) return null;
  const freshLine = (prefix: string) => fresh.doc.split('\n').find((l) => l.startsWith(prefix));
  const prose = (l: string) => {
    for (const prefix of [SUMMARY_PREFIX, ENTRIES_PREFIX, HUBS_PREFIX]) if (l.startsWith(prefix)) return freshLine(prefix) ?? l;
    return l;
  };
  // documents from before this line existed get it below the entry points
  const hubLine = freshLine(HUBS_PREFIX);
  const at = Math.max(...[SUMMARY_PREFIX, ENTRIES_PREFIX].map((p) => lines.findIndex((l) => l.startsWith(p))));
  if (hubLine && at >= 0 && at < b && !lines.some((l) => l.startsWith(HUBS_PREFIX))) return replaceGenerated([...lines.slice(0, at + 1), '', hubLine, ...lines.slice(at + 1)].join('\n'), fresh);
  return [...lines.slice(0, b).map(prose), fresh.world, ...lines.slice(e + 1).map(prose)].join('\n');
}
