import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from '@scope/core';
import {
  ATTR_KEYS,
  blockEnd,
  completionAt,
  contextWorld,
  describeNode,
  edgeTokens,
  effectiveTheme,
  foldingRanges,
  nodeAtLine,
  outline,
  refAt,
  scopeAt,
  standaloneHtml,
  wrapFence,
  type OutlineSymbol,
  parseSrc,
} from '../src/logic.ts';

const SRC = `---
title: Demo
---

# Overview

See [[api.auth]] and [[other/db|the db]].

::: Platform {id: plat}
// comment
actor user "Customer"
service api "API"
  > Entry point.
  module auth
    fn verify(token: string): Claims
      > Checks the signature.
    fn refresh(): void
    verify -> refresh
  -> db
kind lambda { color: orange }
lambda thumbs
store db "Postgres"
user -> api.auth.verify "login"
tour t "Tour"
  api.auth   Auth happens here.
:::

## Second

::: Other
store db
:::
`;
const doc = parse(SRC);
const lines = SRC.split('\n');
const lineOf = (needle: string, from = 0) => lines.findIndex((l, i) => i >= from && l.includes(needle)) + 1;
const colOf = (line: number, needle: string) => lines[line - 1].indexOf(needle);
const plat = doc.worlds[0];
const pathOf = (hit: ReturnType<typeof refAt>) => (hit ? `${hit.world.id}/${hit.world.nodes[hit.node].path}` : null);

test('fixture parses cleanly', () => {
  assert.deepEqual(doc.diagnostics, []);
});

test('wrapFence wraps bare world lines and leaves documents alone', () => {
  assert.equal(wrapFence('a -> b\n'), '::: Diagram\na -> b\n:::\n');
  const full = '# T\n\n::: W\na\n:::\n';
  assert.equal(wrapFence(full), full);
  assert.equal(parse(wrapFence('service a\n  fn b()\n')).worlds[0].nodes.length, 3);
  // a lone closing ::: is not an opener
  assert.match(wrapFence('a\n:::'), /^::: Diagram\n/);
});

test('nodeAtLine picks the nearest node at or above the cursor', () => {
  assert.deepEqual(nodeAtLine(doc, lineOf('Checks the signature')), { world: 'plat', path: 'api.auth.verify' });
  assert.deepEqual(nodeAtLine(doc, lineOf('verify -> refresh')), { world: 'plat', path: 'api.auth.refresh' });
  assert.deepEqual(nodeAtLine(doc, lineOf('::: Platform')), { world: 'plat', path: '' });
  assert.deepEqual(nodeAtLine(doc, lineOf('// comment')), { world: 'plat', path: '' });
  assert.equal(nodeAtLine(doc, lineOf('See [[')), null);
  assert.deepEqual(nodeAtLine(doc, lineOf('store db', lineOf('::: Other'))), { world: 'other', path: 'db' });
});

test('contextWorld is the nearest preceding world, else the first', () => {
  assert.equal(contextWorld(doc, 1)?.id, 'plat');
  assert.equal(contextWorld(doc, lineOf('## Second'))?.id, 'plat');
  assert.equal(contextWorld(doc, lines.length)?.id, 'other');
});

test('scopeAt replays indentation, including edges without a source and tours', () => {
  const ownerPath = (needle: string) => {
    const s = scopeAt(plat, lines, lineOf(needle));
    return { owner: plat.nodes[s.owner].path, inTour: s.inTour };
  };
  assert.deepEqual(ownerPath('verify -> refresh'), { owner: 'api.auth', inTour: false });
  assert.deepEqual(ownerPath('  -> db'), { owner: 'api', inTour: false });
  assert.deepEqual(ownerPath('user -> api'), { owner: '', inTour: false });
  assert.deepEqual(ownerPath('api.auth   Auth'), { owner: '', inTour: true });
});

test('edgeTokens finds every endpoint with its column', () => {
  assert.deepEqual(edgeTokens('  a.b -> c ~> d.e "x" {color: red}'), [
    { start: 2, ref: 'a.b' },
    { start: 9, ref: 'c' },
    { start: 14, ref: 'd.e' },
  ]);
  assert.deepEqual(edgeTokens('    -> billing.charge'), [{ start: 7, ref: 'billing.charge' }]);
});

