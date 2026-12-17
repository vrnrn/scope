import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse, parseInline, inlineText, type Block } from '../src/index.ts';

const blocks = (src: string) => parse(src).blocks;
const one = (src: string): Block => {
  const b = blocks(src);
  assert.equal(b.length, 1, JSON.stringify(b));
  return b[0];
};

test('front matter: extended keys, quotes, comments and lists', () => {
  const d = parse(`---
title: "Guide: one"
author: Ada Lovelace
date: 2026-12-01
status: draft
tags: [design, rfc]
toc: false
theme: auto            # auto | light | dark
order: 3
---
text`);
  assert.equal(d.meta.title, 'Guide: one');
  assert.equal(d.meta.author, 'Ada Lovelace');
  assert.equal(d.meta.date, '2026-12-01');
  assert.equal(d.meta.status, 'draft');
  assert.equal(d.meta.tags, 'design, rfc');
  assert.equal(d.meta.toc, 'false');
  assert.equal(d.meta.theme, 'auto');
  assert.equal(d.meta.order, '3');
  assert.equal(d.blocks[0].line, 11);
});

test('unclosed front matter is a warning, not an exception', () => {
  const d = parse('---\ntitle: x\n');
  assert.ok(d.diagnostics.some((x) => x.message.includes('Front matter')));
});

test('paragraph callouts strip their label', () => {
  const b = one('Warning: this **deletes** data.');
  assert.equal(b.t, 'callout');
  if (b.t !== 'callout') return;
  assert.equal(b.kind, 'warning');
  assert.equal(b.blocks.length, 1);
  assert.equal(b.blocks[0].t === 'para' && inlineText(b.blocks[0].c), 'this deletes data.');
  for (const k of ['Note', 'Tip', 'Important', 'Danger', 'Decision']) {
    const c = one(`${k}: x`);
    assert.equal(c.t === 'callout' && c.kind, k.toLowerCase());
  }
  assert.equal(one('**Tip:** bold label').t, 'callout');
  assert.equal(one('Notes: not a callout').t, 'para');
  assert.equal(one('note: lowercase is prose').t, 'para');
});

test('quote callouts: multi-paragraph, GitHub form, plain quotes', () => {
  const b = one('> Decision: we use Postgres.\n> Because it is boring.\n>\n> Second paragraph.');
  assert.equal(b.t, 'callout');
  if (b.t !== 'callout') return;
  assert.equal(b.kind, 'decision');
  assert.equal(b.blocks.length, 2);
  assert.equal(b.blocks[0].t === 'para' && inlineText(b.blocks[0].c), 'we use Postgres. Because it is boring.');
  assert.equal(b.blocks[1].line, 4);

  const label = one('> Note:\n> Body only.');
  assert.ok(label.t === 'callout' && label.blocks.length === 1);

  const gh = one('> [!CAUTION]\n> Careful.');
  assert.ok(gh.t === 'callout' && gh.kind === 'danger');

  const q = one('> just\n> a quote\n>\n> - with a list');
  assert.equal(q.t, 'quote');
  if (q.t !== 'quote') return;
  assert.deepEqual(q.blocks.map((x) => x.t), ['para', 'list']);
});

test('nested lists by indentation, continuation lines, loose items', () => {
  const b = one(`- one
  continued
  - one.a
  - one.b
    1. deep
- two

- three`);
  assert.equal(b.t, 'list');
  if (b.t !== 'list') return;
  assert.equal(b.items.length, 3);
  assert.equal(inlineText(b.items[0].c), 'one continued');
  const sub = b.items[0].sub[0];
  assert.ok(sub.t === 'list' && !sub.ordered && sub.items.length === 2);
  if (sub.t !== 'list') return;
  const deep = sub.items[1].sub[0];
  assert.ok(deep.t === 'list' && deep.ordered && inlineText(deep.items[0].c) === 'deep');
  assert.equal(inlineText(b.items[2].c), 'three');
  assert.deepEqual(b.items[1].sub, []);
});

