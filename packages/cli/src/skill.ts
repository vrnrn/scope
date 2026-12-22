// Installs the agent skill (skills/scope). Used by `scope skill` and by the VS Code extension.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

declare const __SCOPE_SKILL__: Record<string, string> | undefined;

/** The skill's files by relative path. Bundles carry them inline; from source they are read from the repo. */
export function skillFiles(): Record<string, string> {
  if (typeof __SCOPE_SKILL__ === 'object') return __SCOPE_SKILL__;
  const root = join(import.meta.dirname, '../../../skills/scope');
  const names = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((n) => n.endsWith('.md'));
  return Object.fromEntries(names.map((n) => [n.replaceAll('\\', '/'), readFileSync(join(root, n), 'utf8')]));
}

const read = (file: string): string | null => {
  try {
    return readFileSync(file, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
};

/**
 * Write the skill to `<skillsDir>/scope`. A copy that is already there and differs (an older version,
 * or one somebody edited) is left alone and reported as `differs`, unless `force` is set.
 */
export function installSkill(skillsDir: string, force = false): { dir: string; result: 'installed' | 'updated' | 'current' | 'differs' } {
  const dir = join(skillsDir, 'scope');
  const files = Object.entries(skillFiles());
  const old = files.map(([name]) => read(join(dir, name)));
  if (files.every(([, text], i) => old[i] === text)) return { dir, result: 'current' };
  const differs = files.some(([, text], i) => old[i] !== null && old[i] !== text);
  if (differs && !force) return { dir, result: 'differs' };
  for (const [name, text] of files) {
    const file = join(dir, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  return { dir, result: differs ? 'updated' : 'installed' };
}
