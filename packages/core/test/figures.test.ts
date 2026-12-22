import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIGURES, KINDS, layoutWorld, lint, METRICS, parse } from '../src/index.ts';

const world = (body: string) => {
  const doc = parse(`::: W\n${body}\n:::`);
  assert.deepEqual(doc.worlds[0].diagnostics, []);
  return doc.worlds[0];
};
const styles = (body: string) => Object.fromEntries(world(body).nodes.slice(1).map((n) => [n.id, [n.kind, n.style.figure, n.style.shape]]));

test('concept kinds, their aliases, and the words for a queue', () => {
  assert.deepEqual(styles('cache a\nlb b "B"\ncron c\nqueue d\ntopic e\nstream f\nservice g\nstore h'), {
    a: ['cache', 'cache', 'box'],
    b: ['balancer', 'balancer', 'box'],
    c: ['scheduler', 'scheduler', 'box'],
    d: ['queue', 'queue', 'pipe'],
    e: ['queue', 'pubsub', 'pipe'],
    f: ['queue', 'log', 'pipe'],
    g: ['service', null, 'box'],
    h: ['store', null, 'cylinder'],
  });
  const reachable = new Set([...Object.values(KINDS).map((k) => k.figure), 'pubsub', 'log']);
  for (const f of Object.keys(FIGURES)) assert.ok(reachable.has(f), f);
});

test('the names still work as ids', () => {
  const w = world('cache "The cache"\nservice gateway\n  pool\nretry\ncache -> gateway.pool\nretry -> cache');
  assert.deepEqual(w.nodes.slice(1).map((n) => [n.id, n.kind]), [['cache', 'box'], ['gateway', 'service'], ['pool', 'box'], ['retry', 'box']]);
  assert.equal(w.edges.length, 2);
});

test('figures can be given, taken away, and replaced by a shape', () => {
  assert.deepEqual(styles('service a {figure: fanout}\nqueue b {figure: none}\ncache c {shape: hex}\ncache d {shape: hex, figure: cache}\ncache e {figure: constructor}'), {
    a: ['service', 'fanout', 'box'],
    b: ['queue', null, 'pipe'],
    c: ['cache', null, 'hex'],
    d: ['cache', 'cache', 'hex'],
    e: ['cache', null, 'box'],
  });
  assert.equal(styles('style queue { figure: none }\nqueue a').a[1], null);
});

test('a document that declares a kind with a new name keeps its own', () => {
  const w = world('kind cache { color: red, shape: hex }\nkind lb { color: pink }\nkind service { open: true }\ncache a\nlb b\nservice c\nbalancer d');
  const [a, b, c, d] = w.nodes.slice(1);
  assert.deepEqual([a.kind, a.style.hue, a.style.shape, a.style.figure], ['cache', 'red', 'hex', null]);
  assert.deepEqual([b.kind, b.style.hue, b.style.figure], ['lb', 'pink', null]);
  assert.equal(c.style.hue, 'blue');
  assert.equal(d.style.figure, 'balancer');
});

test('a leaf makes room for its figure and a container shows its boxes instead', () => {
  const w = world('cache a "A"\nservice b "B"\ncache c "C"\n  fn f()');
  const { nodes } = layoutWorld(w);
  const [a, b, c] = ['a', 'b', 'c'].map((id) => nodes[w.nodes.findIndex((n) => n.id === id)]);
  assert.equal(a.figH, METRICS.figH);
  assert.ok(a.w >= METRICS.figW && a.h >= b.h + METRICS.figH - METRICS.pad);
  assert.deepEqual([b.figH, c.figH, c.container], [0, 0, true]);
});

test('check points out states that do nothing', () => {
  const src = '::: W\ncache a {state: busy}\ncache b {state: slow}\nservice c {state: busy}\ncache d {state: busy}\n  fn f()\nservice e {figure: nope}\n:::';
  const found = lint(parse(src), src).map((d) => d.line);
  assert.deepEqual(found, [3, 4, 5, 7]);
});
