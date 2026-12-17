// Every ```scope example in the agent skill (skills/scope) must parse without errors, so agents copy working syntax.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from '@scope/core';

const SKILL = join(import.meta.dirname, '../../../skills/scope');

function markdownFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? markdownFiles(join(dir, e.name)) : e.name.endsWith('.md') ? [join(dir, e.name)] : [],
  );
}

/** ```scope fences (any number of backticks ≥ 3; the closing fence is the same run) with their start line. */
export function scopeBlocks(md: string): { line: number; src: string }[] {
  const lines = md.split('\n');
  const out: { line: number; src: string }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const open = /^(`{3,})\s*(\S*)/.exec(lines[i]);
    if (!open) continue;
    const end = lines.findIndex((l, j) => j > i && l.trim() === open[1]);
    const stop = end < 0 ? lines.length : end;
    if (open[2] === 'scope') out.push({ line: i + 1, src: lines.slice(i + 1, stop).join('\n') });
    i = stop;
  }
  return out;
}

test('the skill has SKILL.md with name and description front matter', () => {
  const md = readFileSync(join(SKILL, 'SKILL.md'), 'utf8');
  const fm = /^---\n([\s\S]*?)\n---\n/.exec(md);
  assert.ok(fm, 'front matter');
  assert.match(fm[1], /^name: scope$/m);
  assert.match(fm[1], /^description: .{80,}/m);
  for (const ref of md.matchAll(/\]\((references\/[\w.-]+)\)/g)) assert.doesNotThrow(() => readFileSync(join(SKILL, ref[1])), ref[1]);
});

test('every ```scope example in the skill parses with zero errors', () => {
  let count = 0;
  for (const file of markdownFiles(SKILL)) {
    for (const block of scopeBlocks(readFileSync(file, 'utf8'))) {
      count++;
      const doc = parse(block.src);
      const errors = doc.diagnostics.filter((d) => d.severity === 'error');
      const where = `${file.slice(SKILL.length + 1)}:${block.line}`;
      assert.deepEqual(errors.map((d) => `line ${d.line}: ${d.message}`), [], where);
      assert.ok(doc.blocks.length > 0, `${where} is empty`);
    }
  }
  assert.ok(count >= 8, `found only ${count} examples`);
});
