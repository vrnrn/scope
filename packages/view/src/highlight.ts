import { KINDS, KIND_ALIASES } from '@scope/core';

/**
 * A small, dependency-free syntax highlighter. It tokenizes; it never produces HTML.
 * Covers ts/js, json, python, go, rust, sh, yaml, sql and scope. Unknown languages come back as one plain token.
 */

export type TokenClass = 'kw' | 'str' | 'com' | 'num' | 'type' | 'fn' | 'lit' | 'op' | 'key' | 'var' | 'attr' | 'tag' | 'note' | 'meta';
export type Token = { v: string; c: TokenClass | null };

/** A language-specific rule tried before the generic ones: returns [length, class] or null. `bol` = only whitespace so far on this line. */
type Custom = (s: string, i: number, bol: boolean) => [number, TokenClass | null, boolean?] | null;

type Lang = {
  line?: string[];
  /** line comment markers that only count at line start or after whitespace (sh, yaml) */
  lineWs?: boolean;
  block?: [string, string][];
  strings?: string[];
  /** quote chars whose strings may span lines */
  multiline?: string;
  triple?: boolean;
  kw: Set<string>;
  lit?: Set<string>;
  builtins?: Set<string>;
  /** Capitalized identifiers are types */
  caps?: boolean;
  /** identifiers followed by "(" are functions */
  calls?: boolean;
  ci?: boolean;
  ident?: RegExp;
  custom?: Custom;
};

const words = (s: string) => new Set(s.split(/\s+/).filter(Boolean));
const NUM = /(?:0[xX][\da-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d+)?)(?:n|[iu](?:8|16|32|64|128|size)|f32|f64)?/y;
const IDENT = /[A-Za-z_$][\w$]*/y;

/** Match a sticky regex at i; returns the match length or 0. */
function at(re: RegExp, s: string, i: number): number {
  re.lastIndex = i;
  const m = re.exec(s);
  return m ? m[0].length : 0;
}

const JS: Lang = {
  line: ['//'],
  block: [['/*', '*/']],
  strings: ['"', "'", '`'],
  multiline: '`',
  kw: words(`break case catch class const continue debugger default delete do else export extends finally for function if import in
    instanceof let new return super switch this throw try typeof var void while with yield async await of static get set as from type
    interface enum implements private protected public readonly declare namespace keyof satisfies abstract override`),
  lit: words('true false null undefined NaN Infinity'),
  builtins: words('string number boolean any unknown never object bigint symbol'),
  caps: true,
  calls: true,
};

const JSON_LANG: Lang = {
  strings: ['"'],
  kw: new Set(),
  lit: words('true false null'),
  custom: (s, i) => {
    if (s[i] !== '"') return null;
    const end = stringEnd(s, i, '"', false);
    return [end - i, /^\s*:/.test(s.slice(end, end + 20)) ? 'key' : 'str'];
  },
};