test('refAt resolves [[refs]], edge endpoints, tour steps and node ids', () => {
  const prose = lineOf('See [[');
  assert.equal(pathOf(refAt(doc, lines, prose, colOf(prose, 'api.auth') + 2)), 'plat/api.auth');
  assert.equal(pathOf(refAt(doc, lines, prose, colOf(prose, 'other/db') + 1)), 'other/db');
  assert.equal(refAt(doc, lines, prose, 0), null);

  // edge under a node resolves in that node's scope
  const edge = lineOf('verify -> refresh');
  assert.equal(pathOf(refAt(doc, lines, edge, colOf(edge, 'refresh') + 1)), 'plat/api.auth.refresh');
  // implicit-source edge
  const up = lineOf('  -> db');
  assert.equal(pathOf(refAt(doc, lines, up, colOf(up, 'db'))), 'plat/db');
  assert.equal(refAt(doc, lines, up, colOf(up, '->')), null);

  // dotted ref: resolve up to the segment under the cursor
  const top = lineOf('user -> api.auth.verify');
  const hit = refAt(doc, lines, top, colOf(top, 'auth') + 1);
  assert.equal(pathOf(hit), 'plat/api.auth');
  assert.deepEqual([hit?.start, hit?.end], [colOf(top, 'api.auth'), colOf(top, 'api.auth') + 'api.auth'.length]);
  assert.equal(pathOf(refAt(doc, lines, top, colOf(top, 'verify') + 2)), 'plat/api.auth.verify');
  assert.equal(refAt(doc, lines, top, colOf(top, '"login"') + 2), null);

  const step = lineOf('api.auth   Auth');
  assert.equal(pathOf(refAt(doc, lines, step, colOf(step, 'auth'))), 'plat/api.auth');

  const decl = lineOf('fn verify');
  assert.equal(pathOf(refAt(doc, lines, decl, colOf(decl, 'verify') + 1)), 'plat/api.auth.verify');
  assert.equal(refAt(doc, lines, decl, colOf(decl, 'token')), null);
  const custom = lineOf('lambda thumbs');
  assert.equal(pathOf(refAt(doc, lines, custom, colOf(custom, 'thumbs'))), 'plat/thumbs');
  assert.equal(refAt(doc, lines, lineOf('// comment'), 4), null);
});

test('describeNode shows kind, label, signature and note', () => {
  const md = describeNode(plat, plat.nodes.findIndex((n) => n.path === 'api.auth.verify'));
  assert.match(md, /\*\*verify\*\* `fn`/);
  assert.match(md, /verify\(token: string\): Claims/);
  assert.match(md, /Checks the signature\./);
  assert.match(md, /plat\/api\.auth\.verify/);
});

test('completion: kinds at line start, directives only at indent 0', () => {
  const at = (needle: string, col?: number) => {
    const l = lineOf(needle);
    return completionAt(doc, lines, l, col ?? lines[l - 1].length);
  };
  const top = at('lambda thumbs', 3)!;
  assert.equal(top.start, 0);
  const labels = top.items.map((i) => i.label);
  for (const k of ['service', 'fn', 'svc', 'lambda', 'style', 'tour']) assert.ok(labels.includes(k), k);
  const nested = at('    fn refresh', 4)!;
  assert.equal(nested.start, 4);
  assert.ok(!nested.items.some((i) => i.label === 'tour'));
  assert.ok(nested.items.some((i) => i.label === 'fn'));
});

