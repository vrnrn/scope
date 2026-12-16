// Packages / services from manifests: package.json, go.mod, Cargo.toml, pyproject.toml, setup.cfg, setup.py.
import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';

export type Pkg = {
  /** Repo-relative directory ('' for the repo root). */
  dir: string;
  name: string;
  description: string | null;
  /** Deployable / runnable (has a binary, a start script, a main package…): drawn as a service. */
  app: boolean;
  ecosystem: 'npm' | 'go' | 'cargo' | 'python';
  /** package.json contents (npm only), for workspace import resolution. */
  json?: PackageJson;
  /** Go module path / Rust crate name (as used in `use`). */
  importName?: string;
};

export type PackageJson = {
  name?: string;
  description?: string;
  bin?: unknown;
  main?: string;
  module?: string;
  source?: string;
  types?: string;
  exports?: unknown;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
};

const APP_DEPS = ['next', 'express', 'fastify', 'koa', 'hono', '@nestjs/core', 'nuxt', '@sveltejs/kit', 'astro', 'electron', 'react-native', 'expo', '@remix-run/node', 'vite'];

/** Minimal TOML lookup: `key = "value"` inside `[section]`. */
function tomlValue(text: string, section: string, key: string): string | null {
  let cur = '';
  for (const raw of text.split('\n')) {
    const l = raw.trim();
    const h = /^\[\[?([^\]]+)\]\]?/.exec(l);
    if (h) {
      cur = h[1].trim();
      continue;
    }
    if (cur !== section) continue;
    const m = new RegExp(`^${key}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(l);
    if (m) return m[1] ?? m[2];
  }
  return null;
}

const hasSection = (text: string, section: string) => new RegExp(`^\\[\\[?${section.replace(/\./g, '\\.')}\\]\\]?`, 'm').test(text);

export function detectPackages(root: string, all: string[]): Pkg[] {
  const files = new Set(all);
  const read = (p: string) => {
    try {
      return readFileSync(join(root, p), 'utf8');
    } catch {
      return null;
    }
  };
  const under = (dir: string, rel: string) => (dir ? `${dir}/${rel}` : rel);
  const byDir = new Map<string, Pkg>();
  const add = (p: Pkg) => {
    if (!byDir.has(p.dir)) byDir.set(p.dir, p);
  };

  for (const f of all) {
    const base = posix.basename(f);
    const dir = posix.dirname(f) === '.' ? '' : posix.dirname(f);
    if (base === 'package.json') {
      const text = read(f);
      if (!text) continue;
      let json: PackageJson;
      try {
        json = JSON.parse(text) as PackageJson;
      } catch {
        continue;
      }
      const deps = { ...json.dependencies };
      add({
        dir,
        name: json.name ?? (posix.basename(dir) || posix.basename(root)),
        description: json.description ?? null,
        app: !!json.bin || !!json.scripts?.start || APP_DEPS.some((d) => d in deps),
        ecosystem: 'npm',
        json,
      });
    } else if (base === 'go.mod') {
      const text = read(f) ?? '';
      const mod = /^module\s+(\S+)/m.exec(text)?.[1];
      if (!mod) continue;
      add({
        dir,
        name: mod.split('/').pop()!,
        description: `Go module ${mod}`,
        app: files.has(under(dir, 'main.go')) || all.some((x) => x.startsWith(under(dir, 'cmd/'))),
        ecosystem: 'go',
        importName: mod,
      });
    } else if (base === 'Cargo.toml') {
      const text = read(f) ?? '';
      const name = tomlValue(text, 'package', 'name');
      if (!name) continue; // a pure [workspace] manifest: members have their own Cargo.toml
      add({
        dir,
        name,
        description: tomlValue(text, 'package', 'description'),
        app: files.has(under(dir, 'src/main.rs')) || hasSection(text, 'bin'),
        ecosystem: 'cargo',
        importName: name.replace(/-/g, '_'),
      });
    } else if (base === 'pyproject.toml' || base === 'setup.cfg' || base === 'setup.py') {
      const text = read(f) ?? '';
      const name =
        base === 'pyproject.toml'
          ? (tomlValue(text, 'project', 'name') ?? tomlValue(text, 'tool.poetry', 'name'))
          : base === 'setup.cfg'
            ? /^name\s*=\s*(\S+)/m.exec(text)?.[1]
            : /\bname\s*=\s*["']([^"']+)["']/.exec(text)?.[1];
      if (!name && base !== 'pyproject.toml') continue;
      const description =
        base === 'pyproject.toml'
          ? (tomlValue(text, 'project', 'description') ?? tomlValue(text, 'tool.poetry', 'description'))
          : (/^description\s*=\s*(.+)$/m.exec(text)?.[1]?.replace(/^["']|["'],?$/g, '') ?? null);
      add({
        dir,
        name: name ?? (posix.basename(dir) || posix.basename(root)),
        description,
        app: hasSection(text, 'project.scripts') || /entry_points|console_scripts/.test(text) || all.some((x) => x.startsWith(dir ? dir + '/' : '') && x.endsWith('/__main__.py')),
        ecosystem: 'python',
      });
    }
  }

  // Python packages without a manifest: top-level directories with an __init__.py.
  const pkgs = [...byDir.values()];
  const inside = (d: string) => pkgs.some((p) => p.dir === '' || d === p.dir || d.startsWith(p.dir + '/'));
  for (const f of all) {
    if (!f.endsWith('/__init__.py')) continue;
    const dir = posix.dirname(f);
    const parent = posix.dirname(dir) === '.' ? '' : posix.dirname(dir);
    if (files.has(under(parent, '__init__.py')) || inside(dir) || byDir.has(dir)) continue;
    add({ dir, name: posix.basename(dir), description: null, app: files.has(under(dir, '__main__.py')), ecosystem: 'python' });
  }

  return [...byDir.values()].sort((a, b) => a.dir.localeCompare(b.dir));
}
