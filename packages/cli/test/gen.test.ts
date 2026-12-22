import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { parse, type World } from '@scope/core';
import { generate, replaceGenerated } from '../src/gen/index.ts';

function repo(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'scope-gen-'));
  for (const [p, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), text);
  }
  return dir;
}

function world(doc: string): World {
  const d = parse(doc);
  const errors = d.diagnostics.filter((x) => x.severity === 'error');
  assert.deepEqual(errors, [], 'generated document has errors');
  assert.equal(d.worlds.length, 1);
  return d.worlds[0];
}

const node = (w: World, path: string) => {
  const n = w.nodes.find((x) => x.path === path);
  assert.ok(n, `missing node ${path}; have:\n${w.nodes.map((x) => x.path).join('\n')}`);
  return n;
};
const hasEdge = (w: World, from: string, to: string) => w.edges.some((e) => w.nodes[e.from].path === from && w.nodes[e.to].path === to);

const TS_REPO = {
  'package.json': JSON.stringify({ name: 'shop', private: true, workspaces: ['packages/*'] }),
  'tsconfig.json': '{ "compilerOptions": { "baseUrl": ".", "paths": { "@lib/*": ["packages/api/src/lib/*"] } } }',
  'packages/api/package.json': JSON.stringify({ name: '@shop/api', description: 'HTTP API "v2".', bin: { api: 'dist/main.js' } }),
  'packages/api/src/main.ts': `// API entry point.
import { verifyToken } from './auth/jwt.js';
import { money } from '@shop/util';
import { slug } from '@lib/strings';

/** Starts the server. Listens on PORT. */
export function main(port: number): void {
  route('/x');
  verifyToken('t');
  money(1);
  slug('a');
}

function route(path: string) {
  return path;
}
`,
  'packages/api/src/auth/jwt.ts': `/**
 * Verifies a token against the cached JWKS. Never touches the network.
 * @param token the raw JWT
 */
export const verifyToken = async (token: string, opts?: { maxAge: number }): Promise<{ sub: string; "quoted": 1 }> => {
  refresh();
  return { sub: token, quoted: 1 };
};
function refresh() {}

/** A session store. */
export class Sessions {
  #secret = 1;
  /** Looks a session up. */
  get(id: string): string | null { return this.load(id); }
  private load(id: string) { return id; }
}
`,
  'packages/api/src/lib/strings.ts': `export function slug(s: string): string { return s; }\n`,
  'packages/api/src/auth/jwt.test.ts': `import { verifyToken } from './jwt';\n`,
  'packages/util/package.json': JSON.stringify({ name: '@shop/util', exports: { '.': { types: './src/index.ts', import: './src/index.ts' } } }),
  'packages/util/src/index.ts': `export { money } from './money.ts';\n`,
  'packages/util/src/money.ts': `/** Formats cents. */\nexport function money(cents: number): string { return String(cents); }\n`,
  'packages/util/dist/index.js': `export const money = 1;\n`,
  'packages/util/src/vendor.min.js': `var a=1;\n`,
};

