import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unitAt } from '../src/render.ts';

test('a font that scales linearly has one width per unit at every size', () => {
  for (const px of [4, 8, 14, 100, 400]) assert.equal(unitAt([0.5], px), 0.5);
});

test('a font with optical sizes is wider per unit when it is small', () => {
  const units = [0.62, 0.54, 0.51]; // at 8, 20 and 100 px
  assert.equal(unitAt(units, 5), 0.62);
  assert.equal(unitAt(units, 8), 0.62);
  assert.equal(unitAt(units, 20), 0.54);
  assert.equal(unitAt(units, 300), 0.51);
  const at14 = unitAt(units, 14);
  assert.ok(at14 < 0.62 && at14 > 0.54, `${at14}`);
});
