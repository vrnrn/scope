import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { KINDS, KIND_ALIASES } from '@scope/core';
import vsctm from 'vscode-textmate';
import oniguruma from 'vscode-oniguruma';

const require = createRequire(import.meta.url);
const grammarFile = (name: string) => new URL(`../syntaxes/${name}`, import.meta.url);

await oniguruma.loadWASM(readFileSync(require.resolve('vscode-oniguruma/release/onig.wasm')).buffer);

const GRAMMARS: Record<string, URL | string> = {
  'text.scope': grammarFile('scope.tmLanguage.json'),
  'markdown.scope.codeblock': grammarFile('scope.markdown.tmLanguage.json'),
  // Stand-in for VS Code's Markdown grammar: the injection only needs the scope name.
  'text.html.markdown': JSON.stringify({ scopeName: 'text.html.markdown', patterns: [] }),
};

const registry = new vsctm.Registry({
  onigLib: Promise.resolve({
    createOnigScanner: (sources) => new oniguruma.OnigScanner(sources),
    createOnigString: (s) => new oniguruma.OnigString(s),
  }),
  async loadGrammar(scopeName) {
    const src = GRAMMARS[scopeName];
    if (src === undefined) return null;
    return src instanceof URL
      ? vsctm.parseRawGrammar(readFileSync(src, 'utf8'), src.pathname)
      : vsctm.parseRawGrammar(src, `${scopeName}.json`);
  },
  getInjections: (scopeName) => (scopeName === 'text.html.markdown' ? ['markdown.scope.codeblock'] : undefined),
});

/** Tokenize and return `text → innermost scopes` for each token, keyed by line. */
async function tokenize(scopeName: string, src: string) {
  const grammar = await registry.loadGrammar(scopeName);
  assert.ok(grammar);
  let stack = vsctm.INITIAL;
  return src.split('\n').map((line) => {
    const r = grammar.tokenizeLine(line, stack);
    stack = r.ruleStack;
    return r.tokens.map((t) => ({ text: line.slice(t.startIndex, t.endIndex), scopes: t.scopes }));
  });
}

function scopeOf(lines: { text: string; scopes: string[] }[][], line: number, text: string): string[] {
  const tok = lines[line].find((t) => t.text === text);
  assert.ok(tok, `no token "${text}" on line ${line}: ${JSON.stringify(lines[line].map((t) => t.text))}`);
  return tok.scopes;
}

const has = (scopes: string[], name: string) => scopes.some((s) => s.startsWith(name));

const DOC = `---
title: Demo
---
# Heading with [[a.b|ref]]
Some **bold** and \`code\`.
::: Platform {id: p, height: 70}
// a comment
service api "API" #hot {color: #ff0000, open: true}
  > A note with [[api.x]].
  fn verify(token: string): Claims
  lambda thumbs
  -> db "reads"
api.x ~> db.y <-> z
style #hot { color: red }
kind lambda { shape: hex }
tour t "Tour"
  api.x   Caption *here*.
store db @ ./db.scope
:::
After.`;

test('scope grammar: prose and worlds', async () => {
  const t = await tokenize('text.scope', DOC);
  assert.ok(has(scopeOf(t, 1, 'title'), 'entity.name.tag.yaml'));
  assert.ok(has(scopeOf(t, 3, '#'), 'punctuation.definition.heading'));
  assert.ok(has(scopeOf(t, 3, 'a.b'), 'variable.other.reference'));
  assert.ok(has(scopeOf(t, 4, 'bold'), 'markup.bold'));
  assert.ok(has(scopeOf(t, 4, 'code'), 'markup.inline.raw'));
  assert.ok(has(scopeOf(t, 5, ':::'), 'punctuation.section.world.begin'));
  assert.ok(has(scopeOf(t, 5, 'Platform'), 'entity.name.section.world'));
  assert.ok(has(scopeOf(t, 5, 'height'), 'support.type.property-name'));
  assert.ok(has(scopeOf(t, 6, ' a comment'), 'comment.line.double-slash'));
  assert.ok(has(scopeOf(t, 7, 'service'), 'keyword.other.kind'));
  assert.ok(has(scopeOf(t, 7, 'api'), 'entity.name.tag.node'));
  assert.ok(has(scopeOf(t, 7, 'API'), 'string.quoted.double'));
  assert.ok(has(scopeOf(t, 7, 'hot'), 'entity.other.attribute-name.class.tag'));
  assert.ok(has(scopeOf(t, 7, '#ff0000'), 'constant.other.color'));
  assert.ok(has(scopeOf(t, 7, 'true'), 'constant.language.boolean'));
  assert.ok(has(scopeOf(t, 8, 'api.x'), 'variable.other.reference'));
  assert.ok(has(scopeOf(t, 8, 'A note with '), 'markup.quote.note'));
  assert.ok(has(scopeOf(t, 9, 'fn'), 'keyword.other.kind'));
  assert.ok(has(scopeOf(t, 9, 'token'), 'variable.parameter'));
  assert.ok(has(scopeOf(t, 9, 'string'), 'entity.name.type'));
  assert.ok(has(scopeOf(t, 9, 'Claims'), 'entity.name.type.return'));
  assert.ok(has(scopeOf(t, 10, 'lambda'), 'support.type.kind.custom'));
  assert.ok(has(scopeOf(t, 10, 'thumbs'), 'entity.name.tag.node'));
  assert.ok(has(scopeOf(t, 11, '->'), 'keyword.operator.arrow'));
  assert.ok(has(scopeOf(t, 11, 'db'), 'variable.other.reference'));
  assert.ok(has(scopeOf(t, 12, '~>'), 'keyword.operator.arrow'));
  assert.ok(has(scopeOf(t, 12, '<->'), 'keyword.operator.arrow'));
  assert.ok(has(scopeOf(t, 12, 'db.y'), 'variable.other.reference'));
  assert.ok(has(scopeOf(t, 13, 'style'), 'keyword.other.directive.style'));
  assert.ok(has(scopeOf(t, 14, 'kind'), 'keyword.other.directive.kind'));
  assert.ok(has(scopeOf(t, 14, 'lambda'), 'entity.name.type.kind'));
  assert.ok(has(scopeOf(t, 15, 'tour'), 'keyword.other.directive.tour'));
  assert.ok(has(scopeOf(t, 16, 'api.x'), 'variable.other.reference'));
  assert.ok(has(scopeOf(t, 16, 'here'), 'markup.italic'));
  assert.ok(has(scopeOf(t, 17, 'store'), 'keyword.other.kind'), 'tour ends at the next unindented line');
  assert.ok(has(scopeOf(t, 17, './db.scope'), 'markup.underline.link.mount'));
  assert.ok(has(scopeOf(t, 18, ':::'), 'punctuation.section.world.end'));
  assert.ok(!t[19].some((tok) => tok.scopes.some((s) => s.startsWith('meta.world'))), 'world closed');
});

