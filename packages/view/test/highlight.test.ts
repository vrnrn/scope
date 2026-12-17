import { test } from 'node:test';
import assert from 'node:assert/strict';
import { highlight, canHighlight, type Token } from '../src/highlight.ts';

const cls = (toks: Token[], c: string) => toks.filter((t) => t.c === c).map((t) => t.v.trim());
const roundtrip = (code: string, lang: string) => assert.equal(highlight(code, lang).map((t) => t.v).join(''), code, lang);

const SAMPLES: Record<string, string> = {
  ts: `// a comment\nexport async function load(id: string): Promise<User> {\n  const n = 0x1f + 2.5e3; /* block */\n  return fetch(\`/u/\${id}\`, { cache: 'no-store' });\n}`,
  json: `{ "name": "scope", "n": 12, "ok": true, "x": null }`,
  python: `@dataclass\ndef run(x: int) -> str:\n    """Doc\n    string"""\n    return f"{x}" if x else None  # done`,
  go: 'func (s *Server) Handle(w http.ResponseWriter) error {\n\treturn nil // ok\n}',
  rust: "#[derive(Debug)]\nfn main<'a>(x: &'a str) -> Option<u32> { println!(\"hi\"); let c = 'c'; None }",
  sh: '$ npm install --save-dev esbuild # comment\nexport PATH="$HOME/bin:$PATH"\nif [ -f x ]; then echo ${A}; fi',
  yaml: 'name: scope\n# comment\nitems:\n  - id: 1\n    ok: true\n    "quoted key": "v"\nanchor: &a\n',
  sql: "SELECT id, count(*) FROM users WHERE name = 'x' -- why\nORDER BY id DESC;",
  scope: '::: Relay {id: relay}\nservice gateway "API" #edge\n  > Terminates TLS.\n  -> runtime "plans"\n// comment\ntour t "Walk"\n  user  Starts here, see [[gateway]].',
};

test('every highlighted language round-trips its source exactly', () => {
  for (const [lang, code] of Object.entries(SAMPLES)) roundtrip(code, lang);
  roundtrip('anything at all', 'cobol');
  roundtrip('', 'ts');
  roundtrip('"unterminated\nnext line', 'ts');
  roundtrip('/* unterminated', 'go');
});

test('unknown languages are one plain token', () => {
  assert.deepEqual(highlight('x = 1', 'cobol'), [{ v: 'x = 1', c: null }]);
  assert.equal(canHighlight('TS'), true);
  assert.equal(canHighlight('cobol'), false);
});

test('ts/js', () => {
  const t = highlight(SAMPLES.ts, 'ts');
  assert.deepEqual(cls(t, 'com'), ['// a comment', '/* block */']);
  assert.ok(cls(t, 'kw').includes('export') && cls(t, 'kw').includes('return'));
  assert.ok(cls(t, 'fn').includes('load') && cls(t, 'fn').includes('fetch'));
  assert.ok(cls(t, 'type').includes('Promise') && cls(t, 'type').includes('string'));
  assert.deepEqual(cls(t, 'num'), ['0x1f', '2.5e3']);
  assert.ok(cls(t, 'str').includes("'no-store'"));
});

test('json keys and values', () => {
  const t = highlight(SAMPLES.json, 'json');
  assert.deepEqual(cls(t, 'key'), ['"name"', '"n"', '"ok"', '"x"']);
  assert.deepEqual(cls(t, 'str'), ['"scope"']);
  assert.deepEqual(cls(t, 'lit'), ['true', 'null']);
});

test('python', () => {
  const t = highlight(SAMPLES.python, 'python');
  assert.deepEqual(cls(t, 'meta'), ['@dataclass']);
  assert.ok(cls(t, 'str').some((s) => s.startsWith('"""Doc')));
  assert.ok(cls(t, 'str').some((s) => s.startsWith('f"')));
  assert.deepEqual(cls(t, 'com'), ['# done']);
});

test('go and rust', () => {
  const g = highlight(SAMPLES.go, 'go');
  assert.ok(cls(g, 'kw').includes('func') && cls(g, 'lit').includes('nil') && cls(g, 'type').includes('error'));
  const r = highlight(SAMPLES.rust, 'rust');
  assert.deepEqual(cls(r, 'meta'), ['#[derive(Debug)]']);
  assert.ok(cls(r, 'fn').includes('println!'));
  assert.ok(cls(r, 'type').includes("'a"));
  assert.ok(cls(r, 'str').includes("'c'"));
});

test('shell', () => {
  const t = highlight(SAMPLES.sh, 'sh');
  assert.deepEqual(cls(t, 'meta'), ['$']);
  assert.ok(cls(t, 'fn').includes('npm'));
  assert.ok(cls(t, 'attr').includes('--save-dev'));
  assert.deepEqual(cls(t, 'com'), ['# comment']);
  assert.ok(cls(t, 'var').includes('${A}'));
  assert.ok(cls(t, 'kw').includes('then'));
});

test('yaml', () => {
  const t = highlight(SAMPLES.yaml, 'yaml');
  assert.deepEqual(cls(t, 'key'), ['name', 'items', 'id', 'ok', '"quoted key"', 'anchor']);
  assert.deepEqual(cls(t, 'com'), ['# comment']);
  assert.ok(cls(t, 'lit').includes('true'));
  assert.ok(cls(t, 'var').includes('&a'));
});

test('sql keywords are case-insensitive', () => {
  const t = highlight(SAMPLES.sql, 'sql');
  assert.ok(['SELECT', 'FROM', 'WHERE', 'ORDER', 'BY', 'DESC'].every((k) => cls(t, 'kw').includes(k)));
  assert.deepEqual(cls(t, 'com'), ['-- why']);
  assert.ok(cls(t, 'fn').includes('count'));
});

test('scope: kinds, notes, arrows, tags, attrs, comments, refs', () => {
  const t = highlight(SAMPLES.scope, 'scope');
  assert.deepEqual(cls(t, 'kw'), [':::', 'service', 'tour']);
  assert.deepEqual(cls(t, 'attr'), ['{id: relay}']);
  assert.deepEqual(cls(t, 'tag'), ['#edge']);
  assert.deepEqual(cls(t, 'note'), ['> Terminates TLS.']);
  assert.deepEqual(cls(t, 'op'), ['->']);
  assert.deepEqual(cls(t, 'com'), ['// comment']);
  assert.deepEqual(cls(t, 'fn'), ['[[gateway]]']);
  assert.ok(cls(t, 'str').includes('"API"'));
});

test('link and image URLs are sanitised', async () => {
  const { safeHref, safeSrc } = await import('../src/inline-html.ts');
  assert.equal(safeHref('javascript:alert(1)'), '#');
  assert.equal(safeHref(' JaVa\tscript:alert(1)'), '#');
  assert.equal(safeHref('data:text/html,x'), '#');
  assert.equal(safeHref('https://x.y/a'), 'https://x.y/a');
  assert.equal(safeHref('other.scope#intro'), 'other.scope#intro');
  assert.equal(safeHref('../docs/a.html'), '../docs/a.html');
  assert.equal(safeHref('mailto:a@b.c'), 'mailto:a@b.c');
  assert.equal(safeSrc('data:image/png;base64,AAAA'), 'data:image/png;base64,AAAA');
  assert.equal(safeSrc('data:image/svg+xml,<svg>'), '');
  assert.equal(safeSrc('img/a.png'), 'img/a.png');
});