test('ordered lists keep their start number and do not merge with bullets', () => {
  const b = blocks('3. c\n4. d\n- e');
  assert.equal(b.length, 2);
  assert.ok(b[0].t === 'list' && b[0].ordered && b[0].start === 3 && b[0].items.length === 2);
});

test('task items', () => {
  const b = one('- [ ] todo\n- [x] done\n- [X] also done\n- plain');
  assert.ok(b.t === 'list');
  if (b.t !== 'list') return;
  assert.deepEqual(b.items.map((x) => x.task), [false, true, true, null]);
  assert.equal(inlineText(b.items[0].c), 'todo');
});

test('a list item can hold a paragraph and a code block', () => {
  const b = one('1. Install:\n\n   ```sh\n   npm i\n   ```\n2. Run');
  assert.ok(b.t === 'list' && b.items.length === 2);
  if (b.t !== 'list') return;
  const code = b.items[0].sub[0];
  assert.ok(code.t === 'code' && code.lang === 'sh' && code.v === 'npm i');
});

test('definition lists', () => {
  const b = blocks(`Intro paragraph.

World
: A diagram between \`:::\` fences.
: Also a noun.

Node
: A box in a world,
  wrapped onto two lines.

After.`);
  assert.deepEqual(b.map((x) => x.t), ['para', 'deflist', 'para']);
  const dl = b[1];
  if (dl.t !== 'deflist') return;
  assert.equal(dl.items.length, 2);
  assert.equal(inlineText(dl.items[0].term), 'World');
  assert.equal(dl.items[0].defs.length, 2);
  assert.equal(inlineText(dl.items[1].defs[0]), 'A box in a world, wrapped onto two lines.');
  assert.equal(dl.line, 3);
});

test('a paragraph line before a term stays a paragraph', () => {
  const b = blocks('Some prose\nTerm\n: def');
  assert.deepEqual(b.map((x) => x.t), ['para', 'deflist']);
});

test('images: inline, and image-only paragraphs become figures', () => {
  const c = parseInline('see ![a cat](cat.png "The cat") here');
  assert.deepEqual(c[1], { t: 'image', src: 'cat.png', alt: 'a cat', title: 'The cat' });
  const f = one('![Overview of the system](img/overview.png)');
  assert.ok(f.t === 'figure' && f.src === 'img/overview.png' && inlineText(f.caption) === 'Overview of the system');
  const t = one('![alt](x.svg "A *title*")');
  assert.ok(t.t === 'figure' && t.caption[1].t === 'em');
  assert.equal(one('![x](y.png) and text').t, 'para');
});

const WORLD = `::: Relay {id: relay}
system data
  store postgres
:::
`;

test('embedded views', () => {
  const d = parse(`${WORLD}
![[data.postgres]]

![[relay/data|The data tier]] {height: 30}

![[relay/]]
`);
  assert.deepEqual(d.diagnostics, []);
  const v = d.blocks.filter((b) => b.t === 'view');
  assert.equal(v.length, 3);
  assert.deepEqual(v[0], { t: 'view', world: null, path: 'data.postgres', caption: null, attrs: {}, line: 6 });
  assert.deepEqual(v[1], { t: 'view', world: 'relay', path: 'data', caption: 'The data tier', attrs: { height: '30' }, line: 8 });
  assert.ok(v[2].t === 'view' && v[2].world === 'relay' && v[2].path === '');
});

test('embedded views report unknown worlds and nodes', () => {
  const d = parse(`${WORLD}
![[nope/data]]

![[missing]]

> Note: inside a callout
>
> ![[also.missing]]
`);
  const msgs = d.diagnostics.map((x) => `${x.line}:${x.message}`);
  assert.equal(msgs.length, 3, msgs.join('\n'));
  assert.ok(msgs[0].startsWith('6:') && msgs[0].includes('unknown world "nope"'));
  assert.ok(msgs[1].startsWith('8:') && msgs[1].includes('"missing"'));
  assert.ok(msgs[2].includes('"also.missing"'));
  assert.ok(parse('![[x]]').diagnostics[0].message.includes('no world'));
});

