import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wrap } from '../src/measure.ts';

const ten = (s: string) => s.length * 10;

test('wrap fills lines word by word and never loses a word', () => {
  const text = 'one two three four five six';
  const lines = wrap(text, 100, 12, ten);
  assert.equal(lines.join(' '), text);
  assert.ok(lines.length > 1);
  for (const l of lines) assert.ok(ten(l) <= 100, l);
});

test('wrap keeps text that fits on one line, and gives a long word a line', () => {
  assert.deepEqual(wrap('short text', 100, 12, ten), ['short text']);
  assert.ok(wrap('a incomprehensibilities b', 100, 12, ten).join('').includes('incomp'));
});