test('completion: node paths after arrows, in tours and inside [[', () => {
  const edge = lineOf('user -> api.auth.verify');
  const c = completionAt(doc, lines, edge, colOf(edge, 'api') + 3)!;
  assert.equal(c.start, colOf(edge, 'api'));
  assert.ok(c.items.some((i) => i.label === 'api.auth.verify' && i.kind === 'node' && i.detail === 'fn'));
  assert.ok(c.items.some((i) => i.label === 'api' && i.detail === 'service · API'));
  assert.equal(c.items.find((i) => i.label === 'api.auth.verify')?.documentation, 'verify(token: string): Claims\n\nChecks the signature.');

  const step = lineOf('api.auth   Auth');
  assert.ok(completionAt(doc, lines, step, 4)!.items.every((i) => i.kind === 'node'));

  const prose = lineOf('See [[');
  const d = completionAt(doc, lines, prose, colOf(prose, 'api.auth') + 3)!;
  assert.equal(d.start, colOf(prose, 'api.auth'));
  assert.ok(d.items.some((i) => i.label === 'api.auth'));
  assert.ok(d.items.some((i) => i.label === 'other/db'));

  assert.equal(completionAt(doc, lines, prose, 3), null, 'plain prose');
  assert.equal(completionAt(doc, lines, lineOf('Checks the signature'), 12), null, 'inside a note');
});

test('outline nests headings, worlds and nodes', () => {
  const syms = outline(doc, lines);
  const shape = (s: OutlineSymbol): unknown => [s.name, s.kind, s.children.map(shape)];
  assert.deepEqual(syms.map((s) => s.name), ['Overview']);
  const [overview] = syms;
  assert.deepEqual(
    overview.children.map((s) => s.name),
    ['Platform', 'Second'],
  );
  const platform = overview.children[0];
  assert.equal(platform.kind, 'Namespace');
  assert.deepEqual([platform.line, platform.endLine], [plat.start, plat.end]);
  assert.deepEqual(shape(platform.children[1]), [
    'api',
    'Module',
    [['auth', 'Module', [['verify', 'Function', []], ['refresh', 'Function', []]]]],
  ]);
  const api = platform.children[1];
  assert.deepEqual([api.line, api.endLine], [lineOf('service api'), lineOf('  -> db')]);
  assert.equal(api.children[0].children[0].detail, 'fn (token: string): Claims');
  assert.equal(platform.children.find((s) => s.name === 'thumbs')?.kind, 'Object');
  assert.equal(overview.endLine, lines.length - 1, 'an h1 section runs past h2s to the last non-blank line');
  assert.equal(overview.children[1].line, lineOf('## Second'));
});

test('blockEnd follows indentation and skips blank lines', () => {
  const src = ['a', '  b', '', '  c', 'd'];
  assert.equal(blockEnd(src, 1, 5), 4);
  assert.equal(blockEnd(src, 2, 5), 2);
  assert.equal(blockEnd(src, 1, 2), 2);
});

test('foldingRanges covers front matter, worlds, nested blocks, fences and sections', () => {
  const folds = foldingRanges(doc, lines).map((f) => `${f.start}-${f.end}`);
  assert.ok(folds.includes('1-3'), 'front matter');
  assert.ok(folds.includes(`${plat.start}-${plat.end}`), 'world');
  assert.ok(folds.includes(`${lineOf('service api')}-${lineOf('  -> db')}`), 'node block');
  assert.ok(folds.includes(`${lineOf('tour t')}-${lineOf('api.auth   Auth')}`), 'tour');
  const withFence = '# A\n\n```js\nx\n```\n';
  assert.deepEqual(foldingRanges(parse(withFence), withFence.split('\n')), [
    { start: 3, end: 5 },
    { start: 1, end: 5 },
  ]);
});

test('effectiveTheme honours a forced document theme', () => {
  assert.equal(effectiveTheme({}, 'dark'), 'dark');
  assert.equal(effectiveTheme({ theme: 'auto' }, 'light'), 'light');
  assert.equal(effectiveTheme({ theme: 'light' }, 'dark'), 'light');
});