test('a view in a paragraph with other text is a ref inside prose, not a view', () => {
  const b = one('see ![[relay/data]] here');
  assert.equal(b.t, 'para');
});

test('inline: strikethrough', () => {
  const c = parseInline('a ~~old **bold**~~ b ~~ not ~~');
  assert.equal(c[1].t, 'strike');
  assert.equal(inlineText(c), 'a old bold b ~~ not ~~');
});

test('inline: bare URLs become links, trailing punctuation excluded', () => {
  const c = parseInline('Go to https://example.com/a_b?x=1. Or (https://en.wikipedia.org/wiki/Foo_(bar)).');
  const links = c.filter((x) => x.t === 'link');
  assert.equal(links.length, 2);
  assert.ok(links[0].t === 'link' && links[0].href === 'https://example.com/a_b?x=1');
  assert.ok(links[1].t === 'link' && links[1].href === 'https://en.wikipedia.org/wiki/Foo_(bar)');
  assert.equal(inlineText(c), 'Go to https://example.com/a_b?x=1. Or (https://en.wikipedia.org/wiki/Foo_(bar)).');
});

test('inline: autolinks leave link text, code spans and words alone', () => {
  const c = parseInline('[https://a.b](https://a.b) `https://c.d` xhttps://e.f');
  assert.deepEqual(c.map((x) => x.t), ['link', 'text', 'code', 'text']);
  assert.ok(c[0].t === 'link' && c[0].c.length === 1 && c[0].c[0].t === 'text');
  assert.equal(parseInline(' xhttps://e.f').length, 1);
});

test('code fences take an optional caption', () => {
  const b = one('```ts src/main.ts\nconst a = 1;\n```');
  assert.ok(b.t === 'code' && b.lang === 'ts' && b.title === 'src/main.ts' && b.v === 'const a = 1;');
  const n = one('```\nplain\n```');
  assert.ok(n.t === 'code' && n.lang === '' && n.title === null);
  const q = one('``` yaml "docker compose.yml"\na: 1\n```');
  assert.ok(q.t === 'code' && q.title === 'docker compose.yml');
});

test('unclosed code fence is a warning and keeps the rest as code', () => {
  const d = parse('```js\nlet x');
  assert.equal(d.diagnostics[0].severity, 'warning');
  assert.ok(d.blocks[0].t === 'code' && d.blocks[0].v === 'let x');
});

test('heading ids stay unique across nested blocks; closing hashes are dropped', () => {
  const b = blocks('## Setup ##\n\n> ## Setup\n\n## Setup');
  const ids = b.flatMap((x) => (x.t === 'heading' ? [x.id] : x.t === 'quote' ? x.blocks.flatMap((y) => (y.t === 'heading' ? [y.id] : [])) : []));
  assert.deepEqual(ids, ['setup', 'setup-2', 'setup-3']);
});

test('table cells can contain escaped pipes', () => {
  const b = one('| a | b |\n|---|---|\n| x \\| y | z |');
  assert.ok(b.t === 'table' && b.rows[0].length === 2 && inlineText(b.rows[0][0]) === 'x | y');
});

test('the parser never throws on hostile input', () => {
  const junk = ['', '+++', '+++ x\n++++', '[^', '[^]: x', '[]: x', '[a]: ', '|-|\n|-|', '---\n---', '===', 'x\n===', '\\', 'a\\\n', '<', '<@>', '==', '***', '> > >', '{#}', '## {#x}', '>', '> [!NOTE]', '- ', '-', '1.', '- [ ]', ': x', '![[', '![[|]]', '![](', '~~', 'https://', '```', ':::', '|', '|-|', '  - a\n- b\n    - c\n  - d', '\t- a\n\t\t- b'];
  for (const s of junk) assert.doesNotThrow(() => parse(s), s);
  for (let k = 0; k < 200; k++) {
    let s = '';
    for (let n = 0; n < 60; n++) s += '-> :[]!()~`*_#|\n x1 +=^<{}\\'[Math.floor(Math.random() * 26)];
    assert.doesNotThrow(() => parse(s), JSON.stringify(s));
  }
});

