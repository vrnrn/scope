// `@ path` mounts (SPEC §2.8): textual inclusion of another file's first world under a node.
// Host-agnostic: the caller supplies file access, so this runs in Node, VS Code and browsers alike.
import { parse } from './parse.ts';
import { indentOf } from './world.ts';

/** File access for mount resolution. Paths are opaque strings chosen by the host. */
export type MountHost = {
  /** File contents, or null if it does not exist. */
  read(file: string): string | null;
  /** Resolve `ref` (as written after `@`) relative to the file that contains it. */
  resolve(fromFile: string, ref: string): string;
  /** Short display name for messages. */
  name?(file: string): string;
};

/** One line of the expanded source and where it really comes from. */
export type MountedLine = { text: string; file: string; line: number };
export type MountProblem = { file: string; line: number; message: string };
export type Expanded = {
  lines: MountedLine[];
  /** Every file that contributed (the root first): what to watch. */
  files: string[];
  problems: MountProblem[];
};

export const sourceOf = (e: Expanded) => e.lines.map((l) => l.text).join('\n');

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Remove the `@ path` token from a node line so the result is plain, already-mounted source. */
function stripMount(text: string, mount: string): string {
  const re = new RegExp(`\\s*@\\s*${escapeRe(mount)}(?=\\s|$)`, 'g');
  let last: RegExpExecArray | null = null;
  for (let m = re.exec(text); m; m = re.exec(text)) last = m;
  return last ? text.slice(0, last.index) + text.slice(last.index + last[0].length) : text;
}

/** Read `file` and inline all of its mounts, recursively. Never throws for mount problems. */
export function expandMounts(file: string, host: MountHost, text?: string): Expanded {
  const files = [file];
  const problems: MountProblem[] = [];
  const lines = expand(file, text ?? host.read(file) ?? '', host, [file], files, problems);
  return { lines, files, problems };
}

function expand(file: string, raw: string, host: MountHost, stack: string[], files: string[], problems: MountProblem[]): MountedLine[] {
  const text = raw.replace(/\r\n?/g, '\n');
  const lines: MountedLine[] = text.split('\n').map((t, i) => ({ text: t, file, line: i + 1 }));
  const doc = parse(text);
  const before = new Map<number, MountedLine[]>(); // insert before line index
  const push = (at: number, add: MountedLine[]) => before.set(at, [...(before.get(at) ?? []), ...add]);
  const name = (f: string) => host.name?.(f) ?? f;

  for (const w of doc.worlds) {
    const closeIdx = lines[w.end - 1]?.text.trim() === ':::' ? w.end - 1 : lines.length;
    const hoisted: MountedLine[] = [];
    for (const n of w.nodes) {
      if (!n.mount) continue;
      const at = n.line - 1;
      lines[at] = { ...lines[at], text: stripMount(lines[at].text, n.mount) };
      const target = host.resolve(file, n.mount);
      if (stack.includes(target)) {
        const chain = [...stack.slice(stack.indexOf(target)), target].map(name).join(' → ');
        problems.push({ file, line: n.line, message: `Mount cycle: ${chain}` });
        continue;
      }
      const subText = host.read(target);
      if (subText === null) {
        problems.push({ file, line: n.line, message: `Cannot mount "${n.mount}": ${name(target)} does not exist` });
        continue;
      }
      if (!files.includes(target)) files.push(target);
      const sub = expand(target, subText, host, [...stack, target], files, problems);
      const sw = parse(sub.map((l) => l.text).join('\n')).worlds[0];
      if (!sw) {
        problems.push({ file, line: n.line, message: `Cannot mount "${n.mount}": it has no ::: world` });
        continue;
      }
      const subClosed = sub[sw.end - 1]?.text.trim() === ':::';
      const { children, directives } = splitBody(sub.slice(sw.start, subClosed ? sw.end - 1 : sw.end), n.path);
      hoisted.push(...directives);

      // Insert after the node's own block (its notes and any hand-written children).
      const hostIndent = indentOf(lines[at].text);
      let end = at + 1;
      while (end < closeIdx && (!lines[end].text.trim() || indentOf(lines[end].text) > hostIndent)) end++;
      while (end > at + 1 && !lines[end - 1].text.trim()) end--;
      const firstChild = lines.slice(at + 1, end).find((l) => l.text.trim() && !l.text.trim().startsWith('>'));
      const childIndent = firstChild ? indentOf(firstChild.text) : hostIndent + 2;
      push(end, reindent(children, childIndent));
    }
    if (hoisted.length) push(closeIdx, hoisted);
  }

  const out: MountedLine[] = [];
  for (let i = 0; i <= lines.length; i++) {
    const add = before.get(i);
    if (add) out.push(...add);
    if (i < lines.length) out.push(lines[i]);
  }
  return out;
}

/**
 * A mounted world's indent-0 directives cannot move under a node: `style` and `kind` lines are hoisted
 * to the host world as-is, and tours are hoisted with their step references prefixed by the mount path.
 */
function splitBody(body: MountedLine[], mountPath: string) {
  const children: MountedLine[] = [];
  const directives: MountedLine[] = [];
  let inTour = false;
  for (const l of body) {
    const t = l.text.trim();
    const indent = indentOf(l.text);
    if (t && indent === 0 && /^(style|kind)\s/.test(t)) {
      directives.push(l);
      inTour = false;
    } else if (t && indent === 0 && /^tour\s/.test(t)) {
      directives.push(l);
      inTour = true;
    } else if (inTour && (!t || indent > 0)) {
      if (t && !t.startsWith('//')) directives.push({ ...l, text: `  ${mountPath}.${t}` });
    } else {
      inTour = false;
      children.push(l);
    }
  }
  return { children, directives };
}

function reindent(lines: MountedLine[], to: number): MountedLine[] {
  const base = Math.min(...lines.filter((l) => l.text.trim()).map((l) => indentOf(l.text)));
  return lines.map((l) => ({
    ...l,
    text: l.text.trim() ? ' '.repeat(to + indentOf(l.text) - base) + l.text.trimStart() : '',
  }));
}
