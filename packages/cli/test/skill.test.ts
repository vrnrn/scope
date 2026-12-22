// Every ```scope example in the agent skill (skills/scope) must parse without errors, so agents copy working syntax.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { lint, parse } from '@scope/core';
import { skillFiles as bundledFiles } from '../../../scripts/skill-files.mjs';
import { installSkill, skillFiles } from '../src/skill.ts';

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
      const errors = [...doc.diagnostics.filter((d) => d.severity === 'error'), ...lint(doc, block.src)];
      const where = `${file.slice(SKILL.length + 1)}:${block.line}`;
      assert.deepEqual(errors.map((d) => `line ${d.line}: ${d.message}`), [], where);
      assert.ok(doc.blocks.length > 0, `${where} is empty`);
    }
  }
  assert.ok(count >= 8, `found only ${count} examples`);
});

test('the skill fits the limits agents put on it', () => {
  const md = readFileSync(join(SKILL, 'SKILL.md'), 'utf8');
  assert.ok(/^description: (.*)$/m.exec(md)![1].length <= 1024, 'description');
  assert.ok(md.split('\n').length < 500, 'length');
});

test('bundles carry every file of the skill', () => {
  assert.deepEqual(Object.keys(bundledFiles()).sort(), ['SKILL.md', 'references/cli.md', 'references/format.md', 'references/recipes.md']);
  assert.deepEqual(bundledFiles(), Object.fromEntries(Object.entries(skillFiles()).sort(([a], [b]) => (a < b ? -1 : 1))));
});

test('installSkill never replaces a different copy unless forced', () => {
  const dir = mkdtempSync(join(tmpdir(), 'scope-skill-'));
  try {
    const file = join(dir, 'scope/SKILL.md');
    assert.equal(installSkill(dir).result, 'installed');
    assert.equal(installSkill(dir).result, 'current');
    writeFileSync(file, 'mine');
    assert.equal(installSkill(dir).result, 'differs');
    assert.equal(readFileSync(file, 'utf8'), 'mine');
    rmSync(join(dir, 'scope/references'), { recursive: true });
    assert.equal(installSkill(dir).result, 'differs', 'a partial copy with edits is still kept');
    assert.equal(installSkill(dir, true).result, 'updated');
    assert.equal(readFileSync(file, 'utf8'), skillFiles()['SKILL.md']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('scope skill: project, home and other folders', () => {
  const dir = mkdtempSync(join(tmpdir(), 'scope-skill-'));
  const home = join(dir, 'home');
  const run = (...a: string[]) =>
    spawnSync(process.execPath, [join(import.meta.dirname, '../src/main.ts'), 'skill', ...a], { cwd: dir, encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home } });
  try {
    assert.notEqual(home, homedir());
    assert.match(run().stdout, /^installed \.claude\/skills\/scope\n/);
    assert.match(run().stdout, /up to date/);
    assert.equal(run('--global').status, 0);
    assert.equal(run('--dir', 'agents').status, 0);
    for (const at of ['.claude/skills', 'home/.claude/skills', 'agents']) assert.ok(readFileSync(join(dir, at, 'scope/references/format.md'), 'utf8').length > 1000, at);
    writeFileSync(join(dir, 'agents/scope/SKILL.md'), 'mine');
    const kept = run('--dir', 'agents');
    assert.equal(kept.status, 2);
    assert.match(kept.stderr, /--force/);
    assert.equal(run('--dir', 'agents', '--force').status, 0);
    assert.equal(run('elsewhere').status, 2);
    assert.equal(run('--global', '--dir', 'x').status, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
