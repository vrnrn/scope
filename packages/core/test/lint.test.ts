import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COLORS, lint, parse } from '../src/index.ts';
import { HUES } from '../../view/src/theme.ts';

const check = (src: string) => lint(parse(src), src).map((d) => `${d.line}: ${d.message}`);

test('links to unknown nodes and worlds are reported on their own line', () => {
  const src = `Before [[a]].

::: W {id: w}
service a
  > Calls [[b]] and [[gone]].
  fn b()
:::

Fine: [[a.b]], [[w/a|the a]], [[w/]].
Not fine:
[[a.c]] and
- [[x/a]]

| t |
|---|
| [[a]] |
| [[late\\|text]] |
`;
  assert.deepEqual(check(src), [
    '5: Link [[gone]]: no node "gone" in world "w"',
    '11: Link [[a.c]]: no node "a.c" in world "w"',
    '12: Link [[x/a]]: unknown world "x"',
    '17: Link [[late]]: no node "late" in world "w"',
  ]);
  assert.deepEqual(check('See [[a]].'), ['1: Link [[a]]: the document has no world']);
  assert.deepEqual(check('`[[a]]`\n\n```\n[[b]]\n```'), [], 'code is not a link');
});

test('attributes that would silently do nothing are reported', () => {
  assert.deepEqual(
    check(`::: W
a {status: beta, tech: Go}
b {color: magenta, shape: hex, src: "x.ts:1", link: "https://example.com"}
c {color: #0af, layout: grid, dir: right, open: true, status: new}
a -> b {style: dotted, color: red, weight: 2}
b -> c {style: wavy}
:::`),
    [
      '2: Unknown status "beta": use planned, new, changed, deprecated',
      '2: Unknown attribute "tech" has no effect',
      '3: Unknown color "magenta": use a name like blue, teal or red, or #rrggbb',
      '6: Unknown style "wavy": use solid, dashed, dotted',
    ],
  );
});

test('the color names are the ones the view can draw', () => {
  assert.deepEqual([...COLORS].sort(), Object.keys(HUES).sort());
});