test('standaloneHtml inlines script and source safely', () => {
  const html = standaloneHtml({
    title: 'A <b> & "c"',
    source: 'x </script><script>alert(1)</script>',
    script: 'var s="</script>";',
  });
  assert.match(html, /<title>A &#60;b&#62; &#38; &#34;c&#34;<\/title>/);
  assert.equal(html.match(/<\/script>/g)?.length, 2, 'only the two real closing tags');
  const json = /<script type="application\/json" id="scope-source">(.*)<\/script>/.exec(html)![1];
  assert.equal(JSON.parse(json), 'x </script><script>alert(1)</script>');
  assert.match(html, /var s="<\\\/script>";/);
});

test('the bundled example has a sensible outline and resolvable refs', () => {
  const src = readFileSync(new URL('../../../examples/agent-platform.scope', import.meta.url), 'utf8');
  const d = parse(src);
  const ls = src.split('\n');
  assert.ok(outline(d, ls).length > 0);
  const l = ls.findIndex((x) => x.includes('[[verifyToken]]')) + 1;
  const hit = refAt(d, ls, l, ls[l - 1].indexOf('verifyToken'));
  assert.equal(hit && hit.world.nodes[hit.node].path, 'edge.gateway.auth.jwt.verifyToken');
});

test('completion: front matter keys and values, node attribute keys and status values', () => {
  const src = ['---', 'ti', 'theme: d', '---', '# Doc', '::: W', 'service api {status: pl', 'db {co', ':::'].join('\n');
  const ls = src.split('\n');
  const d = parse(src);
  const keys = completionAt(d, ls, 2, 2)!;
  assert.equal(keys.start, 0);
  assert.deepEqual(
    keys.items.map((i) => i.label),
    ['title', 'description', 'author', 'date', 'status', 'tags', 'toc', 'theme', 'order', 'nav', 'search'],
  );
  const theme = completionAt(d, ls, 3, ls[2].length)!;
  assert.equal(theme.start, 7);
  assert.deepEqual(theme.items.map((i) => i.label), ['light', 'dark', 'auto']);
  const status = completionAt(d, ls, 7, ls[6].length)!;
  assert.equal(status.start, ls[6].length - 2);
  assert.deepEqual(status.items.map((i) => i.label), ['planned', 'new', 'changed', 'deprecated']);
  const attr = completionAt(d, ls, 8, ls[7].length)!;
  assert.ok(attr.items.some((i) => i.label === 'src' && i.kind === 'property'));
  assert.equal(completionAt(d, ls, 5, 3), null, 'not in prose');
});

test('parseSrc splits path and line', () => {
  assert.deepEqual(parseSrc('src/a.ts:12'), { path: 'src/a.ts', line: 12 });
  assert.deepEqual(parseSrc('src/a.ts:12:4'), { path: 'src/a.ts', line: 12 });
  assert.deepEqual(parseSrc('src/a.ts'), { path: 'src/a.ts', line: null });
  assert.deepEqual(parseSrc(' ../x y/b.py '), { path: '../x y/b.py', line: null });
});

test('completion: nav/search front matter, world-line attributes; folding of +++ sections', () => {
  const src = ['---', 'na', 'nav: f', '---', '', '::: W {hi', '::: V {id: v, hidden: t', 'a', ':::', '', '+++ More', 'text', '+++'].join('\n');
  const d = parse(src);
  const ls = src.split('\n');
  const key = completionAt(d, ls, 2, 2)!;
  assert.ok(key.items.some((i) => i.label === 'nav') && key.items.some((i) => i.label === 'search'));
  assert.deepEqual(completionAt(d, ls, 3, 6)!.items.map((i) => i.label), ['true', 'false']);
  const w = completionAt(d, ls, 6, ls[5].length)!;
  assert.equal(w.start, ls[5].length - 2);
  assert.deepEqual(w.items.map((i) => i.label), ['id', 'dir', 'height', 'hidden']);
  const v = completionAt(d, ls, 7, ls[6].length)!;
  assert.deepEqual(v.items.map((i) => i.label), ['true', 'false']);
  assert.ok(foldingRanges(d, ls).some((f) => f.start === 11 && f.end === 13), '+++ section folds');
});

test('completion: states and figures of a concept', () => {
  const lines = ['::: W', 'cache a {state: b}', 'service b {figure: f}', ':::'];
  const doc = parse(lines.join('\n'));
  const states = completionAt(doc, lines, 2, 17);
  assert.deepEqual(states?.items.map((i) => i.label), ['calm', 'busy', 'failing']);
  assert.match(states!.items[1].documentation!, /miss/);
  assert.equal(states!.start, 16);
  assert.ok(completionAt(doc, lines, 3, 20)?.items.some((i) => i.label === 'fanout'));
  assert.ok(ATTR_KEYS.some((k) => k.label === 'state'));
});
