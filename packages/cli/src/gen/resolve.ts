// Import resolution: module specifiers → repo files (or, for Go, package directories).
import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import type { FileOutline, Import } from './model.ts';
import type { Pkg } from './packages.ts';
import { typescript } from './lang-ts.ts';

const TS_TRY = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];
const JS_TO_TS: Record<string, string[]> = { '.js': ['.ts', '.tsx'], '.jsx': ['.tsx'], '.mjs': ['.mts'], '.cjs': ['.cts'] };

type TsConfig = { dir: string; baseUrl: string | null; paths: [RegExp, string[]][] };

const dirOf = (p: string) => {
  const d = posix.dirname(p);
  return d === '.' ? '' : d;
};

/** Join and normalise repo-relative paths; null when the result leaves the repo. */
function rel(...parts: string[]): string | null {
  const p = posix.normalize(parts.filter(Boolean).join('/'));
  if (p === '.' || p === './') return '';
  if (p.startsWith('..') || p.startsWith('/')) return null;
  return p.replace(/\/$/, '');
}

export class Resolver {
  private tsconfigs = new Map<string, TsConfig | null>();
  private configDirs: Set<string>;
  private npm = new Map<string, Pkg>();
  private goMods: Pkg[];
  private crates = new Map<string, Pkg>();
  private pyIndex: Map<string, string> | null = null;
  private sourceDirs = new Set<string>();
  private root: string;
  private sources: Set<string>;

  constructor(root: string, all: string[], sources: Set<string>, pkgs: Pkg[]) {
    this.root = root;
    this.sources = sources;
    this.configDirs = new Set(all.filter((f) => /(^|\/)[tj]sconfig\.json$/.test(f)).map(dirOf));
    for (const p of pkgs) {
      if (p.ecosystem === 'npm' && p.json?.name) this.npm.set(p.json.name, p);
      if (p.ecosystem === 'cargo' && p.importName) this.crates.set(p.importName, p);
    }
    this.goMods = pkgs.filter((p) => p.ecosystem === 'go').sort((a, b) => b.importName!.length - a.importName!.length);
    for (const s of sources) for (let d = dirOf(s); ; d = dirOf(d)) {
      if (this.sourceDirs.has(d)) break;
      this.sourceDirs.add(d);
      if (!d) break;
    }
  }

  /** Targets of one import: source file paths, or directory paths for Go packages. */
  resolve(file: FileOutline, imp: Import): string[] {
    switch (file.lang) {
      case 'typescript':
      case 'javascript': {
        const t = this.resolveTs(file.path, imp.spec);
        return t ? [t] : [];
      }
      case 'python':
        return this.resolvePy(file.path, imp);
      case 'go': {
        const t = this.resolveGo(imp.spec);
        return t !== null ? [t] : [];
      }
      case 'rust':
        return this.resolveRust(file.path, imp);
      default:
        return [];
    }
  }

  // ------------------------------------------------------------ TypeScript / JavaScript

  private file(p: string | null): string | null {
    if (p === null) return null;
    if (this.sources.has(p)) return p;
    const ext = posix.extname(p);
    for (const alt of JS_TO_TS[ext] ?? []) {
      const q = p.slice(0, -ext.length) + alt;
      if (this.sources.has(q)) return q;
    }
    for (const e of TS_TRY) if (this.sources.has(p + e)) return p + e;
    for (const e of TS_TRY) if (this.sources.has(`${p}/index${e}`)) return `${p}/index${e}`;
    return null;
  }

  private resolveTs(from: string, spec: string): string | null {
    if (spec.startsWith('.')) return this.file(rel(dirOf(from), spec));
    if (spec.startsWith('node:')) return null;
    const cfg = this.tsconfigFor(dirOf(from));
    if (cfg) {
      for (const [re, targets] of cfg.paths) {
        const m = re.exec(spec);
        if (!m) continue;
        for (const t of targets) {
          const hit = this.file(rel(cfg.baseUrl ?? cfg.dir, t.replace('*', m[1] ?? '')));
          if (hit) return hit;
        }
      }
      if (cfg.baseUrl !== null) {
        const hit = this.file(rel(cfg.baseUrl, spec));
        if (hit) return hit;
      }
    }
    // workspace packages: `@scope/core` or `@scope/core/sub`
    const parts = spec.split('/');
    const name = spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
    const pkg = this.npm.get(name);
    if (!pkg) return null;
    const sub = spec.slice(name.length + 1);
    return sub ? this.npmSubpath(pkg, sub) : this.npmEntry(pkg);
  }

