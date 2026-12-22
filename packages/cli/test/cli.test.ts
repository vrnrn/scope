import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parse } from '@scope/core';
import { checkFile } from '../src/check.ts';
import { renderHtml, scriptString } from '../src/html.ts';
import { expandMounts, sourceOf } from '../src/mount.ts';
import { serve } from '../src/serve.ts';

const MAIN = join(import.meta.dirname, '../src/main.ts');

function files(map: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'scope-cli-'));
  for (const [p, text] of Object.entries(map)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), text);
  }
  return dir;
}

const HOST = `---
title: Host
---
# Host

::: Platform
system shop
  service billing "Billing" @ ./billing.scope {color: green}
    > Charges customers.
    store ledger
  service web @ sub/web.scope
web -> billing.api.charge "pays"
:::
`;

const BILLING = `---
title: ignored
---
::: Billing internals
module api
  fn charge(amount: number): Receipt
    > Charges the card.
  fn refund()
	fn tabbed()
api.charge -> api.refund
style #hot { color: red }
kind lambda { color: orange }
lambda worker
tour money "Follow the money"
  api.charge   First we charge.
  api.refund   Then maybe refund.
:::
`;

test('mounts are inlined under the node, re-indented, with directives and tours hoisted', () => {
  const dir = files({ 'host.scope': HOST, 'billing.scope': BILLING, 'sub/web.scope': '::: Web\nui app\n:::\n' });
  try {
    const e = expandMounts(join(dir, 'host.scope'));
    assert.deepEqual(e.problems, []);
    assert.equal(e.files.length, 3);
    const doc = parse(sourceOf(e));
    assert.deepEqual(doc.diagnostics, []);
    const w = doc.worlds[0];
    const path = (p: string) => w.nodes.find((n) => n.path === p);
    const billing = path('shop.billing')!;
    assert.equal(billing.mount, null, 'the @ token is consumed');
    assert.equal(billing.attrs.color, 'green');
    assert.equal(billing.noteText, 'Charges customers.');
    assert.ok(path('shop.billing.ledger'), 'hand-written children are kept');
    assert.equal(path('shop.billing.api.charge')!.noteText, 'Charges the card.');
    assert.ok(path('shop.billing.api.refund.tabbed'), 'a tab counts as 4 spaces when re-indenting');
    assert.equal(path('shop.billing.worker')!.kind, 'lambda', 'kind declarations are hoisted');
    assert.ok(path('shop.web.app'), 'mount paths are relative to the including file');
    const edges = w.edges.map((x) => `${w.nodes[x.from].path}>${w.nodes[x.to].path}`);
    assert.ok(edges.includes('shop.billing.api.charge>shop.billing.api.refund'), 'mounted edges resolve inside the mount');
    assert.ok(edges.includes('shop.web>shop.billing.api.charge'));
    assert.deepEqual(
      w.tours[0].steps.map((s) => w.nodes[s.node].path),
      ['shop.billing.api.charge', 'shop.billing.api.refund'],
    );
    // every expanded line knows where it came from
    const charge = e.lines.find((l) => l.text.includes('fn charge'))!;
    assert.equal(charge.file, join(dir, 'billing.scope'));
    assert.equal(charge.line, 6);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('missing mounts and cycles are reported at the mounting line', () => {
  const dir = files({
    'a.scope': '::: A\nx @ ./b.scope\ny @ ./nope.scope\n:::\n',
    'b.scope': '::: B\nz @ ./a.scope\n:::\n',
  });
  try {
    const e = expandMounts(join(dir, 'a.scope'));
    const msgs = e.problems.map((p) => `${p.file.slice(dir.length + 1)}:${p.line} ${p.message}`);
    assert.equal(msgs.length, 2);
    assert.match(msgs[0], /^b\.scope:2 Mount cycle: .*a\.scope → .*b\.scope → .*a\.scope$/);
    assert.match(msgs[1], /^a\.scope:3 Cannot mount "\.\/nope\.scope"/);
    assert.deepEqual(parse(sourceOf(e)).diagnostics.filter((d) => d.severity === 'error'), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('check maps diagnostics back to the mounted file; the CLI prints file:line and exits 1', () => {
  const dir = files({ 'host.scope': '::: H\nsvc s @ ./m.scope\n:::\n', 'm.scope': '::: M\na\nb\na -> missing\n:::\n', 'ok.scope': '::: OK\na\n:::\n' });
  try {
    const reports = checkFile(join(dir, 'host.scope'));
    assert.equal(reports.length, 1);
    assert.equal(reports[0].file, join(dir, 'm.scope'));
    assert.equal(reports[0].line, 4);
    assert.match(reports[0].message, /Unknown reference "missing"/);

    const bad = spawnSync(process.execPath, [MAIN, 'check', 'host.scope', 'ok.scope'], { cwd: dir, encoding: 'utf8' });
    assert.equal(bad.status, 1);
    assert.equal(bad.stdout.trim(), 'm.scope:4: error: Unknown reference "missing"');
    assert.match(bad.stderr, /2 files checked: 1 error, 0 warnings/);
    const good = spawnSync(process.execPath, [MAIN, 'check', 'ok.scope'], { cwd: dir, encoding: 'utf8' });
    assert.equal(good.status, 0);
    const usage = spawnSync(process.execPath, [MAIN, 'frobnicate'], { cwd: dir, encoding: 'utf8' });
    assert.equal(usage.status, 2);
    assert.match(usage.stderr, /unknown command "frobnicate"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('build: standalone HTML with the source inlined safely', () => {
  const evil = `---
title: A <b>&</b> "doc"
---
# Doc

Text with </script><script>alert(1)</script> and <!-- comment --> and \u2028.

::: W
a "</SCRIPT>"
:::
`;
  const html = renderHtml(evil);
  assert.match(html, /<title>A &#60;b&#62;&#38;&#60;\/b&#62; &#34;doc&#34;<\/title>/);
  assert.equal(html.match(/<\/script/gi)!.length, 2, 'only the two real closing tags');
  assert.ok(!html.includes('<!-- comment'));
  const lit = /Scope\.render\(document\.getElementById\('scope-doc'\), ("(?:[^"\\]|\\.)*")\)/.exec(html)![1];
  assert.equal(JSON.parse(lit), evil, 'the source round-trips exactly');
  assert.equal(scriptString('</script>'), '"\\u003c/script>"');
  assert.match(html, /window\.Scope|globalThis/, 'the viewer is inlined');
  assert.ok(!/<script src=/.test(html), 'no external resources');

  const dir = files({ 'doc.scope': '::: W\nx @ ./part.scope\n:::\n', 'part.scope': '::: P\ny\n:::\n' });
  try {
    const r = spawnSync(process.execPath, [MAIN, 'build', 'doc.scope', '-o', 'out/doc.html'], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /wrote out\/doc\.html \(\d+ KB, 1 mounted file\)/);
    const out = readFileSync(join(dir, 'out/doc.html'), 'utf8');
    assert.match(out, /<title>doc<\/title>/);
    assert.ok(out.includes('x\\n  y'), 'mount was inlined before embedding');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('serve: pushes the new source over SSE when the document or a mount changes', async () => {
  const dir = files({ 'doc.scope': '# One\n\n::: W\nx @ ./part.scope\n:::\n', 'part.scope': '::: P\ny\n:::\n' });
  const s = await serve(join(dir, 'doc.scope'), { port: 0, host: '127.0.0.1', log: () => {} });
  try {
    const page = await (await fetch(s.url)).text();
    assert.match(page, /<title>One<\/title>/);
    assert.match(page, /new EventSource\('\/__scope\/events'\)/);
    assert.match(page, /view\.update\(m\.src\)/);

    const res = await fetch(new URL('/__scope/events', s.url));
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
    const next = async (): Promise<{ src: string; title: string }> => {
      let buf = '';
      for (;;) {
        const { value } = await reader.read();
        buf += value;
        const m = /event: source\ndata: (.*)\n\n/.exec(buf);
        if (m) return JSON.parse(m[1]);
      }
    };
    await new Promise((r) => setTimeout(r, 100));
    writeFileSync(join(dir, 'part.scope'), '::: P\nz\n:::\n');
    const m1 = await next();
    assert.match(m1.src, /x\n {2}z/);
    writeFileSync(join(dir, 'doc.scope'), '# Two\n\n::: W\nx @ ./part.scope\n:::\n');
    const m2 = await next();
    assert.equal(m2.title, 'Two');
    await reader.cancel();
  } finally {
    await s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('check: missing source files once each, links into mounts resolve, shared problems print once', () => {
  const dir = files({
    'src/a.ts': '',
    'docs/index.scope': '# X\n\n::: W\ncode @ ./map.scope\n:::\n\n[[code.a]] and [[code.zz]] and [p](nope.scope)\n',
    'docs/map.scope': '::: M\na {src: "../src/a.ts:3"}\nb {src: "../src/gone.ts:1"}\nc {src: "../src/gone.ts:9:2"}\nd {src: "https://example.com/x"}\n:::\n',
  });
  try {
    const r = spawnSync(process.execPath, [MAIN, 'check', 'docs'], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, 'warnings do not fail CI');
    assert.deepEqual(r.stdout.trim().split('\n'), [
      'docs/index.scope:7: warning: Link [[code.zz]]: no node "code.zz" in world "w"',
      'docs/index.scope:7: warning: Link to a missing page "nope.scope"',
      'docs/map.scope:3: warning: Source file "../src/gone.ts" does not exist (2 nodes point to it)',
    ]);
    assert.match(r.stderr, /2 files checked: 0 errors, 3 warnings/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
