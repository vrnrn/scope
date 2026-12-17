import type { Inline } from './types.ts';

/** A link reference definition: `[id]: url "title"`. */
export type LinkDef = { href: string; title: string | null };

/** Document-wide context for inline parsing: link reference definitions and footnote ids. */
export type InlineEnv = { links: Map<string, LinkDef>; footnotes: Set<string> };

let env: InlineEnv | null = null;

/** Run `fn` with `e` as the inline context (used by `parse` so `[text][id]` and `[^id]` resolve). */
export function withInlineEnv<T>(e: InlineEnv, fn: () => T): T {
  const prev = env;
  env = e;
  try {
    return fn();
  } finally {
    env = prev;
  }
}

/** Reference labels match case-insensitively, with runs of whitespace collapsed. */
export function normalizeLabel(s: string): string {
  return s.trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Inline markup: **strong**, *em*, ***both***, ~~strike~~, ==mark==, `code`, [text](url "title"),
 * [text][id], [text][], [id], <https://autolink>, ![alt](src "title"), ![alt][id], [^footnote],
 * [[ref]], [[ref|text]], [[world/ref]], bare https:// autolinks and hard breaks ("\n" in the source,
 * produced by the block parser). Single linear scan; unmatched delimiters are literal text.
 */
export function parseInline(src: string): Inline[] {
  return scan(src, true);
}

const URL_RE = /https?:\/\/[^\s<>"'`]+/y;
const ANGLE_RE = /<((?:https?|mailto|tel):[^\s<>]+|[^\s<>@()\\]+@[^\s<>@()\\]+\.[A-Za-z]{2,})>/y;
const PUNCT = /[!-/:-@[-`{-~]/;

/** `\x` escapes only ASCII punctuation, as in CommonMark; `C:\Users` keeps its backslash. */
export function unescapePunct(s: string): string {
  return s.replace(/\\([!-/:-@[-`{-~])/g, '$1');
}

