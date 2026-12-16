import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse, layoutWorld } from '@scope/core';
import { Space, flightPath, scaleBetween } from '../src/space.ts';

function deepWorld(levels: number) {
  let s = '::: Deep\n';
  for (let d = 0; d < levels; d++) {
    const ind = '  '.repeat(d);
    s += `${ind}module l${d}\n${ind}  fn a${d}()\n${ind}  fn b${d}()\n`;
  }
  s += ':::\n';
  const w = parse(s).worlds[0];
  const space = new Space(w, layoutWorld(w));
  space.vw = 1200;
  space.vh = 800;
  return { w, space };
}

/** screen position of a node's box centre under a camera */
function screenOf(space: Space, cam: Parameters<Space['pathXfs']>[0], node: number) {
  const path = space.pathXfs(cam);
  const p = space.world.nodes[node].parent;
  const xf = space.xfOf(p, path);
  const r = space.boxRect(xf, node);
  return [r.x + r.w / 2, r.y + r.h / 2, r.w];
}

test('flight path hits both endpoints exactly', () => {
  const f = flightPath([0, 0], 1000, [5000, -300], 2);
  const a = f.at(0);
  const b = f.at(1);
  assert.ok(Math.abs(a.w - 1000) < 1e-9);
  assert.ok(Math.abs(b.w - 2) / 2 < 1e-9);
  assert.deepEqual(a.fromStart.map((v) => Math.abs(v) < 1e-9), [true, true]);
  assert.deepEqual(b.toEnd.map((v) => Math.abs(v) < 1e-9), [true, true]);
  // consistency: fromStart - toEnd == u1 - u0 everywhere
  for (const t of [0.2, 0.5, 0.8]) {
    const p = f.at(t);
    assert.ok(Math.abs(p.fromStart[0] - p.toEnd[0] - 5000) < 1e-6);
    assert.ok(Math.abs(p.fromStart[1] - p.toEnd[1] + 300) < 1e-6);
  }
});

test('flight path near the end is precise at a 1e-15 scale ratio', () => {
  const f = flightPath([0, 0], 1000, [123.456, 78.9], 1e-13);
  const p = f.at(0.999999);
  // offset from the target must be tiny relative to the target width, not lost to cancellation
  assert.ok(Number.isFinite(p.toEnd[0]) && Math.abs(p.toEnd[0]) < 1e-12);
  assert.ok(p.w > 0 && p.w < 2e-13);
});

test('re-rooting never moves anything on screen', () => {
  const { w, space } = deepWorld(30);
  const target = w.nodes.findIndex((n) => n.id === 'a20');
  let cam = space.fitCamera(target);
  const before = screenOf(space, cam, target);
  // lift the camera to the root and re-root again: the view must be identical
  const lifted = space.liftCamera(cam, 0);
  const viaRoot = screenOf(space, lifted, target);
  cam = space.reroot({ ...lifted });
  const after = screenOf(space, cam, target);
  for (let i = 0; i < 3; i++) {
    assert.ok(Math.abs(before[i] - after[i]) < 1e-6 * Math.max(1, Math.abs(before[i])), `component ${i}: ${before[i]} vs ${after[i]}`);
  }
  // via the root frame, precision is already degraded at depth 20: the anchored camera is what keeps it exact
  assert.ok(Number.isFinite(viaRoot[0]));
  assert.notEqual(cam.anchor, 0);
});

test('fit camera of a node 30 levels down is well-conditioned', () => {
  const { w, space } = deepWorld(30);
  const target = w.nodes.findIndex((n) => n.id === 'b29');
  const cam = space.fitCamera(target);
  assert.ok(scaleBetween(space, 0, cam.anchor) < 1e-10);
  assert.ok(cam.z > 0.01 && cam.z < 100, `z=${cam.z}`);
  assert.ok(Math.abs(cam.cx) < 1e5 && Math.abs(cam.cy) < 1e5);
  const [x, y, width] = screenOf(space, cam, target);
  assert.ok(Math.abs(x - 600) < 1 && Math.abs(y - 400) < 1, `${x},${y}`);
  assert.ok(width > 100);
});
