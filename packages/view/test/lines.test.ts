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

/** Modules full of functions that call each other across modules: the kind of map `scope gen` makes. */
function dense(modules: number, fns: number): string {
  let s = '::: W\nsystem s\n';
  for (let m = 0; m < modules; m++) {
    s += `  module m${m}\n`;
    for (let f = 0; f < fns; f++) s += `    fn f${f}\n`;
  }
  // a fixed, uneven spread of calls
  for (let i = 0; i < modules * fns * 2; i++) {
    const [a, f, b, g] = [i % modules, (i * 7) % fns, (i * 5 + 1) % modules, (i * i + 3) % fns];
    if (a !== b || f !== g) s += `s.m${a}.f${f} -> s.m${b}.f${g}\n`;
  }
  return s + ':::';
}

test('in a dense map no connector crosses a box that it does not belong to', () => {
  const r = checkLines(parse(dense(9, 8)).worlds[0]);
  assert.ok(r.edges > 120, `${r.edges} connectors drawn`);
  assert.deepEqual(r.border, []);
  assert.deepEqual(r.through, []);
});

test('a tall view gets a tall overview, with connectors as clean', () => {
  const src = readFileSync(new URL('examples/agent-platform.scope', root), 'utf8');
  const w = parse(src).worlds[0];
  const [wide] = layoutWorld(w).nodes;
  const [tall] = layoutWorld(w, undefined, { tall: true }).nodes;
  assert.ok(wide.cw > wide.ch && tall.ch > tall.cw, `${wide.cw}x${wide.ch}, ${tall.cw}x${tall.ch}`);
  const r = checkLines(parse(src).worlds[0], 400, true);
  assert.deepEqual([...r.border, ...r.through], []);
});

test('a long rank is broken into rows', () => {
  const fns = Array.from({ length: 24 }, (_, i) => `f${i}`);
  const w = parse(`::: W\nmodule m\n  fn main\n${fns.map((c) => `  fn ${c}\n  main -> ${c}`).join('\n')}\n:::`).worlds[0];
  const m = layoutWorld(w).nodes[1];
  assert.ok(m.cw / m.ch < 2.5 && m.ch / m.cw < 2.5, `${m.cw}x${m.ch}`);
  assert.deepEqual(checkLines(w).through, []);
});
