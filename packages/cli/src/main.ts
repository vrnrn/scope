// The `scope` command line.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { parseArgs, type ParseArgsConfig } from 'node:util';
import pkg from '../package.json' with { type: 'json' };
import { checkExpanded, checkFile, formatReport } from './check.ts';
import { generate, replaceGenerated } from './gen/index.ts';
import { renderHtml } from './html.ts';
import { starterDocument } from './init.ts';
import { expandMounts, sourceOf } from './mount.ts';
import { serve, serveSite } from './serve.ts';
import { buildSite, scanSite } from './site.ts';
import { installSkill } from './skill.ts';

const HELP = `scope ${pkg.version} — zoomable architecture documents

Usage:
  scope init [file.scope] [--force]            Write a starter document that shows every feature
  scope build <file.scope> [-o out.html]       Standalone HTML page that opens offline in any browser
  scope build <dir> [-o site/] [--title T]     Static site: every .scope file under <dir> becomes a page,
                                               with navigation, search and cross-page links
  scope serve <file.scope|dir> [--port 5180]   Live-reloading preview of a document or a whole site
  scope check <files or dirs...>               Print diagnostics; exit 1 on errors (CI friendly)
  scope gen <repoDir> [-o arch.scope]          Generate an architecture document from a repository
        [--name X] [--depth N] [--include-tests] [--max-symbols 40] [--max-edges 1500] [--no-src]
  scope skill [--global] [--dir D] [--force]   Teach a coding agent Scope: installs the skill into
                                               .claude/skills (--global: in your home folder)

Options:
  -h, --help       Show help
  -v, --version    Show version

Sites (scope build <dir> / scope serve <dir>):
  Every .scope file becomes a page. index.scope or README.scope is the home page; without one a
  landing page of cards is generated. Front matter that shapes the site:
    title: T         page title in the sidebar, search and the browser tab
    order: 2         sort position within its folder (then by title)
    nav: false       build the page but leave it out of the sidebar and previous/next links
    search: false    leave the page out of site search
  Fragments: a file that another page mounts with "@ path" and that has no front matter title is
  part of that page, not a page of its own. It is still built, but stays out of the sidebar and
  search (its nodes are found through the page that mounts it). "nav: true" / "search: true" or a
  title make it a normal page.

Get started:
  scope init && scope serve architecture.scope
`;

class UsageError extends Error {}

const rel = (p: string) => {
  const r = relative(process.cwd(), p);
  return !r ? p : r.startsWith('..') ? resolve(p) : r;
};

function args<T extends NonNullable<ParseArgsConfig['options']>>(argv: string[], options: T) {
  try {
    return parseArgs({ args: argv, options: { ...options, help: { type: 'boolean', short: 'h' } }, allowPositionals: true, strict: true });
  } catch (e) {
    throw new UsageError((e as Error).message);
  }
}

function int(v: string | undefined, name: string, fallback?: number): number | undefined {
  if (v === undefined) return fallback;
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new UsageError(`--${name} expects a positive integer, got "${v}"`);
  return n;
}

function one(positionals: string[], what: string): string {
  if (positionals.length !== 1) throw new UsageError(`expected exactly one ${what}`);
  return positionals[0];
}

function write(out: string, text: string) {
  mkdirSync(dirname(resolve(out)), { recursive: true });
  writeFileSync(out, text);
}

async function build(argv: string[]): Promise<number> {
  const { values, positionals } = args(argv, { out: { type: 'string', short: 'o' }, title: { type: 'string' } });
  if (values.help) return help();
  const file = one(positionals, 'input .scope file or directory');
  if (!existsSync(file)) throw new UsageError(`${file}: not found`);
  if (isDir(file)) return buildDir(file, values.out ?? 'site', values.title);
  const expanded = expandMounts(file);
  const errors = checkExpanded(expanded).filter((r) => r.severity === 'error');
  for (const r of errors) console.error(formatReport(r));
  const out = values.out ?? file.replace(/\.scope$/, '') + '.html';
  const t0 = performance.now();
  const html = renderHtml(sourceOf(expanded), { fallbackTitle: basename(file, '.scope') });
  write(out, html);
  const mounts = expanded.files.length - 1;
  console.log(
    `wrote ${rel(out)} (${(html.length / 1024).toFixed(0)} KB${mounts ? `, ${mounts} mounted file${mounts === 1 ? '' : 's'}` : ''}) in ${Math.round(performance.now() - t0)} ms` +
      (errors.length ? ` — ${errors.length} error${errors.length === 1 ? '' : 's'}` : ''),
  );
  return 0;
}

