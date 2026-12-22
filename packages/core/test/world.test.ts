import { test } from 'node:test';
import assert from 'node:assert/strict';
import { approxMeasure, layoutWorld, METRICS as M, parse } from '../src/index.ts';

const src = `::: W
service api
  fn handle(req: Request): Response {status: new, src: "src/api.ts:12"}
service worker {status: planned, link: "https://example.com/worker"}
store db
api -> db
tour t "Flow"
  api -> db       A write lands in the database.
  api.handle      The handler.
  worker ~> db    Not an edge in the world, still a valid step.
  api -> nowhere  Broken.
:::
`;

test('tour steps can be edges', () => {
  const doc = parse(src);
  const w = doc.worlds[0];
  const id = (p: string) => w.nodes.findIndex((n) => n.path === p);
  const steps = w.tours[0].steps;
  assert.equal(steps.length, 3);
  assert.deepEqual([steps[0].node, steps[0].to], [id('api'), id('db')]);
  assert.deepEqual([steps[1].node, steps[1].to], [id('api.handle'), -1]);
  assert.deepEqual([steps[2].node, steps[2].to], [id('worker'), id('db')]);
  assert.equal(steps[0].caption.map((c) => (c.t === 'text' ? c.v : '')).join(''), 'A write lands in the database.');
  const bad = doc.diagnostics.filter((d) => d.message.includes('nowhere'));
  assert.equal(bad.length, 1);
});

test('status, src and link attributes survive on nodes', () => {
  const w = parse(src).worlds[0];
  const handle = w.nodes.find((n) => n.id === 'handle')!;
  assert.equal(handle.signature, '(req: Request): Response');
  assert.equal(handle.attrs.status, 'new');
  assert.equal(handle.attrs.src, 'src/api.ts:12');
  const worker = w.nodes.find((n) => n.id === 'worker')!;
  assert.equal(worker.attrs.status, 'planned');
  assert.equal(worker.attrs.link, 'https://example.com/worker');
});

test('a signature never runs past its box: the box widens, then the line is cut', () => {
  const long = Array.from({ length: 12 }, (_, i) => `argument${i}: string`).join(', ');
  const w = parse(`::: W\nfn short(a: string): void\nfn medium(space: Space, f: number, n: number): number\nfn long(${long}): void\n:::`).worlds[0];
  const layout = layoutWorld(w);
  for (const n of w.nodes.slice(1)) {
    const L = layout.nodes[n.idx];
    assert.ok(approxMeasure(L.sig!, M.sig, false, true) <= L.w - 2 * M.pad + 1e-6, `${n.label}: ${L.sig}`);
  }
  assert.equal(layout.nodes[2].sig, w.nodes[2].signature);
  assert.match(layout.nodes[3].sig!, /…$/);
});
