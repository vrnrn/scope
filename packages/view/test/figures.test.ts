import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIGURES, FIGURE_STATES, KINDS } from '@scope/core';
import { drawFigure, FIGURE_H, FIGURE_W, hasFigure } from '../src/figures.ts';
import { DARK, HUES, LIGHT } from '../src/theme.ts';

/** A context that records what is drawn, checks its numbers and keeps count of save and restore. */
function recorder() {
  const log: string[] = [];
  let depth = 0;
  const ctx = new Proxy({ globalAlpha: 1 } as Record<string, unknown>, {
    get(o, k: string) {
      if (k in o) return o[k];
      return (...args: unknown[]) => {
        if (k === 'save') depth++;
        if (k === 'restore') depth--;
        for (const a of args.flat()) assert.ok(typeof a !== 'number' || Number.isFinite(a), `${k}(${args})`);
        if (k === 'arc' || k === 'ellipse') assert.ok((args[2] as number) >= 0, `${k} with a negative radius`);
        log.push(`${k}(${args.map((a) => (typeof a === 'number' ? a.toFixed(3) : a)).join()})`);
      };
    },
    set(o, k: string, v) {
      assert.ok(v !== undefined && !Number.isNaN(v), `${k} = ${v}`);
      o[k] = v;
      log.push(`${k}=${v}`);
      return true;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, log, depth: () => depth, alpha: () => ctx.globalAlpha };
}

const drawn = (name: string, state: string, ms: number | null, theme = LIGHT) => {
  const r = recorder();
  drawFigure(r.ctx, name, state, theme, 0, 0, FIGURE_W, ms);
  assert.equal(r.depth(), 0, `${name}: save without restore`);
  assert.equal(r.alpha(), 1, `${name}: opacity is not put back`);
  return r.log.join('\n');
};

test('every concept is drawn, described, and looks different in each state', () => {
  for (const name of Object.keys(FIGURES)) {
    assert.ok(hasFigure(name), `${name} has no drawing`);
    assert.equal(new Set(FIGURE_STATES.map((s) => drawn(name, s, null))).size, 3, `${name}: two states look the same`);
    for (const s of FIGURE_STATES) assert.ok(FIGURES[name][s]);
  }
  assert.ok(!hasFigure('constructor') && !hasFigure('nope') && !hasFigure(null));
});

test('figures survive any moment, start from their still picture, and move', () => {
  for (const name of Object.keys(FIGURES)) {
    for (const s of FIGURE_STATES) {
      assert.equal(drawn(name, s, 0), drawn(name, s, null), `${name} jumps when it wakes up`);
      const seen = new Set<string>();
      for (let ms = 0; ms < 14000; ms += 97) seen.add(drawn(name, s, ms, ms % 2 ? DARK : LIGHT));
      assert.ok(seen.size > 20, `${name} ${s} does not move`);
    }
  }
});

test('kinds name figures and hues that exist', () => {
  for (const [kind, d] of Object.entries(KINDS)) {
    if (d.figure) assert.ok(hasFigure(d.figure), `${kind}: ${d.figure}`);
    if (d.hue) assert.ok(HUES[d.hue], `${kind}: ${d.hue}`);
  }
  assert.equal(FIGURE_W / FIGURE_H, 2.75);
});
