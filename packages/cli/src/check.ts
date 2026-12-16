// `scope check`: diagnostics of a document and everything it mounts, mapped back to the real file and line.
import { relative } from 'node:path';
import { parse } from '@scope/core';
import { expandMounts, sourceOf, type Expanded } from './mount.ts';

export type Report = { file: string; line: number; severity: 'error' | 'warning'; message: string };

export function checkExpanded(e: Expanded): Report[] {
  const out: Report[] = e.problems.map((p) => ({ ...p, severity: 'error' as const }));
  for (const d of parse(sourceOf(e)).diagnostics) {
    const at = e.lines[d.line - 1] ?? e.lines[e.lines.length - 1];
    out.push({ file: at.file, line: at.line, severity: d.severity, message: d.message });
  }
  return out.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}

export function checkFile(file: string): Report[] {
  return checkExpanded(expandMounts(file));
}

export const formatReport = (r: Report) => `${relative(process.cwd(), r.file) || r.file}:${r.line}: ${r.severity}: ${r.message}`;