test('the guide example parses without diagnostics', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../../../examples/guide.scope', import.meta.url), 'utf8');
  const d = parse(src);
  assert.deepEqual(d.diagnostics, []);
  const kinds = new Set<string>();
  const walk = (bs: Block[]) => {
    for (const b of bs) {
      kinds.add(b.t);
      if (b.t === 'quote' || b.t === 'callout' || b.t === 'details') walk(b.blocks);
      if (b.t === 'list') for (const it of b.items) walk(it.sub);
    }
  };
  walk(d.blocks);
  for (const k of ['heading', 'para', 'list', 'deflist', 'callout', 'code', 'table', 'view', 'world', 'details', 'footnotes']) assert.ok(kinds.has(k), k);
  assert.ok(d.worlds.some((w) => w.attrs.hidden === 'true'));
});

test('inline: multi-backtick code spans', () => {
  assert.deepEqual(parseInline('a ```` ```ts x ```` b'), [
    { t: 'text', v: 'a ' },
    { t: 'code', v: '```ts x' },
    { t: 'text', v: ' b' },
  ]);
  assert.deepEqual(parseInline('``a`b``'), [{ t: 'code', v: 'a`b' }]);
  assert.deepEqual(parseInline('a `` b'), [{ t: 'text', v: 'a `` b' }]);
});

// ---------------------------------------------------------------- v0.3: more Markdown

test('setext headings; --- after a blank line is still a rule; front matter still works', () => {
  const d = parse('---\ntitle: x\n---\nTitle\n=====\n\nSub *part*\n---\n\ntext\n\n---\n\nmore');
  assert.deepEqual(d.meta, { title: 'x' });
  const b = d.blocks;
  assert.ok(b[0].t === 'heading' && b[0].level === 1 && b[0].id === 'title' && b[0].line === 4);
  assert.ok(b[1].t === 'heading' && b[1].level === 2 && inlineText(b[1].c) === 'Sub part');
  assert.deepEqual(b.map((x) => x.t), ['heading', 'heading', 'para', 'rule', 'para']);
  // a multi-line paragraph becomes one heading
  const h = one('one\ntwo\n===');
  assert.ok(h.t === 'heading' && inlineText(h.c) === 'one two');
  // *** and ___ still interrupt a paragraph as rules
  assert.deepEqual(blocks('text\n***').map((x) => x.t), ['para', 'rule']);
});

test('custom heading ids', () => {
  const b = blocks('## Getting started {#start}\n## Again ## {#again}\nSetext {#set}\n---\n## Dup {#start}');
  assert.deepEqual(b.map((x) => (x.t === 'heading' ? [x.id, inlineText(x.c)] : null)), [
    ['start', 'Getting started'],
    ['again', 'Again'],
    ['set', 'Setext'],
    ['start-2', 'Dup'],
  ]);
  assert.ok(parse('## A {#x}\n## B {#x}').diagnostics.some((d) => d.message.includes('"x"')));
});

test('reference-style links and images; definitions are never rendered', () => {
  const b = blocks('See [the docs][d], [d], [D][] and ![logo][img].\n\n[d]: https://x.y/docs "The docs"\n[img]: <logo 1.png>\n[unused]: /nowhere');
  assert.equal(b.length, 1);
  assert.ok(b[0].t === 'para');
  const links = b[0].c.filter((x) => x.t === 'link');
  assert.equal(links.length, 3);
  for (const l of links) assert.ok(l.t === 'link' && l.href === 'https://x.y/docs' && l.title === 'The docs');
  const img = b[0].c.find((x) => x.t === 'image');
  assert.ok(img?.t === 'image' && img.src === 'logo 1.png' && img.alt === 'logo');
  // undefined labels stay literal text; definitions inside code are not definitions
  assert.equal(inlineText((one('[nope] and [x][nope]') as any).c), '[nope] and [x][nope]');
  const c = blocks('```\n[d]: https://a\n```\n[d]');
  assert.ok(c[0].t === 'code' && c[0].v === '[d]: https://a');
  assert.ok(c[1].t === 'para' && c[1].c[0].t === 'text');
});

