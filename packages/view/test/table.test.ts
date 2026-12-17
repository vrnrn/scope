import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tableSortOrder } from '../src/document.ts';

const sorted = (texts: string[], dir: 1 | -1 = 1) => tableSortOrder(texts, dir).map((i) => texts[i]);

test('table sort: numbers sort numerically, with units, currency, separators and signs', () => {
  assert.deepEqual(sorted(['10', '9', '100', '-3', '2.5']), ['-3', '2.5', '9', '10', '100']);
  assert.deepEqual(sorted(['1,200 ms', '80 ms', '950 ms']), ['80 ms', '950 ms', '1,200 ms']);
  assert.deepEqual(sorted(['$12', '$3.50', '−4']), ['−4', '$3.50', '$12']);
  assert.deepEqual(sorted(['50%', '5%', '100%'], -1), ['100%', '50%', '5%']);
});

test('table sort: text is numeric-aware and case-insensitive; numbers come before text', () => {
  assert.deepEqual(sorted(['node10', 'node9', 'Node1']), ['Node1', 'node9', 'node10']);
  assert.deepEqual(sorted(['beta', '3', 'Alpha']), ['3', 'Alpha', 'beta']);
});

test('table sort: empty cells stay last in both directions; ties keep source order', () => {
  assert.deepEqual(sorted(['b', '', 'a']), ['a', 'b', '']);
  assert.deepEqual(sorted(['b', '', 'a'], -1), ['b', 'a', '']);
  assert.deepEqual(tableSortOrder(['x', 'x', 'x'], -1), [0, 1, 2]);
});