  private npmEntry(pkg: Pkg): string | null {
    const j = pkg.json ?? {};
    const exp = j.exports;
    const dot = typeof exp === 'object' && exp && '.' in exp ? (exp as Record<string, unknown>)['.'] : exp;
    const cands = [j.source, ...leaves(dot), j.module, j.main, j.types].filter((c): c is string => typeof c === 'string');
    for (const c of cands) {
      const hit = this.file(rel(pkg.dir, c)) ?? this.file(rel(pkg.dir, c.replace(/^(\.\/)?(dist|lib|build|out|esm|cjs)\//, 'src/').replace(/\.d\.[cm]?ts$/, '')));
      if (hit) return hit;
    }
    for (const c of ['src/index', 'index', 'src/main', 'lib/index', 'src/lib']) {
      const hit = this.file(rel(pkg.dir, c));
      if (hit) return hit;
    }
    return null;
  }

  private npmSubpath(pkg: Pkg, sub: string): string | null {
    const exp = pkg.json?.exports;
    if (typeof exp === 'object' && exp) {
      const e = (exp as Record<string, unknown>)[`./${sub}`];
      for (const c of leaves(e)) {
        const hit = this.file(rel(pkg.dir, c));
        if (hit) return hit;
      }
    }
    return this.file(rel(pkg.dir, sub)) ?? this.file(rel(pkg.dir, 'src', sub));
  }

  private tsconfigFor(dir: string): TsConfig | null {
    if (this.tsconfigs.has(dir)) return this.tsconfigs.get(dir)!;
    const cfg = this.configDirs.has(dir) ? this.loadTsconfig(dir) : dir ? this.tsconfigFor(dirOf(dir)) : null;
    this.tsconfigs.set(dir, cfg);
    return cfg;
  }

  private loadTsconfig(dir: string): TsConfig | null {
    type Opts = { baseUrl?: string; paths?: Record<string, string[]> };
    const read = (file: string, depth: number): { opts: Opts; dir: string } | null => {
      let text: string;
      try {
        text = readFileSync(join(this.root, file), 'utf8');
      } catch {
        return null;
      }
      const json = typescript().parseConfigFileTextToJson(file, text).config as { extends?: unknown; compilerOptions?: Opts } | undefined;
      const here = dirOf(file);
      const own = json?.compilerOptions ?? {};
      // Relative paths in a config are relative to the config that declares them.
      const opts: Opts = {
        ...(own.baseUrl !== undefined ? { baseUrl: rel(here, own.baseUrl) ?? '' } : {}),
        ...(own.paths ? { paths: own.paths } : {}),
      };
      const pathsBase = own.paths ? (opts.baseUrl ?? here) : undefined;
      const ext = typeof json?.extends === 'string' && json.extends.startsWith('.') && depth < 5 ? json.extends : null;
      const parent = ext ? read(rel(here, ext.endsWith('.json') ? ext : ext + '.json') ?? '', depth + 1) : null;
      const merged: Opts = { ...parent?.opts, ...opts };
      return { opts: merged, dir: own.paths ? pathsBase! : (parent?.dir ?? here) };
    };
    const r = read(rel(dir, 'tsconfig.json') ?? '', 0) ?? read(rel(dir, 'jsconfig.json') ?? '', 0);
    if (!r) return null;
    const paths: [RegExp, string[]][] = Object.entries(r.opts.paths ?? {}).map(([k, v]) => [
      new RegExp('^' + k.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace('*', '(.*)') + '$'),
      v,
    ]);
    return { dir: r.dir, baseUrl: r.opts.baseUrl ?? null, paths };
  }

  // ------------------------------------------------------------ Python

  /** dotted module name → file, for every import root (dirs without __init__.py above a package). */
  private pythonIndex(): Map<string, string> {
    if (this.pyIndex) return this.pyIndex;
    const idx = new Map<string, string>();
    const set = (name: string, file: string) => {
      if (name && !idx.has(name)) idx.set(name, file);
    };
    for (const f of this.sources) {
      if (!/\.pyi?$/.test(f)) continue;
      const isInit = /(^|\/)__init__\.pyi?$/.test(f);
      const modPath = (isInit ? dirOf(f) : f.replace(/\.pyi?$/, '')).split('/');
      // The import root is the first ancestor that is not itself a package.
      let i = modPath.length - 1;
      while (i > 0 && this.sources.has([...modPath.slice(0, i), '__init__.py'].join('/'))) i--;
      set(modPath.slice(i).join('.'), f);
      // Also allow imports relative to the repo root and to a `src/` layout.
      set(modPath.join('.'), f);
      const src = modPath.lastIndexOf('src');
      if (src >= 0) set(modPath.slice(src + 1).join('.'), f);
    }
    return (this.pyIndex = idx);
  }

  private resolvePy(from: string, imp: Import): string[] {
    const idx = this.pythonIndex();
    const names = imp.names?.filter((n) => n !== '*') ?? [];
    const lookup = (mod: string): string[] => {
      const subs = names.map((n) => idx.get(`${mod}.${n}`)).filter((x): x is string => !!x);
      if (subs.length) return subs;
      const m = idx.get(mod);
      return m ? [m] : [];
    };
    const dots = /^\.*/.exec(imp.spec)![0].length;
    if (!dots) return lookup(imp.spec);
    // relative: resolve against the importing module's package
    let base = dirOf(from).split('/').filter(Boolean);
    base = base.slice(0, Math.max(0, base.length - (dots - 1)));
    const rest = imp.spec.slice(dots);
    const dir = [...base, ...(rest ? rest.split('.') : [])].join('/');
    const tryMod = (p: string) =>
      [`${p}.py`, `${p}/__init__.py`, `${p}.pyi`].find((c) => this.sources.has(c.replace(/^\//, ''))) ?? null;
    const subs = names.map((n) => tryMod(dir ? `${dir}/${n}` : n)).filter((x): x is string => !!x);
    if (subs.length) return subs;
    const m = dir ? tryMod(dir) : null;
    return m ? [m] : [];
  }

  // ------------------------------------------------------------ Go

  private resolveGo(spec: string): string | null {
    for (const m of this.goMods) {
      const mod = m.importName!;
      if (spec !== mod && !spec.startsWith(mod + '/')) continue;
      const dir = rel(m.dir, spec.slice(mod.length + 1));
      return dir !== null && this.sourceDirs.has(dir) ? dir : null;
    }
    return null;
  }

  // ------------------------------------------------------------ Rust

  private resolveRust(from: string, imp: Import): string[] {
    const segs = imp.spec.split('::');
    const crateOf = () => [...this.crates.values()].find((c) => from === c.dir || from.startsWith(c.dir ? c.dir + '/' : '')) ?? null;
    let srcDir: string | null;
    let modSegs: string[];
    if (segs[0] === 'crate') {
      const c = crateOf();
      srcDir = c ? (rel(c.dir, 'src') ?? null) : null;
      modSegs = segs.slice(1);
    } else if (segs[0] === 'self' || segs[0] === 'super') {
      // the module a file defines: foo.rs and foo/mod.rs → foo; lib.rs/main.rs → crate root
      const base = /(^|\/)(mod|lib|main)\.rs$/.test(from) ? dirOf(from) : from.replace(/\.rs$/, '');
      let dir = base;
      let i = 0;
      for (; segs[i] === 'super' || segs[i] === 'self'; i++) if (segs[i] === 'super') dir = dirOf(dir);
      srcDir = dir;
      modSegs = segs.slice(i);
    } else {
      const c = this.crates.get(segs[0]);
      srcDir = c ? rel(c.dir, 'src') : null;
      modSegs = segs.slice(1);
    }
    if (srcDir === null) return [];
    const tryMod = (parts: string[]): string | null => {
      for (let n = parts.length; n >= 0; n--) {
        const p = parts.slice(0, n).join('/');
        const cands = n === 0 ? ['lib.rs', 'main.rs', 'mod.rs'].map((f) => rel(srcDir!, f)) : [rel(srcDir!, `${p}.rs`), rel(srcDir!, p, 'mod.rs')];
        const hit = cands.find((c) => c !== null && this.sources.has(c));
        if (hit) return hit;
      }
      return null;
    };
    const subs = (imp.names ?? []).map((n) => tryMod([...modSegs, n])).filter((x): x is string => !!x);
    const own = tryMod(modSegs);
    const out = new Set(subs.length ? subs : own ? [own] : []);
    out.delete(from);
    return [...out];
  }
}

/** All string leaves of a package.json `exports` entry, preferring source-ish conditions. */
function leaves(e: unknown): string[] {
  if (typeof e === 'string') return [e];
  if (!e || typeof e !== 'object') return [];
  const o = e as Record<string, unknown>;
  const order = ['source', 'development', 'types', 'import', 'module', 'default', 'require', 'node'];
  const keys = [...order.filter((k) => k in o), ...Object.keys(o).filter((k) => !order.includes(k))];
  return keys.flatMap((k) => leaves(o[k]));
}
