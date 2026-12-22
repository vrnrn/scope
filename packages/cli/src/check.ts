// `scope check`: diagnostics of a document and everything it mounts, mapped back to the real file and line.
import { existsSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { lint, parse } from '@scope/core';
import { expandMounts, sourceOf, type Expanded } from './mount.ts';

export type Report = { file: string; line: number; severity: 'error' | 'warning'; message: string };

export function checkExpanded(e: Expanded): Report[] {
  const out: Report[] = e.problems.map((p) => ({ ...p, severity: 'error' as const }));
  const source = sourceOf(e);
  const doc = parse(source);
  const origin = (line: number) => e.lines[line - 1] ?? e.lines[e.lines.length - 1];
  for (const d of [...doc.diagnostics, ...lint(doc, source)]) {
    const at = origin(d.line);
    out.push({ file: at.file, line: at.line, severity: d.severity, message: d.message });
  }

  // Code that has moved since the document was written. One report per missing file, however many nodes point to it.
  const missing = new Map<string, { file: string; line: number; src: string; count: number }>();
  const found = new Set<string>();
  for (const w of doc.worlds) {
    for (const n of w.nodes) {
      const src = n.attrs.src?.trim().replace(/(:\d+){1,2}$/, '');
      if (!src || /^[a-z][\w+.-]+:/i.test(src)) continue;
      const at = origin(n.line);
      const target = resolve(dirname(at.file), src);
      const m = missing.get(target);
      if (m) m.count++;
      else if (!found.has(target)) {
        if (existsSync(target)) found.add(target);
        else missing.set(target, { file: at.file, line: at.line, src, count: 1 });
      }
    }
  }
  for (const m of missing.values()) {
    out.push({ file: m.file, line: m.line, severity: 'warning', message: `Source file "${m.src}" does not exist${m.count > 1 ? ` (${m.count} nodes point to it)` : ''}` });
  }
  out.push(...linkReports(source, e.lines));
  return out.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}

export function checkFile(file: string): Report[] {
  return checkExpanded(expandMounts(file));
}

export const formatReport = (r: Report) => `${relative(process.cwd(), r.file) || r.file}:${r.line}: ${r.severity}: ${r.message}`;

const LINK = /\]\(\s*([^)\s]+?\.scope)(?:#[^)\s]*)?(?:\s+"[^"]*")?\s*\)/g;

/** Warnings for links to .scope files that do not exist. */
function linkReports(source: string, lines: { file: string; line: number }[]): Report[] {
  const out: Report[] = [];
  source.split('\n').forEach((text, i) => {
    for (const m of text.matchAll(LINK)) {
      const href = m[1];
      if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(href)) continue;
      const at = lines[i];
      if (!at) continue;
      let path = href;
      try {
        path = decodeURI(href);
      } catch {
        // keep as written
      }
      if (path.startsWith('/') || existsSync(resolve(dirname(at.file), path))) continue; // site-root links are not checked
      out.push({ file: at.file, line: at.line, severity: 'warning', message: `Link to a missing page "${href}"` });
    }
  });
  return out;
}
