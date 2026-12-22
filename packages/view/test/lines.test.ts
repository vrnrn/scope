import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { layoutWorld, parse } from '@scope/core';
import { checkLines } from './lines.ts';

const root = new URL('../../../', import.meta.url);
const files = ['examples/agent-platform.scope', 'examples/guide.scope', 'site/worlds/keystroke.scope', 'site/docs/worlds.scope', 'site/docs/architecture.scope'];

for (const f of files)
  test(`connectors keep clear of borders, other boxes and each other: ${f}`, () => {
    for (const w of parse(readFileSync(new URL(f, root), 'utf8')).worlds) {
      const r = checkLines(w);
      assert.deepEqual(r.border, []);
      assert.deepEqual(r.through, []);
      assert.deepEqual(r.shared, []);
    }
  });

test('a box far to the side is still entered from above, not along its border', () => {
  const callees = Array.from({ length: 9 }, (_, i) => `f${i}`);
  const w = parse(`::: W\nmodule m\n  fn main\n${callees.map((c) => `  fn ${c}`).join('\n')}\n${callees.map((c) => `  main -> ${c}`).join('\n')}\n:::`).worlds[0];
  const L = layoutWorld(w);
  const routes = L.routes.get(1)!;
  assert.equal(routes.length, 9);
  const down = routes[0].pts[0] === routes[0].pts[2];
  for (const { pts } of routes) {
    // the first and the last stretch both run along the flow, so they meet the borders at a right angle
    const o = down ? 0 : 1;
    assert.equal(pts[o], pts[2 + o]);
    assert.equal(pts[pts.length - 4 + o], pts[pts.length - 2 + o]);
  }
  assert.equal(checkLines(w).border.length, 0);
});

test('what is inside a box keeps the same margin on every side', () => {
  const w = parse('::: W\nmodule m\n  fn a\n  fn b\n  fn c\n  a -> b\n  b -> c\n:::').worlds[0];
  const m = layoutWorld(w).nodes[1];
  const top = m.iy - m.headerH;
  const bottom = m.h - (m.iy + m.ch * m.s);
  assert.ok(top >= 12, `top ${top}`);
  assert.ok(Math.abs(top - bottom) < 1e-6);
  assert.ok(m.ix >= top - 1e-6 && Math.abs(m.w - m.ix - m.cw * m.s - m.ix) < 1e-6);
});
