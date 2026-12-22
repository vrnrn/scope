// The agent skill (skills/scope) as { "SKILL.md": "…", "references/cli.md": "…" }, for bundles to carry inline.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '../skills/scope');

export function skillFiles() {
  const names = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.md'))
    .map((e) => join(e.parentPath, e.name).slice(root.length + 1).replaceAll('\\', '/'));
  return Object.fromEntries(names.sort().map((n) => [n, readFileSync(join(root, n), 'utf8')]));
}