test('TypeScript monorepo: packages, files, functions, docs, edges', async () => {
  const dir = repo(TS_REPO);
  try {
    const r = await generate(dir);
    const w = world(r.doc);
    const api = node(w, 'shop.api');
    assert.equal(api.kind, 'service');
    assert.equal(api.label, '@shop/api');
    assert.match(api.noteText, /HTTP API/);
    assert.equal(node(w, 'shop.util').kind, 'module');
    // src/ is absorbed into the package; auth is a directory module; jwt.ts a file
    const main = node(w, 'shop.api.main_ts.main');
    assert.equal(main.kind, 'fn');
    assert.equal(main.signature, '(port: number): void');
    assert.equal(main.noteText, 'Starts the server. Listens on PORT.');
    const v = node(w, 'shop.api.auth.jwt_ts.verifyToken');
    assert.equal(v.signature, '(token: string, opts?: {…}): Promise<{…}>');
    assert.match(v.noteText, /^Verifies a token against the cached JWKS\. Never touches the network\.$/);
    node(w, 'shop.api.auth.jwt_ts.Sessions.get');
    node(w, 'shop.api.auth.jwt_ts.Sessions.load');
    assert.match(node(w, 'shop.api.main_ts').noteText, /API entry point/);
    // tests, generated and minified files are skipped
    assert.ok(!w.nodes.some((n) => n.label.includes('.test.') || n.label.includes('.min.')));
    // import edges: relative (.js → .ts), workspace package, tsconfig paths
    assert.ok(hasEdge(w, 'shop.api.main_ts', 'shop.api.auth.jwt_ts'));
    assert.ok(hasEdge(w, 'shop.api.main_ts', 'shop.util.index_ts'));
    assert.ok(hasEdge(w, 'shop.api.main_ts', 'shop.api.lib.strings_ts'));
    assert.ok(hasEdge(w, 'shop.util.index_ts', 'shop.util.money_ts'));
    // call edges within a file, including this.method()
    assert.ok(hasEdge(w, 'shop.api.main_ts.main', 'shop.api.main_ts.route'));
    assert.ok(hasEdge(w, 'shop.api.auth.jwt_ts.verifyToken', 'shop.api.auth.jwt_ts.refresh'));
    assert.ok(hasEdge(w, 'shop.api.auth.jwt_ts.Sessions.get', 'shop.api.auth.jwt_ts.Sessions.load'));
    // tour through entry points
    assert.equal(w.tours[0].steps.length, 3);
    assert.equal(w.nodes[w.tours[0].steps[1].node].path, 'shop.api.main_ts');
    assert.equal(r.stats.files, 5);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('--include-tests, --depth and --max-symbols', async () => {
  const dir = repo(TS_REPO);
  try {
    const withTests = world((await generate(dir, { includeTests: true })).doc);
    node(withTests, 'shop.api.auth.jwt_test_ts');
    const shallow = world((await generate(dir, { depth: 2 })).doc);
    assert.ok(shallow.nodes.every((n) => n.depth <= 2));
    assert.ok(shallow.edges.some((e) => shallow.nodes[e.from].path === 'shop.api' && shallow.nodes[e.to].path === 'shop.util'), 'edges fold to the pruned level');
    const capped = world((await generate(dir, { maxSymbols: 1 })).doc);
    const jwt = node(capped, 'shop.api.auth.jwt_ts');
    assert.equal(jwt.children.length, 1);
    assert.equal(capped.nodes[jwt.children[0]].id, 'verifyToken', 'exported symbols are kept first');
    assert.match(jwt.noteText, /4 more symbols not shown/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Python: packages, classes, decorators, async, multi-line signatures, docstrings, imports', async () => {
  const dir = repo({
    'pyproject.toml': '[project]\nname = "ledger"\ndescription = "Double-entry ledger."\n[project.scripts]\nledger = "ledger.cli:main"\n',
    'ledger/__init__.py': '"""The ledger package."""\n',
    'ledger/cli.py': `"""Command line for the ledger."""
from .core.book import Book
from ledger.core import accounts
import ledger.util as u

@click.command()
async def main(
    path: str,
    *,
    verbose: bool = False,
) -> int:
    """Run the CLI. Reads the book at *path*.

    Args:
        path: where
    """
    helper()
    return 0

def helper(): pass
def _private(): pass
`,
    'ledger/core/__init__.py': '',
    'ledger/core/book.py': `class Book(Base):
    """A book of accounts."""

    def __init__(self, name):
        self.name = name

    @property
    def total(self) -> "Decimal":
        return self._sum()

    def _sum(self):
        '''Adds everything up.'''
        return 0
`,
    'ledger/core/accounts.py': 'def open_account(name: str) -> "Account": ...\n',
    'ledger/util.py': '',
    'tests/test_book.py': 'def test_x(): pass\n',
  });
  try {
    const w = world((await generate(dir)).doc);
    assert.match(node(w, 'ledger').noteText, /^Double-entry ledger\./);
    const main = node(w, 'ledger.cli_py.main');
    assert.equal(main.signature, '(path: str, *, verbose?: bool): int');
    assert.equal(main.noteText, 'Run the CLI. Reads the book at path.');
    assert.equal(node(w, 'ledger.core.book_py.Book').kind, 'class');
    assert.equal(node(w, 'ledger.core.book_py.Book.__init__').signature, '(name)');
    assert.equal(node(w, 'ledger.core.book_py.Book.total').signature, "(): 'Decimal'");
    assert.equal(node(w, 'ledger.core.book_py.Book._sum').noteText, 'Adds everything up.');
    assert.ok(hasEdge(w, 'ledger.cli_py', 'ledger.core.book_py'));
    assert.ok(hasEdge(w, 'ledger.cli_py', 'ledger.core.accounts_py'));
    assert.ok(hasEdge(w, 'ledger.cli_py', 'ledger.util_py'));
    assert.ok(hasEdge(w, 'ledger.cli_py.main', 'ledger.cli_py.helper'));
    assert.ok(hasEdge(w, 'ledger.core.book_py.Book.total', 'ledger.core.book_py.Book._sum'));
    assert.ok(!w.nodes.some((n) => n.label === 'test_book.py'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Go and Rust: functions, methods on types, doc comments, module imports', async () => {
  const dir = repo({
    'go.mod': 'module example.com/kv\n\ngo 1.22\n',
    'main.go': `package main

import (
\t"fmt"
\t"example.com/kv/store"
)

// main wires the store to the network.
func main() { fmt.Println(store.Open("x")) }
`,
    'store/store.go': `// Package store is an append-only log.
package store

// Store keeps values.
type Store struct{ path string }

// Open opens a store at path.
func Open(path string) *Store { return &Store{path} }

// Get reads a key.
func (s *Store) Get(key string) ([]byte, error) { return s.read(key) }

func (s *Store) read(key string) ([]byte, error) { return nil, nil }
`,
    'store/store_test.go': 'package store\n',
    'engine/Cargo.toml': '[package]\nname = "kv-engine"\ndescription = "Storage engine."\n',
    'engine/src/lib.rs': `//! The engine crate. It keeps
//! pages in order.
pub mod page;
use crate::page::Page;

/// Compacts pages. Runs in
/// the background.
pub fn compact(pages: &[Page]) -> usize { merge(); 0 }
fn merge() {}

#[cfg(test)]
mod tests { #[test] fn t() {} }
`,
    'engine/src/page.rs': `/// A fixed-size page.
pub struct Page { id: u32 }
impl Page {
    /// Creates a page.
    pub fn new(id: u32) -> Self { Self::check(id); Page { id } }
    fn check(id: u32) {}
}
`,
  });
  try {
    const w = world((await generate(dir, { name: 'KV' })).doc);
    assert.equal(node(w, 'KV').label, 'KV');
    node(w, 'KV.main_go.main');
    const open = node(w, 'KV.store.store_go.Open');
    assert.equal(open.signature, '(path string): *Store');
    assert.equal(open.noteText, 'Open opens a store at path.');
    assert.equal(node(w, 'KV.store.store_go.Store.Get').signature, '(key string): ([]byte, error)');
    assert.match(node(w, 'KV.store.store_go').noteText, /append-only log/);
    assert.ok(hasEdge(w, 'KV.main_go', 'KV.store'), 'Go imports point at the package directory');
    assert.ok(hasEdge(w, 'KV.store.store_go.Store.Get', 'KV.store.store_go.Store.read'));
    assert.ok(!w.nodes.some((n) => n.label === 'store_test.go'));

    const compact = node(w, 'KV.kv_engine.lib_rs.compact');
    assert.equal(compact.signature, '(pages: &[Page]): usize');
    assert.equal(compact.noteText, 'Compacts pages. Runs in the background.');
    assert.match(node(w, 'KV.kv_engine.lib_rs').noteText, /The engine crate\. It keeps pages in order\./, 'comments of several lines are read whole');
    assert.ok(!w.nodes.some((n) => n.id === 'tests'));
    assert.equal(node(w, 'KV.kv_engine.page_rs.Page.new').noteText, 'Creates a page.');
    assert.ok(hasEdge(w, 'KV.kv_engine.lib_rs', 'KV.kv_engine.page_rs'));
    assert.ok(hasEdge(w, 'KV.kv_engine.lib_rs.compact', 'KV.kv_engine.lib_rs.merge'));
    assert.ok(hasEdge(w, 'KV.kv_engine.page_rs.Page.new', 'KV.kv_engine.page_rs.Page.check'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the files most others import are marked, listed and toured', async () => {
  const files: Record<string, string> = { 'package.json': '{"name":"app"}', 'src/util.ts': '// Shared helpers\n\nexport const x = 1;\n', 'src/rare.ts': 'export const y = 1;\n' };
  for (const f of ['a', 'b', 'c', 'd', 'e']) files[`src/${f}.ts`] = `import { x } from './util';\n${f === 'a' ? "import { y } from './rare';\n" : ''}export const ${f} = x;\n`;
  const dir = repo(files);
  try {
    const r = await generate(dir);
    const w = world(r.doc);
    const util = w.nodes.find((n) => n.label === 'util.ts')!;
    assert.match(util.noteText, /Shared helpers\. Used by 5 files\./);
    assert.equal(util.style.hue, 'amber');
    assert.notEqual(w.nodes.find((n) => n.label === 'rare.ts')!.style.hue, 'amber');
    assert.ok(w.tours[0].steps.some((s) => s.node === util.idx));
    assert.match(r.doc, /^Most used files.*util\.ts\]\] \(5\)/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('ids are sanitized and unique; labels keep the real names', async () => {
  const dir = repo({
    'a-b/1st.file.ts': 'export function x() {}\n',
    'a-b/1st_file.ts': 'export function x() {}\n',
    'a-b/deep/er/only.ts': 'export function ünï() {}\n',
  });
  try {
    const w = world((await generate(dir, { name: 'R "q"' })).doc);
    assert.equal(node(w, 'R_q_').label, 'R "q"');
    assert.equal(node(w, 'R_q_._1st_file_ts').label, '1st.file.ts');
    assert.equal(node(w, 'R_q_._1st_file_ts_2').label, '1st_file.ts');
    assert.equal(node(w, 'R_q_.deep_er').label, 'deep/er', 'single-child directory chains collapse');
    assert.equal(node(w, 'R_q_.deep_er.only_ts._n_').label, 'ünï');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('git ls-files discovery honours .gitignore; re-running keeps hand-written text', async () => {
  const dir = repo({ '.gitignore': 'ignored/\n', 'src/a.ts': 'export function a() {}\n', 'ignored/b.ts': 'export function b() {}\n' });
  try {
    execFileSync('git', ['init', '-q'], { cwd: dir });
    const first = await generate(dir, { name: 'G' });
    const w = world(first.doc);
    assert.ok(!w.nodes.some((n) => n.label === 'b.ts'));
    const edited = first.doc.replace('# G', '# G\n\nHand-written intro.') + '\nHand-written outro.\n';
    writeFileSync(join(dir, 'src/c.ts'), 'export function c() {}\n');
    const second = await generate(dir, { name: 'G' });
    const merged = replaceGenerated(edited, second)!;
    assert.match(merged, /Hand-written intro\./);
    assert.match(merged, /^This map was generated from the source: 2 files/m, 'the generated summary line is refreshed');
    assert.match(merged, /Hand-written outro\./);
    node(world(merged), 'G.c_ts.c');
    assert.equal(replaceGenerated('no markers', second), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('generates this repository without errors', async () => {
  const root = join(import.meta.dirname, '../../..');
  const r = await generate(root);
  const w = world(r.doc);
  assert.ok(w.nodes.length > 100);
  assert.ok(w.edges.length > 20);
  // packages are named after the last segment of their npm name: @vrnrn/scope → scope
  assert.equal(node(w, 'scope_monorepo.scope.src.gen.index_ts.generate').kind, 'fn');
});

test('src attributes: every file, class and function points at its source, relative to the document', async () => {
  const dir = repo(TS_REPO);
  try {
    const r = await generate(dir, { srcBase: join(dir, 'docs') });
    const w = world(r.doc);
    assert.equal(node(w, 'shop.api.main_ts').attrs.src, '../packages/api/src/main.ts');
    assert.equal(node(w, 'shop.api.main_ts.main').attrs.src, '../packages/api/src/main.ts:7');
    assert.equal(node(w, 'shop.api.auth.jwt_ts.verifyToken').attrs.src, '../packages/api/src/auth/jwt.ts:5');
    assert.equal(node(w, 'shop.api.auth.jwt_ts.Sessions').attrs.src, '../packages/api/src/auth/jwt.ts:12');
    assert.equal(node(w, 'shop.api.auth.jwt_ts.Sessions.get').attrs.src, '../packages/api/src/auth/jwt.ts:15');
    // signatures and labels are untouched by the trailing attribute block
    assert.equal(node(w, 'shop.api.main_ts.main').signature, '(port: number): void');
    assert.equal(node(w, 'shop.api.main_ts').label, 'main.ts');
    // containers have no src; every file/class/fn does
    assert.equal(node(w, 'shop.api').attrs.src, undefined);
    for (const n of w.nodes) if (['file', 'class', 'fn'].includes(n.kind)) assert.ok(n.attrs.src, `${n.path} has src`);
    // srcBase: null leaves them out
    const bare = await generate(dir, { srcBase: null });
    assert.ok(!bare.doc.includes('src:'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
