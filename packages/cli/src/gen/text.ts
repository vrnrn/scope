// Text helpers shared by the extractors and the emitter: ids, doc summaries, type abbreviation.

/** Turn any name into a valid Scope id (`[A-Za-z_$][A-Za-z0-9_$-]*`), e.g. `jwt.ts` → `jwt_ts`. */
function toId(name: string): string {
  let id = name.replace(/[^A-Za-z0-9_$]+/g, '_');
  if (!id || /^[0-9]/.test(id)) id = '_' + id;
  return id;
}

/** Hands out ids unique within one parent. */
export class IdScope {
  private used = new Set<string>();
  take(name: string): string {
    const base = toId(name);
    let id = base;
    for (let k = 2; this.used.has(id); k++) id = `${base}_${k}`;
    this.used.add(id);
    return id;
  }
}

const SENTENCE_END = /(?<=[.!?])\s+(?=[A-Z0-9`"'(\[*_])/;
const DIRECTIVE = /^(eslint|@ts-|prettier-|istanbul|tslint|jshint|global |#region|#endregion|region|endregion|noinspection|type:\s*ignore|pylint|noqa|nolint|cspell)/i;

/**
 * Reduce a doc comment (already stripped of comment syntax) to its first sentence or two:
 * first paragraph only, tags and markup noise removed, at most `max` characters.
 */
export function summarize(raw: string | null | undefined, max = 220): string | null {
  if (!raw) return null;
  const lines: string[] = [];
  for (const l of raw.replace(/\r\n?/g, '\n').split('\n')) {
    const t = l.trim();
    if (!t) {
      if (lines.length) break; // first paragraph only
      continue;
    }
    if (/^[@:]\w+/.test(t) || /^(Args|Arguments|Parameters|Returns|Raises|Yields|Examples?|Note|See also|Usage|Attributes|Params)\s*:?\s*$/i.test(t)) break;
    if (/^[-=~]{3,}$/.test(t)) break; // numpy-style section underline
    if (!lines.length && DIRECTIVE.test(t)) return null;
    lines.push(t);
  }
  let text = lines
    .join(' ')
    .replace(/\{@(?:link|linkcode|linkplain)\s+([^}|\s]+)(?:[\s|]+([^}]*))?\}/g, (_, a: string, b?: string) => b || a)
    .replace(/\[\[/g, '\\[\\[')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text || /^(copyright|license|\(c\)|spdx-)/i.test(text)) return null;
  const parts = text.split(SENTENCE_END);
  let out = parts[0];
  if (parts.length > 1 && out.length + parts[1].length + 1 <= max) out += ' ' + parts[1];
  text = out;
  if (text.length > max) {
    const cut = text.lastIndexOf(' ', max - 1);
    text = text.slice(0, cut > max / 2 ? cut : max - 1).replace(/[,;:\s]+$/, '') + '…';
  }
  return balanceBackticks(text);
}

/** An odd number of backticks would turn the rest of a note into code. */
function balanceBackticks(s: string): string {
  return (s.match(/`/g)?.length ?? 0) % 2 ? s.replace(/`([^`]*)$/, '$1') : s;
}

/** Split a note into `>`-ready lines of at most `width` characters. */
export function noteLines(text: string, width = 88): string[] {
  const out: string[] = [];
  let cur = '';
  for (const w of text.split(' ')) {
    if (cur && cur.length + 1 + w.length > width) {
      out.push(cur);
      cur = w;
    } else cur = cur ? `${cur} ${w}` : w;
  }
  if (cur) out.push(cur);
  return out;
}

/** Labels are `"…"`; inner quotes and backslashes are escaped (SPEC §2.1). */
export function label(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]+/g, ' ');
}

const collapseAll = (s: string, re: RegExp, to: string) => {
  for (let prev = ''; prev !== s; ) {
    prev = s;
    s = s.replace(re, to);
  }
  return s;
};

/**
 * Shorten a type for display: whitespace collapsed, object literals → `{…}`,
 * long generic arguments → `<…>`, and finally a hard cut that keeps brackets balanced.
 */
export function abbrevType(t: string, max = 32): string {
  let s = t.replace(/\s+/g, ' ').replace(/"/g, "'").replace(/[;,]\s*}/g, ' }').trim();
  if (s.length <= max && !/[{}]/.test(s.replace(/\{…\}/g, ''))) return s;
  s = collapseAll(s, /\{[^{}]*\}/g, '{…}').replace(/\{…\}/g, '\u0000').replace(/\{|\}/g, '').replace(/\u0000/g, '{…}');
  if (s.length > max) s = collapseAll(s, /<[^<>]*[^<>…][^<>]*>/g, '<…>');
  if (s.length > max) s = collapseAll(s, /\(([^()]*[^()…][^()]*)\)/g, '(…)');
  if (s.length > max) s = s.split(/\s*\|\s*/).length > 2 ? s.split(/\s*\|\s*/).slice(0, 2).join(' | ') + ' | …' : s;
  if (s.length > max) {
    const head = /^[\w$.]+(<…>|\(…\)|\[\])?/.exec(s)?.[0];
    s = head && head.length < s.length ? head + '…' : s;
  }
  return s;
}

/** Return types: balanced brackets are fine (SPEC §2.1); `"`, `#` and `@` would end the type. */
export function abbrevReturn(t: string, max = 32): string {
  return abbrevType(t, max).replace(/[#@]/g, '').trim();
}

export type Param = { name: string; type: string | null; optional?: boolean };

/** Build `(a: T, b?: U)` and keep it short: types abbreviated, then dropped, then params elided. */
export function formatParams(params: Param[], max = 72): string {
  const render = (typeMax: number | null, count: number) => {
    const parts = params.slice(0, count).map((p) => {
      const n = shortName(p.name) + (p.optional ? '?' : '');
      if (typeMax === null || !p.type) return n;
      return `${n}: ${abbrevType(p.type, typeMax)}`;
    });
    if (count < params.length) parts.push('…');
    return `(${safeParens(parts.join(', '))})`;
  };
  for (const tm of [28, 16]) {
    const s = render(tm, params.length);
    if (s.length <= max) return s;
  }
  for (let c = params.length; c > 0; c--) {
    const s = render(null, c);
    if (s.length <= max) return s;
  }
  return '(…)';
}

/** Destructuring patterns (`{ a, b }`, `(x, y)`) become `{…}` / `(…)`. */
function shortName(name: string): string {
  const n = name.replace(/\s+/g, ' ').trim();
  const open = /^[^{([]*([{([])/.exec(n);
  if (!open || n.length <= 16) return n;
  return n.slice(0, open[0].length) + '…' + { '{': '}', '(': ')', '[': ']' }[open[1]];
}

/** Make sure the parameter text has balanced parentheses (the parser requires it). */
function safeParens(s: string): string {
  let d = 0;
  for (const c of s) {
    if (c === '(') d++;
    else if (c === ')' && --d < 0) return s.replace(/[()]/g, '');
  }
  return d ? s.replace(/[()]/g, '') : s;
}