const PY: Lang = {
  line: ['#'],
  strings: ['"', "'"],
  triple: true,
  kw: words(`and as assert async await break class continue def del elif else except finally for from global if import in is lambda
    nonlocal not or pass raise return try while with yield match case`),
  lit: words('True False None self cls'),
  builtins: words('int float str bool list dict set tuple bytes object print len range type'),
  caps: true,
  calls: true,
  custom: (s, i, bol) => {
    if (bol && s[i] === '@') return [1 + at(/[\w.]+/y, s, i + 1), 'meta'];
    const p = at(/[rbfuRBFU]{1,2}(?=["'])/y, s, i);
    if (p && !/[\w$]/.test(s[i - 1] ?? '')) return [p, 'str'];
    return null;
  },
};

const GO: Lang = {
  line: ['//'],
  block: [['/*', '*/']],
  strings: ['"', "'", '`'],
  multiline: '`',
  kw: words(`break case chan const continue default defer else fallthrough for func go goto if import interface map package range
    return select struct switch type var`),
  lit: words('true false nil iota'),
  builtins: words(`int int8 int16 int32 int64 uint uint8 uint16 uint32 uint64 uintptr float32 float64 complex64 complex128 string bool
    byte rune error any make new len cap append panic recover`),
  caps: true,
  calls: true,
};

const RUST: Lang = {
  line: ['//'],
  block: [['/*', '*/']],
  strings: ['"'],
  kw: words(`as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref
    return self Self static struct super trait type unsafe use where while`),
  lit: words('true false None Some Ok Err'),
  builtins: words('i8 i16 i32 i64 i128 isize u8 u16 u32 u64 u128 usize f32 f64 bool char str'),
  caps: true,
  calls: true,
  custom: (s, i) => {
    if (s[i] === '#' && (s[i + 1] === '[' || (s[i + 1] === '!' && s[i + 2] === '['))) {
      const end = s.indexOf(']', i);
      return [(end < 0 ? s.length : end + 1) - i, 'meta'];
    }
    if (s[i] === "'") {
      const ch = at(/'(?:\\.|[^\\'\n])'/y, s, i);
      if (ch) return [ch, 'str'];
      const life = at(/'[A-Za-z_]\w*/y, s, i);
      if (life) return [life, 'type'];
    }
    const mac = at(/[A-Za-z_]\w*!/y, s, i);
    if (mac && !/[\w$]/.test(s[i - 1] ?? '') && s[i + mac] !== '=') return [mac, 'fn'];
    return null;
  },
};

const SH: Lang = {
  line: ['#'],
  lineWs: true,
  strings: ['"', "'"],
  multiline: '"\'',
  kw: words(`if then else elif fi for while until do done case esac in function return export local readonly declare set unset
    source alias exit break continue`),
  lit: words('true false'),
  custom: (s, i, bol) => {
    if (s[i] === '$') {
      if (bol && s[i + 1] === ' ') return [2, 'meta', true];
      const v = at(/\$(?:\{[^}\n]*\}|\(\(?|[A-Za-z_]\w*|[@*#?$!0-9-])/y, s, i);
      if (v) return [v, 'var'];
    }
    if (s[i] === '-' && /\s/.test(s[i - 1] ?? ' ')) {
      const f = at(/--?[A-Za-z][\w-]*/y, s, i);
      if (f) return [f, 'attr'];
    }
    if (bol) {
      const w = at(/[A-Za-z_./][\w./-]*/y, s, i);
      if (w && !SH.kw.has(s.slice(i, i + w)) && !/=/.test(s[i + w] ?? '')) return [w, 'fn'];
    }
    return null;
  },
};

const YAML: Lang = {
  line: ['#'],
  lineWs: true,
  strings: ['"', "'"],
  kw: new Set(),
  lit: words('true false null yes no on off True False Null ~'),
  custom: (s, i, bol) => {
    if (bol && s.startsWith('---', i)) return [3, 'meta'];
    if (bol && s[i] === '-' && /\s/.test(s[i + 1] ?? ' ')) return [1, 'op', true];
    if (bol) {
      const k = at(/[^\s#:'"{}[\],&*!|>][^:\n#]*?(?=\s*:(?:\s|$))/y, s, i);
      if (k) return [k, 'key'];
      const q = at(/(?:"[^"\n]*"|'[^'\n]*')(?=\s*:(?:\s|$))/y, s, i);
      if (q) return [q, 'key'];
    }
    if ((s[i] === '&' || s[i] === '*') && /[\w]/.test(s[i + 1] ?? '')) return [1 + at(/[\w-]+/y, s, i + 1), 'var'];
    if (s[i] === '|' || s[i] === '>') return [1, 'op'];
    return null;
  },
};

const SQL: Lang = {
  line: ['--'],
  block: [['/*', '*/']],
  strings: ["'", '"'],
  ci: true,
  kw: words(`select from where and or not insert into values update set delete create table index primary key foreign references
    join left right inner outer full cross on as group by order having limit offset union all distinct case when then else end is
    in exists between like ilike begin commit rollback transaction alter add drop column default constraint unique returning with
    view if asc desc using check cascade grant revoke to schema trigger function returns language replace`),
  lit: words('true false null'),
  builtins: words(`int integer bigint smallint text varchar char boolean bool timestamp timestamptz date time interval uuid jsonb json
    serial bigserial numeric decimal real double precision bytea`),
  calls: true,
};

const SCOPE_KW = new Set([...Object.keys(KINDS), ...Object.keys(KIND_ALIASES), 'style', 'kind', 'tour']);
const SCOPE: Lang = {
  line: ['//'],
  strings: ['"'],
  kw: new Set(),
  custom: (s, i, bol) => {
    const eol = () => {
      const e = s.indexOf('\n', i);
      return (e < 0 ? s.length : e) - i;
    };
    if (bol) {
      if (s[i] === '>') return [eol(), 'note'];
      if (s.startsWith(':::', i)) return [3, 'kw'];
      if (s.startsWith('---', i) && /^-+\s*$/.test(s.slice(i, i + eol()))) return [eol(), 'meta'];
      const h = at(/#{1,6}\s[^\n]*/y, s, i);
      if (h) return [h, 'kw'];
      const w = at(/[A-Za-z_][\w-]*/y, s, i);
      if (w && SCOPE_KW.has(s.slice(i, i + w)) && /\s/.test(s[i + w] ?? '\n')) return [w, 'kw'];
      if (w && s[i + w] === ':' && /[\s]/.test(s[i + w + 1] ?? '\n')) return [w, 'key'];
    }
    if (s[i] === '#' && /[A-Za-z_]/.test(s[i + 1] ?? '')) return [1 + at(/[\w-]+/y, s, i + 1), 'tag'];
    if (s[i] === '{') {
      const e = s.indexOf('}', i);
      const nl = s.indexOf('\n', i);
      if (e > 0 && (nl < 0 || e < nl)) return [e + 1 - i, 'attr'];
    }
    const arrow = at(/<->|->|~>|=>|--(?!-)/y, s, i);
    if (arrow) return [arrow, 'op'];
    if (s[i] === '@' && /\s/.test(s[i + 1] ?? '')) return [1, 'op'];
    if (s[i] === '[' && s[i + 1] === '[') {
      const e = s.indexOf(']]', i);
      if (e > 0) return [e + 2 - i, 'fn'];
    }
    return null;
  },
};

const LANGS: Record<string, Lang> = {
  js: JS, javascript: JS, jsx: JS, mjs: JS, cjs: JS, ts: JS, typescript: JS, tsx: JS, mts: JS,
  json: JSON_LANG, jsonc: JSON_LANG, json5: JSON_LANG,
  py: PY, python: PY, python3: PY,
  go: GO, golang: GO,
  rs: RUST, rust: RUST,
  sh: SH, bash: SH, shell: SH, zsh: SH, console: SH, shellsession: SH,
  yaml: YAML, yml: YAML,
  sql: SQL, psql: SQL, postgres: SQL, postgresql: SQL, sqlite: SQL, mysql: SQL,
  scope: SCOPE,
};

/** True if `lang` has a highlighter. */
export function canHighlight(lang: string): boolean {
  return lang.toLowerCase() in LANGS;
}

/** End index (exclusive) of a string starting at s[i] with quote q. */
function stringEnd(s: string, i: number, q: string, multiline: boolean): number {
  let j = i + q.length;
  while (j < s.length) {
    const ch = s[j];
    if (ch === '\\') {
      j += 2;
      continue;
    }
    if (s.startsWith(q, j)) return j + q.length;
    if (ch === '\n' && !multiline) return j;
    j++;
  }
  return s.length;
}

const MAX = 200_000;

/** Split `code` into classified tokens. Concatenating every `v` gives back `code` exactly. */
export function highlight(code: string, lang: string): Token[] {
  const L = LANGS[lang.toLowerCase()];
  if (!L || code.length > MAX) return code ? [{ v: code, c: null }] : [];
  const out: Token[] = [];
  const push = (v: string, c: TokenClass | null) => {
    if (!v) return;
    const last = out[out.length - 1];
    if (last && last.c === c) last.v += v;
    else out.push({ v, c });
  };
  const n = code.length;
  let i = 0;
  let bol = true;
  while (i < n) {
    const ch = code[i];
    if (ch === '\n') {
      push(ch, null);
      bol = true;
      i++;
      continue;
    }
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      push(ch, null);
      i++;
      continue;
    }
    const start = i;
    const r: ReturnType<Custom> | undefined = L.custom?.(code, i, bol);
    if (r && r[0] > 0) {
      push(code.slice(i, i + r[0]), r[1]);
      i += r[0];
      bol = !!r[2];
      continue;
    }
    bol = false;
    // comments
    let matched = false;
    if (L.line) {
      for (const p of L.line) {
        if (code.startsWith(p, i) && (!L.lineWs || i === 0 || /\s/.test(code[i - 1]))) {
          const e = code.indexOf('\n', i);
          i = e < 0 ? n : e;
          push(code.slice(start, i), 'com');
          matched = true;
          break;
        }
      }
    }
    if (!matched && L.block) {
      for (const [o, c] of L.block) {
        if (code.startsWith(o, i)) {
          const e = code.indexOf(c, i + o.length);
          i = e < 0 ? n : e + c.length;
          push(code.slice(start, i), 'com');
          matched = true;
          break;
        }
      }
    }
    if (matched) continue;
    // strings
    if (L.strings?.includes(ch)) {
      const triple = L.triple && code.startsWith(ch + ch + ch, i);
      i = stringEnd(code, i, triple ? ch + ch + ch : ch, triple || !!L.multiline?.includes(ch));
      push(code.slice(start, i), 'str');
      continue;
    }
    // numbers
    if (/[\d.]/.test(ch) && (ch !== '.' || /\d/.test(code[i + 1] ?? ''))) {
      const len = at(NUM, code, i);
      if (len) {
        i += len;
        push(code.slice(start, i), 'num');
        continue;
      }
    }
    // identifiers
    const len = at(L.ident ?? IDENT, code, i);
    if (len) {
      i += len;
      const w = code.slice(start, i);
      const k = L.ci ? w.toLowerCase() : w;
      let c: TokenClass | null = null;
      if (L.kw.has(k)) c = 'kw';
      else if (L.lit?.has(k)) c = 'lit';
      else if (L.builtins?.has(k)) c = 'type';
      else if (L.calls && /^\s*\(/.test(code.slice(i, i + 8))) c = 'fn';
      else if (L.caps && /^[A-Z]/.test(w) && /[a-z]/.test(w)) c = 'type';
      push(w, c);
      continue;
    }
    push(ch, null);
    i++;
  }
  return out;
}
