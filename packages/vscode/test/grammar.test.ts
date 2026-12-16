import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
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