test('inline links take titles and angle-bracket destinations', () => {
  assert.deepEqual(parseInline('[a](b "t")'), [{ t: 'link', href: 'b', c: [{ t: 'text', v: 'a' }], title: 't' }]);
  assert.deepEqual(parseInline('[a](<b c>)'), [{ t: 'link', href: 'b c', c: [{ t: 'text', v: 'a' }] }]);
  assert.deepEqual(parseInline('[a](f(x))'), [{ t: 'link', href: 'f(x)', c: [{ t: 'text', v: 'a' }] }]);
});

test('angle-bracket autolinks', () => {
  assert.deepEqual(parseInline('<https://a.b/c?d=1>'), [{ t: 'link', href: 'https://a.b/c?d=1', c: [{ t: 'text', v: 'https://a.b/c?d=1' }] }]);
  assert.deepEqual(parseInline('<me@x.io>'), [{ t: 'link', href: 'mailto:me@x.io', c: [{ t: 'text', v: 'me@x.io' }] }]);
  assert.deepEqual(parseInline('a < b > c'), [{ t: 'text', v: 'a < b > c' }]);
  assert.deepEqual(parseInline('<javascript:alert(1)>'), [{ t: 'text', v: '<javascript:alert(1)>' }]);
});

test('hard line breaks: two trailing spaces or a trailing backslash', () => {
  const p = one('a  \nb\\\nc\nd');
  assert.ok(p.t === 'para');
  assert.deepEqual(p.c, [{ t: 'text', v: 'a' }, { t: 'br' }, { t: 'text', v: 'b' }, { t: 'br' }, { t: 'text', v: 'c d' }]);
  const l = one('- one  \n  two');
  assert.ok(l.t === 'list' && l.items[0].c.some((x) => x.t === 'br'));
});

test('footnotes are numbered by first reference and collected at the end', () => {
  const d = parse('B[^b] then A[^a], B again[^b].\n\n[^a]: Note A.\n[^b]: Note B,\n    continued.\n\n    Second paragraph.\n[^z]: Unused.');
  const p = d.blocks[0];
  assert.ok(p.t === 'para');
  assert.deepEqual(p.c.filter((x) => x.t === 'fnref'), [
    { t: 'fnref', id: 'b', n: 1 },
    { t: 'fnref', id: 'a', n: 2 },
    { t: 'fnref', id: 'b', n: 1 },
  ]);
  const f = d.blocks[d.blocks.length - 1];
  assert.ok(f.t === 'footnotes');
  assert.deepEqual(f.items.map((x) => [x.id, x.n, x.blocks.length]), [['b', 1, 2], ['a', 2, 1]]);
  assert.equal(d.blocks.length, 2);
  assert.ok(d.diagnostics.some((x) => x.message.includes('[^z]') && x.severity === 'warning'));
  // an undefined footnote reference stays text
  assert.deepEqual(parse('x[^nope]').blocks[0], { t: 'para', c: [{ t: 'text', v: 'x[^nope]' }], line: 1 });
});

test('==highlight== and ***bold italic***', () => {
  assert.deepEqual(parseInline('==hi== ***both***'), [
    { t: 'mark', c: [{ t: 'text', v: 'hi' }] },
    { t: 'text', v: ' ' },
    { t: 'strong', c: [{ t: 'em', c: [{ t: 'text', v: 'both' }] }] },
  ]);
  assert.deepEqual(parseInline('a == b, x === y'), [{ t: 'text', v: 'a == b, x === y' }]);
  assert.deepEqual(parseInline('*a **b***'), [{ t: 'em', c: [{ t: 'text', v: 'a ' }, { t: 'strong', c: [{ t: 'text', v: 'b' }] }] }]);
  assert.deepEqual(parseInline('***x** y*'), [{ t: 'em', c: [{ t: 'strong', c: [{ t: 'text', v: 'x' }] }, { t: 'text', v: ' y' }] }]);
  assert.deepEqual(parseInline('snake_case_name'), [{ t: 'text', v: 'snake_case_name' }]);
});

