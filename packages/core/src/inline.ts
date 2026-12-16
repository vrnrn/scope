import type { Inline } from './types.ts';

/**
 * Inline markup: **strong**, *em*, `code`, [text](url), [[ref]], [[ref|text]], [[world/ref]].
 * Single linear scan; unmatched delimiters are literal text.
 */
export function parseInline(src: string): Inline[] {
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
    if (ch === '\\' && i + 1 < n) {
      buf += src[i + 1];
      i += 2;
      continue;
    }
    if (ch === '`') {
      const j = src.indexOf('`', i + 1);
      if (j > i) {
        flush();
        out.push({ t: 'code', v: src.slice(i + 1, j) });
        i = j + 1;
        continue;
      }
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
    if (ch === '[') {
      const close = findClose(src, i + 1, '[', ']');
      if (close > 0 && src[close + 1] === '(') {
        const end = src.indexOf(')', close + 2);
        if (end > 0) {
          flush();
          out.push({ t: 'link', href: src.slice(close + 2, end).trim(), c: parseInline(src.slice(i + 1, close)) });
          i = end + 1;
          continue;
        }
      }
    }
    if (ch === '*' || ch === '_') {
      const dbl = src[i + 1] === ch;
      const delim = dbl ? ch + ch : ch;
      // left-flanking: next char not whitespace
      const after = src[i + delim.length];
      if (after && after !== ' ' && (ch === '*' || isBoundary(src[i - 1]))) {
        const j = findDelim(src, i + delim.length, delim);
        if (j > 0) {
          flush();
          const inner = parseInline(src.slice(i + delim.length, j));
          out.push(dbl ? { t: 'strong', c: inner } : { t: 'em', c: inner });
          i = j + delim.length;
          continue;
        }
      }
    }
    buf += ch;
    i++;
  }
  flush();
  return out;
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
    if (s.startsWith(delim, i) && s[i - 1] !== ' ') {
      // for single delimiter, don't match the start of a double
      if (delim.length === 1 && s[i + 1] === delim) {
        i++;
        continue;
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
      case 'link':
        s += inlineText(x.c);
        break;
      case 'ref':
        s += x.text ?? x.path;
        break;
    }
  }
  return s;
}