/** Trailing punctuation is not part of a bare URL; a closing paren is kept only when balanced. */
function trimUrl(u: string): string {
  for (;;) {
    const last = u[u.length - 1];
    if (/[.,;:!?*_~'"]/.test(last)) u = u.slice(0, -1);
    else if (last === ')' && count(u, '(') < count(u, ')')) u = u.slice(0, -1);
    else return u;
  }
}
function count(s: string, c: string) {
  let n = 0;
  for (const x of s) if (x === c) n++;
  return n;
}

/** `url`, `<url with spaces>`, optionally followed by `"title"`, `'title'` or `(title)`. */
function destination(s: string): { href: string; title: string | null } {
  const m = /^\s*(?:<([^<>]*)>|(\S*))(?:\s+(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|\(([^()]*)\)))?\s*$/.exec(s);
  if (!m) return { href: unescapePunct(s.trim()), title: null };
  const title = m[3] ?? m[4] ?? m[5];
  return { href: unescapePunct(m[1] ?? m[2] ?? ''), title: title === undefined ? null : unescapePunct(title) };
}

function scan(src: string, links: boolean): Inline[] {
  const out: Inline[] = [];
  let buf = '';
  const flush = () => {
    if (buf) {
      out.push({ t: 'text', v: buf });
      buf = '';
    }
  };
  let i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    if (ch === '\\' && i + 1 < n && PUNCT.test(src[i + 1])) {
      buf += src[i + 1];
      i += 2;
      continue;
    }
    if (ch === '\n') {
      flush();
      out.push({ t: 'br' });
      i++;
      continue;
    }
    if (ch === '`') {
      // A run of n backticks opens a code span closed by the next run of exactly n.
      let n0 = 1;
      while (src[i + n0] === '`') n0++;
      const fence = '`'.repeat(n0);
      let j = src.indexOf(fence, i + n0);
      while (j > 0 && src[j + n0] === '`') {
        let k = j;
        while (src[k] === '`') k++;
        j = src.indexOf(fence, k);
      }
      if (j > 0) {
        flush();
        let v = src.slice(i + n0, j).replace(/\n/g, ' ');
        if (n0 > 1 && v.length > 2 && v.startsWith(' ') && v.endsWith(' ')) v = v.slice(1, -1);
        out.push({ t: 'code', v });
        i = j + n0;
        continue;
      }
      buf += fence;
      i += n0;
      continue;
    }
    if (ch === '[' && src[i + 1] === '[') {
      const j = src.indexOf(']]', i + 2);
      if (j > i) {
        flush();
        const body = src.slice(i + 2, j);
        const bar = body.indexOf('|');
        let target = (bar >= 0 ? body.slice(0, bar) : body).trim();
        const text = bar >= 0 ? body.slice(bar + 1).trim() : null;
        let world: string | null = null;
        const slash = target.indexOf('/');
        if (slash >= 0) {
          world = target.slice(0, slash);
          target = target.slice(slash + 1);
        }
        out.push({ t: 'ref', world, path: target, text });
        i = j + 2;
        continue;
      }
    }
    // Footnote reference: [^id], only when the document defines it.
    if (ch === '[' && src[i + 1] === '^' && env) {
      const m = /^\[\^([^\]\s]+)\]/.exec(src.slice(i, i + 200));
      if (m && env.footnotes.has(normalizeLabel(m[1]))) {
        flush();
        out.push({ t: 'fnref', id: normalizeLabel(m[1]), n: 0 });
        i += m[0].length;
        continue;
      }
    }
    if (ch === '!' && src[i + 1] === '[' && src[i + 2] !== '[') {
      const close = findClose(src, i + 2, '[', ']');
      if (close > 0 && src[close + 1] === '(') {
        const end = findClose(src, close + 2, '(', ')');
        if (end > 0) {
          flush();
          const d = destination(src.slice(close + 2, end));
          out.push({ t: 'image', src: d.href, alt: unescapePunct(src.slice(i + 2, close)), title: d.title });
          i = end + 1;
          continue;
        }
      }
      if (close > 0) {
        const r = refTarget(src, i + 1, close);
        if (r) {
          flush();
          out.push({ t: 'image', src: r.def.href, alt: unescapePunct(src.slice(i + 2, close)), title: r.def.title });
          i = r.end;
          continue;
        }
      }
    }
    if (ch === '<') {
      ANGLE_RE.lastIndex = i;
      const m = ANGLE_RE.exec(src);
      if (m) {
        flush();
        const v = m[1];
        const href = /^[a-z][\w+.-]*:/i.test(v) ? v : `mailto:${v}`;
        out.push({ t: 'link', href, c: [{ t: 'text', v }] });
        i += m[0].length;
        continue;
      }
    }
    if (links && ch === 'h' && (src.startsWith('https://', i) || src.startsWith('http://', i)) && isBoundary(src[i - 1])) {
      URL_RE.lastIndex = i;
      const m = URL_RE.exec(src);
      const url = m ? trimUrl(m[0]) : '';
      if (url.length > 8) {
        flush();
        out.push({ t: 'link', href: url, c: [{ t: 'text', v: url }] });
        i += url.length;
        continue;
      }
    }
    if ((ch === '~' || ch === '=') && src[i + 1] === ch && src[i + 2] && src[i + 2] !== ' ' && src[i + 2] !== ch) {
      const j = findDelim(src, i + 2, ch + ch);
      if (j > 0) {
        flush();
        const c = scan(src.slice(i + 2, j), links);
        out.push(ch === '~' ? { t: 'strike', c } : { t: 'mark', c });
        i = j + 2;
        continue;
      }
    }
    if (ch === '[') {
      const close = findClose(src, i + 1, '[', ']');
      if (close > 0 && src[close + 1] === '(') {
        const end = findClose(src, close + 2, '(', ')');
        if (end > 0) {
          flush();
          const d = destination(src.slice(close + 2, end));
          const link: Inline = { t: 'link', href: d.href, c: scan(src.slice(i + 1, close), false) };
          if (d.title) link.title = d.title;
          out.push(link);
          i = end + 1;
          continue;
        }
      }
      if (close > 0) {
        const r = refTarget(src, i, close);
        if (r) {
          flush();
          const link: Inline = { t: 'link', href: r.def.href, c: scan(src.slice(i + 1, close), false) };
          if (r.def.title) link.title = r.def.title;
          out.push(link);
          i = r.end;
          continue;
        }
      }
    }
    if (ch === '*' || ch === '_') {
      let run = 1;
      while (src[i + run] === ch && run < 3) run++;
      const after = src[i + run];
      // left-flanking: next char not whitespace; `_` must also start a word
      if (after && after !== ' ' && after !== '\n' && (ch === '*' || isBoundary(src[i - 1]))) {
        let done = false;
        for (const r of run === 3 ? [3, 1, 2] : [run]) {
          if (done) break;
          const delim = ch.repeat(r);
          const j = findDelim(src, i + r, delim);
          if (j > 0 && (ch === '*' || isBoundary(src[j + r]) || /[\s.,;:!?)\]}'"-]/.test(src[j + r]))) {
            flush();
            const inner = scan(src.slice(i + r, j), links);
            out.push(
              r === 3 ? { t: 'strong', c: [{ t: 'em', c: inner }] } : r === 2 ? { t: 'strong', c: inner } : { t: 'em', c: inner },
            );
            i = j + r;
            done = true;
          }
        }
        if (done) continue;
        buf += ch.repeat(run);
        i += run;
        continue;
      }
    }
    buf += ch;
    i++;
  }
  flush();
  return out;
}

