import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse, layoutWorld, findNode, parseInline } from '../src/index.ts';

const SRC = `---
title: Demo
---

# Overview

Text with **bold** and [[gateway.auth]].

::: Platform {dir: right}
// comment
actor user "Customer"
system platform "Payments"
  > Handles payments.
  service gateway "API Gateway" #edge
    module auth
      fn verifyToken(jwt: string): Claims
        > Checks the **signature**.
        -> keys
      fn keys() -> Jwks
  store ledger "Ledger DB"
user -> platform.gateway "HTTPS"
gateway.auth.verifyToken => ledger "audit"
a_missing -> user

style #edge { color: red }
tour t1 "Checkout"
  user   A customer pays.
  verifyToken  Token checked.
:::
`;

test('parses document structure', () => {
  const d = parse(SRC);
  assert.equal(d.meta.title, 'Demo');
  assert.equal(d.worlds.length, 1);
  const w = d.worlds[0];
  assert.equal(w.id, 'platform');
  assert.equal(w.attrs.dir, 'right');
  const paths = w.nodes.map((n) => n.path);
  assert.deepEqual(paths, [
    '',
    'user',
    'platform',
    'platform.gateway',
    'platform.gateway.auth',
    'platform.gateway.auth.verifyToken',
    'platform.gateway.auth.keys',
    'platform.ledger',
  ]);
  const vt = w.nodes[5];
  assert.equal(vt.kind, 'fn');
  assert.equal(vt.signature, '(jwt: string): Claims');
  assert.equal(vt.noteText, 'Checks the signature.');
  assert.equal(w.nodes[6].signature, '(): Jwks');
  assert.equal(w.nodes[3].style.hue, 'red');
  assert.equal(w.nodes[7].kind, 'store');
  assert.equal(w.nodes[7].style.shape, 'cylinder');
});

test('resolves edges and reports unknown refs', () => {
  const w = parse(SRC).worlds[0];
  const e = w.edges.map((e) => `${w.nodes[e.from].path}${e.arrow}${w.nodes[e.to].path}`);
  assert.deepEqual(e, [
    'platform.gateway.auth.verifyToken->platform.gateway.auth.keys',
    'user->platform.gateway',
    'platform.gateway.auth.verifyToken=>platform.ledger',
  ]);
  assert.ok(w.diagnostics.some((d) => d.message.includes('a_missing') && d.line === 23));
  assert.equal(w.tours[0].steps.length, 2);
});

test('inline parsing', () => {
  assert.deepEqual(parseInline('a **b** *c* `d` [e](f) [[w/x.y|z]]'), [
    { t: 'text', v: 'a ' },
    { t: 'strong', c: [{ t: 'text', v: 'b' }] },
    { t: 'text', v: ' ' },
    { t: 'em', c: [{ t: 'text', v: 'c' }] },
    { t: 'text', v: ' ' },
    { t: 'code', v: 'd' },
    { t: 'text', v: ' ' },
    { t: 'link', href: 'f', c: [{ t: 'text', v: 'e' }] },
    { t: 'text', v: ' ' },
    { t: 'ref', world: 'w', path: 'x.y', text: 'z' },
  ]);
  assert.deepEqual(parseInline('2 * 3 * 4'), [{ t: 'text', v: '2 * 3 * 4' }]);
});

test('reopening a node merges children', () => {
  const w = parse(`::: X\nsvc a\n  b\nsvc a\n  c\n:::`).worlds[0];
  assert.equal(w.nodes.length, 4);
  assert.deepEqual(w.nodes[1].children.length, 2);
});

test('layout is deterministic and nests', () => {
  const w = parse(SRC).worlds[0];
  const l1 = layoutWorld(w);
  const l2 = layoutWorld(parse(SRC).worlds[0]);
  assert.deepEqual(JSON.stringify(l1.nodes), JSON.stringify(l2.nodes));
  const plat = l1.nodes[findNode(w, 'platform')];
  assert.ok(plat.container && plat.s > 0 && plat.s <= 0.42);
  for (const n of l1.nodes) {
    assert.ok(Number.isFinite(n.x) && Number.isFinite(n.y) && n.w > 0 && n.h > 0);
  }
  // children do not overlap within each container
  for (const n of w.nodes) {
    const ks = n.children.map((c) => l1.nodes[c]);
    for (let i = 0; i < ks.length; i++)
      for (let j = i + 1; j < ks.length; j++) {
        const a = ks[i];
        const b = ks[j];
        const overlap = a.x < b.x + b.w - 0.01 && b.x < a.x + a.w - 0.01 && a.y < b.y + b.h - 0.01 && b.y < a.y + a.h - 0.01;
        assert.ok(!overlap, `overlap in ${n.path}`);
      }
  }
});

test('large generated world lays out quickly', () => {
  let s = '::: Big\n';
  for (let a = 0; a < 12; a++) {
    s += `service s${a}\n`;
    for (let b = 0; b < 10; b++) {
      s += `  module m${b}\n`;
      for (let c = 0; c < 12; c++) s += `    fn f${c}()\n      > does thing ${c} with some words to wrap around nicely\n`;
      s += `  m${b} -> m${(b + 1) % 10}\n`;
    }
    s += `s${a} -> s${(a + 3) % 12}\n`;
  }
  s += ':::\n';
  const t0 = performance.now();
  const w = parse(s).worlds[0];
  const t1 = performance.now();
  layoutWorld(w);
  const t2 = performance.now();
  assert.ok(w.nodes.length > 1500);
  assert.ok(t2 - t0 < 1500, `parse ${t1 - t0}ms layout ${t2 - t1}ms`);
});

test('label escapes, object return types and prose comments', () => {
  const d = parse(`<!-- generated:
  keep this out -->
Intro.

::: W
fn make(a: { x: number }): { ok: boolean, n: Map<string, number> } "Make \\"it\\"" #t {color: red}
fn cb(f: (x: number) => void): Promise<{ id: string }>
fn plain(): Foo {color: blue}
:::
`);
  assert.equal(d.blocks[0].t, 'para');
  assert.equal(d.blocks.length, 2);
  const [, make, cb, plain] = d.worlds[0].nodes;
  assert.equal(make.signature, '(a: { x: number }): { ok: boolean, n: Map<string, number> }');
  assert.equal(make.label, 'Make "it"');
  assert.deepEqual(make.tags, ['t']);
  assert.equal(make.style.hue, 'red');
  assert.equal(cb.signature, '(f: (x: number) => void): Promise<{ id: string }>');
  assert.equal(plain.signature, '(): Foo');
  assert.equal(plain.style.hue, 'blue');
  assert.equal(d.diagnostics.length, 0);
});