const isDir = (p: string) => {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
};

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

function buildDir(dir: string, out: string, title: string | undefined): number {
  const t0 = performance.now();
  if (resolve(out) === resolve(dir)) throw new UsageError('the output folder must differ from the input folder');
  const r = buildSite(dir, out, { title });
  const pages = r.site.pages.filter((p) => !p.generated).length;
  if (!pages) throw new UsageError(`${dir}: no .scope files found`);
  let errors = 0;
  let warnings = 0;
  for (const rep of r.reports) {
    if (rep.severity === 'error') {
      errors++;
      console.error(formatReport(rep));
    } else warnings++;
  }
  const extras = [r.site.home.generated ? 'generated index' : '', r.site.assets.length ? plural(r.site.assets.length, 'asset') : ''].filter(Boolean);
  console.log(
    `built ${plural(pages, 'page')}${extras.length ? ` (+ ${extras.join(', ')})` : ''} into ${rel(r.outDir)}/ — ${(r.bytes / 1024).toFixed(0)} KB in ${Math.round(performance.now() - t0)} ms` +
      (errors || warnings ? ` — ${plural(errors, 'error')}, ${plural(warnings, 'warning')}${warnings && !errors ? ' (scope check for details)' : ''}` : ''),
  );
  return 0;
}

/** Files named on the command line, with directories expanded to the .scope files inside them. */
function scopeFiles(paths: string[]): string[] {
  return paths.flatMap((p) => (isDir(p) ? scanSite(p).scope.map((f) => resolve(p, f)).map((f) => rel(f)) : [p]));
}

function check(argv: string[]): number {
  const { values, positionals } = args(argv, {});
  if (values.help) return help();
  if (!positionals.length) throw new UsageError('expected one or more .scope files or directories');
  const list = scopeFiles(positionals);
  const seen = new Set<string>();
  let errors = 0;
  let warnings = 0;
  for (const f of list) {
    if (!existsSync(f)) {
      console.error(`${f}: error: file not found`);
      errors++;
      continue;
    }
    for (const r of checkFile(f)) {
      const text = formatReport(r);
      if (seen.has(text)) continue; // a mounted file is checked on its own and again where it is mounted
      seen.add(text);
      console.log(text);
      if (r.severity === 'error') errors++;
      else warnings++;
    }
  }
  const n = list.length;
  console.error(`${n} file${n === 1 ? '' : 's'} checked: ${errors} error${errors === 1 ? '' : 's'}, ${warnings} warning${warnings === 1 ? '' : 's'}`);
  return errors ? 1 : 0;
}

async function serveCmd(argv: string[]): Promise<number> {
  const { values, positionals } = args(argv, { port: { type: 'string', short: 'p' }, host: { type: 'string' }, title: { type: 'string' } });
  if (values.help) return help();
  const file = one(positionals, 'input .scope file or directory');
  if (!existsSync(file)) throw new UsageError(`${file}: not found`);
  if (isDir(file)) {
    const s = await serveSite(file, { port: int(values.port, 'port', 5180)!, host: values.host ?? '127.0.0.1', title: values.title });
    const site = s.site();
    const pages = site.pages.filter((p) => !p.generated).length;
    console.log(`serving ${plural(pages, 'page')} from ${rel(resolve(file))}/ at ${s.url} — edits reload live (Ctrl+C to stop)`);
    for (const r of site.pages.flatMap((p) => p.reports).filter((x) => x.severity === 'error')) console.log('  ' + formatReport(r));
    await new Promise<void>((done) => process.once('SIGINT', () => s.close().then(done)));
    return 0;
  }
  const s = await serve(file, { port: int(values.port, 'port', 5180)!, host: values.host ?? '127.0.0.1' });
  console.log(`serving ${rel(resolve(file))} at ${s.url} — edits reload live (Ctrl+C to stop)`);
  const reports = checkFile(file);
  for (const r of reports) console.log('  ' + formatReport(r));
  await new Promise<void>((done) => process.once('SIGINT', () => s.close().then(done)));
  return 0;
}

