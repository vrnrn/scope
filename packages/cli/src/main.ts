// The `scope` command line.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, relative, resolve } from 'node:path';
import { parseArgs, type ParseArgsConfig } from 'node:util';
import pkg from '../package.json' with { type: 'json' };
import { checkExpanded, checkFile, formatReport } from './check.ts';
import { generate, replaceGenerated } from './gen/index.ts';
import { renderHtml } from './html.ts';
import { expandMounts, sourceOf } from './mount.ts';
import { serve } from './serve.ts';

const HELP = `scope ${pkg.version} — zoomable architecture documents

Usage:
  scope build <file.scope> [-o out.html]     Standalone HTML that opens offline in any browser
  scope check <files...>                      Print diagnostics; exit 1 on errors
  scope serve <file.scope> [--port 5180]      Live-reloading preview (watches mounted files too)
  scope gen <repoDir> [-o arch.scope]         Generate an architecture document from a repository
        [--name X] [--depth N] [--include-tests] [--max-symbols 40] [--max-edges 1500]

Options:
  -h, --help       Show help
  -v, --version    Show version
`;

class UsageError extends Error {}

const rel = (p: string) => relative(process.cwd(), p) || p;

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
  const { values, positionals } = args(argv, { out: { type: 'string', short: 'o' } });
  if (values.help) return help();
  const file = one(positionals, 'input .scope file');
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

function check(argv: string[]): number {
  const { values, positionals } = args(argv, {});
  if (values.help) return help();
  if (!positionals.length) throw new UsageError('expected one or more .scope files');
  let errors = 0;
  let warnings = 0;
  for (const f of positionals) {
    if (!existsSync(f)) {
      console.error(`${f}: error: file not found`);
      errors++;
      continue;
    }
    for (const r of checkFile(f)) {
      console.log(formatReport(r));
      if (r.severity === 'error') errors++;
      else warnings++;
    }
  }
  const n = positionals.length;
  console.error(`${n} file${n === 1 ? '' : 's'} checked: ${errors} error${errors === 1 ? '' : 's'}, ${warnings} warning${warnings === 1 ? '' : 's'}`);
  return errors ? 1 : 0;
}

async function serveCmd(argv: string[]): Promise<number> {
  const { values, positionals } = args(argv, { port: { type: 'string', short: 'p' }, host: { type: 'string' } });
  if (values.help) return help();
  const file = one(positionals, 'input .scope file');
  if (!existsSync(file)) throw new UsageError(`${file}: file not found`);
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