test('markdown injection highlights ```scope fences, bare or full', async () => {
  const t = await tokenize(
    'text.html.markdown',
    ['```scope', 'service api', '  -> db', '```', 'text', '~~~ scope', '::: W', 'fn a()', ':::', '~~~'].join('\n'),
  );
  assert.ok(has(scopeOf(t, 0, 'scope'), 'fenced_code.block.language'));
  assert.ok(has(scopeOf(t, 1, 'service'), 'keyword.other.kind'), 'first content line');
  assert.ok(has(scopeOf(t, 2, '->'), 'keyword.operator.arrow'));
  assert.ok(t[4].every((tok) => !tok.scopes.some((s) => s.includes('scope'))), 'fence closed');
  assert.ok(has(scopeOf(t, 6, ':::'), 'punctuation.section.world.begin'));
  assert.ok(has(scopeOf(t, 7, 'fn'), 'keyword.other.kind'));
  assert.ok(has(scopeOf(t, 8, ':::'), 'punctuation.section.world.end'));
});

test('scope grammar: v0.2 document syntax', async () => {
  const src = [
    'Note: callouts start with a label.', // 0
    '> Warning: also in quotes', // 1
    '![[relay/data.pg|The database]] {height: 40}', // 2
    '- [ ] open task', // 3
    '- [x] done ~~struck~~ see https://example.com/a.', // 4
    'Term', // 5
    ': its definition', // 6
    '```ts src/a.ts', // 7
    'code', // 8
    '```', // 9
    '::: W', // 10
    'fn get(): T {status: planned, src: "src/a.ts:12", link: https://x.dev}', // 11
    'tour t', // 12
    '  a -> b  Caption', // 13
    ':::', // 14
    '![Logo](img/logo.png "The logo")', // 15
  ].join('\n');
  const t = await tokenize('text.scope', src);
  assert.ok(has(scopeOf(t, 0, 'Note'), 'markup.bold.callout'));
  assert.ok(has(scopeOf(t, 1, 'Warning'), 'keyword.other.callout'));
  assert.ok(has(scopeOf(t, 2, '![['), 'punctuation.definition.embedded-view.begin'));
  assert.ok(has(scopeOf(t, 2, 'relay'), 'entity.name.section.world'));
  assert.ok(has(scopeOf(t, 2, 'data.pg'), 'variable.other.reference'));
  assert.ok(has(scopeOf(t, 2, 'The database'), 'string.other.link.title'));
  assert.ok(has(scopeOf(t, 2, 'height'), 'support.type.property-name'));
  assert.ok(has(scopeOf(t, 3, '[ ]'), 'constant.language.checkbox'));
  assert.ok(has(scopeOf(t, 4, 'struck'), 'markup.strikethrough'));
  assert.ok(has(scopeOf(t, 4, 'https://example.com/a'), 'markup.underline.link.autolink'), 'trailing period is not part of the URL');
  assert.ok(has(scopeOf(t, 6, ':'), 'punctuation.definition.list.definition'));
  assert.ok(has(scopeOf(t, 7, 'src/a.ts'), 'string.unquoted.title.fenced_code'));
  assert.ok(has(scopeOf(t, 11, 'planned'), 'constant.language.status.planned'));
  assert.ok(has(scopeOf(t, 11, 'status'), 'support.type.property-name.status'));
  assert.ok(has(scopeOf(t, 11, 'src/a.ts:12'), 'markup.underline.link.src'));
  assert.ok(has(scopeOf(t, 11, 'https://x.dev'), 'markup.underline.link.link'));
  assert.ok(has(scopeOf(t, 13, '->'), 'keyword.operator.arrow'), 'a tour step that is an edge');
  assert.ok(has(scopeOf(t, 13, 'b'), 'variable.other.reference'));
  assert.ok(has(scopeOf(t, 13, '  Caption'), 'string.unquoted.caption'));
  assert.ok(has(scopeOf(t, 15, 'img/logo.png'), 'markup.underline.link.image'));
  assert.ok(has(scopeOf(t, 15, 'Logo'), 'string.other.link.description'));
});