async function gen(argv: string[]): Promise<number> {
  const { values, positionals } = args(argv, {
    out: { type: 'string', short: 'o' },
    name: { type: 'string' },
    depth: { type: 'string' },
    'include-tests': { type: 'boolean' },
    'max-symbols': { type: 'string' },
    'max-edges': { type: 'string' },
    'no-src': { type: 'boolean' },
  });
  if (values.help) return help();
  const dir = one(positionals, 'repository directory');
  if (!existsSync(dir)) throw new UsageError(`${dir}: directory not found`);
  const r = await generate(dir, {
    name: values.name,
    depth: int(values.depth, 'depth'),
    includeTests: values['include-tests'],
    maxSymbols: int(values['max-symbols'], 'max-symbols'),
    maxEdges: int(values['max-edges'], 'max-edges'),
    // `src:` paths are relative to where the document is written, so it keeps working next to the repo.
    srcBase: values['no-src'] ? null : dirname(resolve(values.out && values.out !== '-' ? values.out : 'arch.scope')),
  });
  const out = values.out ?? 'arch.scope';
  const s = r.stats;
  const summary = `${s.files} files, ${s.packages} packages, ${s.nodes} nodes (${s.functions} functions), ${s.depEdges} dependency + ${s.callEdges} call edges in ${s.ms} ms`;
  if (out === '-') {
    process.stdout.write(r.doc);
    console.error(summary);
    return 0;
  }
  const existing = existsSync(out) ? readFileSync(out, 'utf8') : null;
  const merged = existing === null ? null : replaceGenerated(existing, r);
  write(out, merged ?? r.doc);
  console.log(`${merged ? 'updated' : 'wrote'} ${rel(resolve(out))}: ${summary}`);
  return 0;
}

function init(argv: string[]): number {
  const { values, positionals } = args(argv, { force: { type: 'boolean', short: 'f' } });
  if (values.help) return help();
  if (positionals.length > 1) throw new UsageError('expected at most one file name');
  let file = positionals[0] ?? 'architecture.scope';
  if (isDir(file)) file = resolve(file, 'architecture.scope');
  if (!file.endsWith('.scope')) file += '.scope';
  if (existsSync(file) && !values.force) throw new UsageError(`${rel(resolve(file))} already exists; pass --force to overwrite it`);
  write(file, starterDocument(undefined, basename(file)));
  const name = rel(resolve(file));
  const steps: [string, string][] = [
    [`scope serve ${name}`, 'open it in the browser; every save reloads'],
    [`scope build ${name}`, `write a standalone ${name.replace(/\.scope$/, '.html')}`],
    [`scope check ${name}`, 'report problems (exit 1 on errors, for CI)'],
    ['scope gen . -o map.scope', 'draw this repository as a zoomable map'],
  ];
  const w = Math.max(...steps.map(([c]) => c.length)) + 3;
  console.log(`wrote ${name} — a starter document that uses every feature once.\n\nNext:\n${steps.map(([c, d]) => `  ${c.padEnd(w)}${d}`).join('\n')}`);
  return 0;
}

function skill(argv: string[]): number {
  const { values, positionals } = args(argv, { global: { type: 'boolean', short: 'g' }, dir: { type: 'string' }, force: { type: 'boolean', short: 'f' } });
  if (values.help) return help();
  if (positionals.length) throw new UsageError(`unexpected "${positionals[0]}"; choose another skills folder with --dir`);
  if (values.global && values.dir) throw new UsageError('use either --global or --dir');
  const { dir, result } = installSkill(values.dir ?? join(values.global ? homedir() : '.', '.claude/skills'), values.force);
  const where = rel(resolve(dir));
  if (result === 'differs') {
    throw new UsageError(`${where} already has a different copy of the skill (older, or edited); pass --force to replace it`);
  }
  if (result === 'current') console.log(`${where} is up to date`);
  else console.log(`${result} ${where}\n\nAsk your agent to "document this repository with Scope". A session that is already open may need a restart to see the skill.`);
  return 0;
}

function help(): number {
  console.log(HELP);
  return 0;
}

async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  switch (cmd) {
    case 'build':
      return build(rest);
    case 'check':
      return check(rest);
    case 'serve':
      return serveCmd(rest);
    case 'gen':
      return gen(rest);
    case 'init':
      return init(rest);
    case 'skill':
      return skill(rest);
    case '-v':
    case '--version':
      console.log(pkg.version);
      return 0;
    case undefined:
    case '-h':
    case '--help':
    case 'help':
      return help();
    default:
      throw new UsageError(`unknown command "${cmd}"`);
  }
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (e: Error) => {
    if (e instanceof UsageError) console.error(`scope: ${e.message}\nRun "scope --help" for usage.`);
    else console.error(`scope: ${e.message}`);
    process.exitCode = 2;
  },
);