/**
 * After `[text]` (open bracket at `open`, close at `close`): a full `[id]`, a collapsed `[]` or a
 * shortcut reference. Returns the definition and the index after the reference, or null.
 */
function refTarget(src: string, open: number, close: number): { def: LinkDef; end: number } | null {
  if (!env || !env.links.size) return null;
  if (src[close + 1] === '[') {
    const end = src.indexOf(']', close + 2);
    if (end > 0) {
      const label = src.slice(close + 2, end);
      const def = env.links.get(normalizeLabel(label || src.slice(open + 1, close)));
      return def ? { def, end: end + 1 } : null;
    }
  }
  const def = env.links.get(normalizeLabel(src.slice(open + 1, close)));
  return def ? { def, end: close + 1 } : null;
}

function isBoundary(c: string | undefined): boolean {
  return c === undefined || /[\s(\[{"'.,;:!?-]/.test(c);
}

function findClose(s: string, from: number, open: string, close: string): number {
  let depth = 1;
  for (let i = from; i < s.length; i++) {
    if (s[i] === '\\') {
      i++;
      continue;
    }
    if (s[i] === open) depth++;
    else if (s[i] === close && --depth === 0) return i;
  }
  return -1;
}

function findDelim(s: string, from: number, delim: string): number {
  const c = delim[0];
  for (let i = from; i < s.length; i++) {
    if (s[i] === '\\') {
      i++;
      continue;
    }
    if (s[i] === '`') {
      const j = s.indexOf('`', i + 1);
      if (j > 0) {
        i = j;
        continue;
      }
    }
    if (s[i] === c && (i === from || s[i - 1] !== c)) {
      // Delimiters come in runs. A run after whitespace cannot close. A shorter delimiter does not
      // match inside a longer run (`*` inside `**`), unless the run closes an inner span first
      // (`*a **b***`): then the run's last characters close us.
      let run = 0;
      while (s[i + run] === c) run++;
      if (run < delim.length || s[i - 1] === ' ' || s[i - 1] === '\n') {
        i += run - 1;
        continue;
      }
      if (run > delim.length) {
        if (delim.length === 1 && run === 2) {
          i++;
          continue;
        }
        return i + run - delim.length;
      }
      return i;
    }
  }
  return -1;
}

export function inlineText(c: Inline[]): string {
  let s = '';
  for (const x of c) {
    switch (x.t) {
      case 'text':
      case 'code':
        s += x.v;
        break;
      case 'strong':
      case 'em':
      case 'strike':
      case 'mark':
      case 'link':
        s += inlineText(x.c);
        break;
      case 'image':
        s += x.alt;
        break;
      case 'ref':
        s += x.text ?? x.path;
        break;
      case 'br':
        s += ' ';
        break;
      case 'fnref':
        break;
    }
  }
  return s;
}