test('collapsible sections hold full blocks and nest with longer fences', () => {
  const b = blocks('+++ Why *this* way\nText.\n\n- a\n\n```\n+++\n```\n++++ Inner\nx\n++++\n+++\nafter');
  assert.deepEqual(b.map((x) => x.t), ['details', 'para']);
  const d = b[0];
  assert.ok(d.t === 'details' && inlineText(d.summary) === 'Why this way');
  assert.deepEqual(d.blocks.map((x) => x.t), ['para', 'list', 'code', 'details']);
  const u = parse('+++\nnever closed');
  assert.ok(u.blocks[0].t === 'details' && inlineText(u.blocks[0].summary) === 'Details');
  assert.ok(u.diagnostics.some((x) => x.message.includes('not closed')));
});

test('nested blockquotes', () => {
  const q = one('> a\n>> b\n> > c\n> d');
  assert.ok(q.t === 'quote');
  assert.deepEqual(q.blocks.map((x) => x.t), ['para', 'quote', 'para']);
  const inner = q.blocks[1];
  assert.ok(inner.t === 'quote' && inner.blocks.length === 1 && inlineText((inner.blocks[0] as any).c) === 'b c');
});

test('escapes: ASCII punctuation only, at block and inline level', () => {
  assert.deepEqual(parseInline('\\*no\\* \\[x] C:\\Users \\==m=='), [{ t: 'text', v: '*no* [x] C:\\Users ==m==' }]);
  assert.deepEqual(blocks('\\# not a heading\n\n\\- not a list\n\n1\\. not a list\n\n\\> not a quote\n\n\\+++ not a section').map((x) => x.t), [
    'para', 'para', 'para', 'para', 'para',
  ]);
  const p = blocks('\\[^1]\n\n[^1]: x')[0];
  assert.ok(p.t === 'para' && inlineText(p.c) === '[^1]');
});

test('tables: alignment, header-only, ragged rows, caption, no leading pipe', () => {
  const t = blocks('| a | b | c |\n|:--|--:|:-:|\n| 1 | 2 |\n| 1 | 2 | 3 | 4 |\n\nTable: Totals *by* column\n\nafter');
  assert.deepEqual(t.map((x) => x.t), ['table', 'para']);
  const b = t[0];
  assert.ok(b.t === 'table');
  assert.deepEqual(b.align, ['left', 'right', 'center']);
  assert.deepEqual(b.rows.map((r) => r.length), [3, 3]);
  assert.equal(inlineText(b.caption!), 'Totals by column');
  const h = one('| only | head |\n|---|---|');
  assert.ok(h.t === 'table' && h.rows.length === 0 && h.caption === null && h.align.every((a) => a === null));
  const n = one('a | b\n--|--\n1 | 2');
  assert.ok(n.t === 'table' && n.rows.length === 1);
  // a delimiter row must match the header's column count
  assert.deepEqual(blocks('| a | b |\n|---|').map((x) => x.t), ['para']);
  // refs and formatting keep working in cells
  const r = one('| x |\n|---|\n| [[a.b]] **c** |');
  assert.ok(r.t === 'table' && r.rows[0][0][0].t === 'ref' && r.rows[0][0][2].t === 'strong');
});

test('hidden worlds: kept in the model, warned about when no view shows them', () => {
  const lone = parse('::: Parts {hidden: true}\na\n:::\n');
  assert.equal(lone.worlds.length, 1);
  assert.ok(lone.diagnostics.some((d) => d.severity === 'warning' && d.message.includes('hidden')));
  const shown = parse('::: Parts {hidden: true}\na\n:::\n\n![[a]]\n');
  assert.deepEqual(shown.diagnostics, []);
  const byId = parse('::: Parts {id: p, hidden: true}\na\n:::\n\n::: Other\nb\n:::\n\n+++ More\n![[p/a]]\n+++\n');
  assert.deepEqual(byId.diagnostics, []);
});