test('scope grammar: setext, references, footnotes, mark, heading ids, collapsibles, tables, hidden worlds', async () => {
  const src = [
    'A setext title', // 0
    '==============', // 1
    '## Install {#setup}', // 2
    'See [the guide][guide] and [Guide][] and ==this== too.[^1]', // 3
    '[guide]: https://example.com/guide "The guide"', // 4
    '[^1]: A footnote with **bold**.', // 5
    '++++ More detail', // 6
    'Hidden *until* opened.', // 7 (a nested +++ … +++ would close at +++, the outer one at ++++)
    '++++', // 8
    'Table: Ports by service', // 9
    '| Service | Port |', // 10
    '| :--- | ---: |', // 11
    '| api \\| v2 | 8080 |', // 12
    '::: Internals {id: int, hidden: true}', // 13
    'a', // 14
    ':::', // 15
    'Mail <mailto:a@b.dev> now.', // 16
  ].join('\n');
  const t = await tokenize('text.scope', src);
  assert.ok(has(scopeOf(t, 1, '=============='), 'markup.heading.setext'));
  assert.ok(has(scopeOf(t, 2, 'Install'), 'entity.name.section'));
  assert.ok(has(scopeOf(t, 2, 'setup'), 'entity.name.tag.heading-id'));
  assert.ok(!scopeOf(t, 2, 'Install').some((s) => s.includes('heading-id')), 'the id is not part of the title');
  assert.ok(has(scopeOf(t, 3, 'the guide'), 'string.other.link.title'));
  assert.ok(has(scopeOf(t, 3, 'guide'), 'constant.other.reference.link'));
  assert.ok(has(scopeOf(t, 3, 'this'), 'markup.highlight'));
  assert.ok(has(scopeOf(t, 3, '1'), 'constant.other.reference.footnote'));
  assert.ok(has(scopeOf(t, 4, 'guide'), 'constant.other.reference.link'));
  assert.ok(has(scopeOf(t, 4, 'https://example.com/guide'), 'markup.underline.link'));
  assert.ok(has(scopeOf(t, 4, '"The guide"'), 'string.other.link.description.title'));
  assert.ok(has(scopeOf(t, 5, '[^'), 'meta.footnote.definition'));
  assert.ok(has(scopeOf(t, 5, 'bold'), 'markup.bold'));
  assert.ok(has(scopeOf(t, 6, '++++'), 'keyword.control.collapsible'));
  assert.ok(has(scopeOf(t, 6, 'More detail'), 'entity.name.section.collapsible'));
  assert.ok(has(scopeOf(t, 7, 'until'), 'markup.italic'), 'the body is document text');
  assert.ok(has(scopeOf(t, 8, '++++'), 'punctuation.section.collapsible.end'));
  assert.ok(!t[9].some((tok) => tok.scopes.some((s) => s.startsWith('meta.collapsible'))), 'section closed');
  assert.ok(has(scopeOf(t, 9, 'Table'), 'keyword.other.table-caption'));
  assert.ok(has(scopeOf(t, 9, 'Ports by service'), 'string.unquoted.caption.table'));
  assert.ok(has(scopeOf(t, 10, '|'), 'punctuation.separator.table.cell'));
  assert.ok(has(scopeOf(t, 11, '| :--- | ---: |'), 'meta.table.delimiter'));
  assert.ok(has(scopeOf(t, 12, '\\|'), 'constant.character.escape'));
  assert.ok(has(scopeOf(t, 13, 'hidden'), 'support.type.property-name.hidden'));
  assert.ok(has(scopeOf(t, 13, 'true'), 'constant.language.boolean'));
  assert.ok(has(scopeOf(t, 16, 'mailto:a@b.dev'), 'markup.underline.link.autolink'));
});

test('the grammar knows every kind and alias', () => {
  const words = /\(([\w|]*\|service\|[\w|]*)\)/.exec(readFileSync(grammarFile('scope.tmLanguage.json'), 'utf8'))![1];
  assert.deepEqual(words.split('|').sort(), [...Object.keys(KINDS), ...Object.keys(KIND_ALIASES)].sort());
});
