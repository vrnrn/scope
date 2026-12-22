import type { Block, CalloutKind, DefItem, Diagnostic, Footnote, Inline, ListItem, ScopeDoc, TableAlign, World } from './types.ts';
import { normalizeLabel, parseInline, unescapePunct, withInlineEnv, type InlineEnv, type LinkDef } from './inline.ts';
import { parseAttrs, parseWorld, resolveRef, slug, type SrcLine } from './world.ts';

const WORLD_OPEN = /^:::\s*(.*?)\s*(\{[^}]*\})?\s*$/;
const LIST_ITEM = /^(\s*)([-*+]|\d{1,9}[.)])(?:\s+(.*))?$/;
const FENCE = /^(```+|~~~+)\s*([\w+#.-]*)\s*(.*)$/;
const VIEW = /^!\[\[([^\]|]*)(?:\|([^\]]*))?\]\]\s*(\{[^}]*\})?$/;
/** `Note:` (optionally bold) or GitHub's `[!NOTE]`. */
const LABEL = /^(?:\*\*)?(Note|Tip|Important|Warning|Danger|Decision)(?::\*\*|\*\*:|:)\s*/;
const GH_LABEL = /^\[!(note|tip|important|warning|caution|danger|decision)\]\s*/i;

/** `[id]: url "title"` (never rendered). */
const LINK_DEF = /^ {0,3}\[((?:[^\]\\^]|\\.)(?:[^\]\\]|\\.)*)\]:\s*(<[^<>]*>|\S+)(?:\s+(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|\(([^()]*)\)))?\s*$/;
/** `[^id]: text`, continued by indented lines. */
const FOOTNOTE_DEF = /^ {0,3}\[\^([^\]\s]+)\]:\s?(.*)$/;
const DETAILS = /^(\+{3,})(?:\s+(.*))?$/;
const HEADING_ID = /\s*\{#([A-Za-z][\w:.-]*)\}\s*$/;

type Ctx = {
  headingIds: Set<string>;
  diagnostics: Diagnostic[];
  worlds: World[];
  /** Lines (1-based) holding link definitions; skipped by the block parser. */
  defLines: Set<number>;
  /** Footnote bodies by normalized id, in definition order. */
  footnotes: Map<string, Footnote>;
};

/** Parse a whole .scope document. Never throws; problems become diagnostics. */
export function parse(src: string): ScopeDoc {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const meta: Record<string, string> = {};
  const ctx: Ctx = { headingIds: new Set(), diagnostics: [], worlds: [], defLines: new Set(), footnotes: new Map() };
  let i = 0;

  // Front matter
  if (lines[0]?.trim() === '---') {
    let j = 1;
    while (j < lines.length && lines[j].trim() !== '---') {
      const m = /^([\w-]+)\s*:\s*(.*)$/.exec(lines[j]);
      if (m) meta[m[1]] = metaValue(m[2]);
      j++;
    }
    if (j < lines.length) i = j + 1;
    else ctx.diagnostics.push({ line: 1, message: 'Front matter is not closed with "---"', severity: 'warning' });
  }

  const body: SrcLine[] = [];
  for (let k = i; k < lines.length; k++) body.push({ text: lines[k], line: k + 1 });
  let blocks: Block[] = [];
  try {
    const env = scanDefinitions(body, ctx);
    blocks = withInlineEnv(env, () => parseBlocks(body, ctx, true));
    const notes = numberFootnotes(blocks, ctx);
    if (notes.length) blocks.push({ t: 'footnotes', items: notes, line: notes[0].line });
    checkViews(blocks, ctx);
    checkHiddenWorlds(blocks, ctx);
  } catch (e) {
    // The parser must never throw; this is a last-resort guard.
    ctx.diagnostics.push({ line: 1, message: `Internal parser error: ${(e as Error)?.message ?? e}`, severity: 'error' });
  }
  return { meta, blocks, worlds: ctx.worlds, diagnostics: ctx.diagnostics };
}

/** `value  # comment`, `"quoted"`, `'quoted'`, `[a, b]` → plain string. */
function metaValue(v: string): string {
  v = v.trim();
  const q = /^"(.*)"$|^'(.*)'$/.exec(v);
  if (q) return q[1] ?? q[2];
  v = v.replace(/\s+#.*$/, '');
  const list = /^\[(.*)\]$/.exec(v);
  if (list) return list[1].split(',').map((s) => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean).join(', ');
  return v;
}

function indentWidth(s: string): number {
  let w = 0;
  for (const ch of s) {
    if (ch === ' ') w++;
    else if (ch === '\t') w += 4 - (w % 4);
    else break;
  }
  return w;
}

/** Remove `n` columns of leading whitespace. */
function dedent(s: string, n: number): string {
  let w = 0;
  let k = 0;
  while (k < s.length && w < n && (s[k] === ' ' || s[k] === '\t')) {
    w += s[k] === '\t' ? 4 - (w % 4) : 1;
    k++;
  }
  return s.slice(k);
}

const isBlank = (l: SrcLine | undefined) => !l || !l.text.trim();
const ordinal = (marker: string) => /\d/.test(marker);

function calloutKind(label: string): CalloutKind {
  const k = label.toLowerCase();
  return (k === 'caution' ? 'danger' : k) as CalloutKind;
}

/** Paragraph lines → inline source. A line ending in two spaces or `\` breaks the line ("\n"). */
function joinLines(lines: string[]): string {
  let s = '';
  for (let k = 0; k < lines.length; k++) {
    const l = lines[k];
    if (k === lines.length - 1) s += l.trim();
    else if (/ {2,}$/.test(l)) s += l.trim() + '\n';
    else if (/(^|[^\\])(\\\\)*\\$/.test(l.trimEnd())) s += l.trimEnd().slice(0, -1).trimStart() + '\n';
    else s += l.trim() + ' ';
  }
  return s;
}

/** Heading text → [text, explicit id or null]. `## Title {#custom-id}` sets the id. */
function headingId(text: string): [string, string | null] {
  const m = HEADING_ID.exec(text);
  return m ? [text.slice(0, m.index), m[1]] : [text, null];
}

function heading(level: number, text: string, line: number, ctx: Ctx): Block {
  const [withHashes, custom] = headingId(text.trim());
  const body = withHashes.replace(/(^|\s+)#+\s*$/, '');
  const base = custom ?? (slug(unescapePunct(body)) || 'section');
  if (custom && ctx.headingIds.has(custom)) ctx.diagnostics.push({ line, message: `Heading id "${custom}" is already used`, severity: 'warning' });
  let id = base;
  let k = 2;
  while (ctx.headingIds.has(id)) id = `${base}-${k++}`;
  ctx.headingIds.add(id);
  return { t: 'heading', level, c: parseInline(body.trim()), line, id };
}

/** `| a | b |` → raw cell strings (unescaped `|` splits; `\|` is a literal pipe). */
function splitRow(l: string): string[] {
  let s = l.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
}

/** A delimiter row (`|:---|---:|`) → column alignments, or null. */
function delimiterRow(l: string): TableAlign[] | null {
  const t = l.trim();
  if (!t.includes('|') && !t.includes(':')) return null; // `---` alone is a rule or a setext underline
  const cells = splitRow(t);
  if (!cells.length || !cells.every((c) => /^:?-+:?$/.test(c))) return null;
  return cells.map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : null));
}

const hasPipe = (t: string) => /(^|[^\\])\|/.test(t);

/** Lines after an opening line that belong to it: indented past `indent`, blank lines allowed inside. */
function indentedBody(L: SrcLine[], j: number, indent: number): [SrcLine[], number] {
  const body: SrcLine[] = [];
  while (j < L.length) {
    if (isBlank(L[j])) {
      let k = j;
      while (k < L.length && isBlank(L[k])) k++;
      if (k < L.length && indentWidth(L[k].text) > indent) {
        for (; j < k; j++) body.push(L[j]);
        continue;
      }
      break;
    }
    if (indentWidth(L[j].text) <= indent) break;
    body.push(L[j]);
    j++;
  }
  return [body, j];
}

const dedentAll = (lines: SrcLine[]): SrcLine[] => {
  const ind = lines.filter((l) => l.text.trim()).map((l) => indentWidth(l.text));
  const min = ind.length ? Math.min(...ind) : 0;
  return lines.map((l) => ({ text: dedent(l.text, min), line: l.line }));
};

/** Parse prose lines into blocks. Worlds are only recognised at the top level. */
function parseBlocks(L: SrcLine[], ctx: Ctx, top: boolean): Block[] {
  const blocks: Block[] = [];
  let para: string[] = [];
  let paraLine = 0;
  const flushPara = () => {
    if (para.length) {
      blocks.push(paragraph(joinLines(para), paraLine));
      para = [];
    }
  };

  let i = 0;
  while (i < L.length) {
    const raw = L[i].text;
    const line = L[i].line;
    const t = raw.trim();

    if (!t) {
      flushPara();
      i++;
      continue;
    }

    // Link reference definitions were collected up front and are never rendered.
    if (ctx.defLines.has(line) && LINK_DEF.test(raw)) {
      flushPara();
      i++;
      continue;
    }

    // Comment: <!-- ... --> (may span lines; never rendered)
    if (t.startsWith('<!--')) {
      flushPara();
      let j = i;
      while (j < L.length && !L[j].text.includes('-->')) j++;
      i = j + 1;
      continue;
    }

    // Setext heading: paragraph text underlined with === (h1) or --- (h2).
    if (para.length && /^(={2,}|-{2,})$/.test(t)) {
      const text = joinLines(para).replace(/\n/g, ' ');
      para = [];
      blocks.push(heading(t[0] === '=' ? 1 : 2, text, paraLine, ctx));
      i++;
      continue;
    }

    // World block
    const wm = top && t.startsWith(':::') && t !== ':::' ? WORLD_OPEN.exec(t) : null;
    if (wm) {
      flushPara();
      const title = wm[1] || 'Untitled';
      const attrs = wm[2] ? parseAttrs(wm[2]) : {};
      const body: SrcLine[] = [];
      let j = i + 1;
      while (j < L.length && L[j].text.trim() !== ':::') {
        body.push({ text: L[j].text.replace(/\s+$/, ''), line: L[j].line });
        j++;
      }
      if (j >= L.length) ctx.diagnostics.push({ line, message: 'World is not closed with ":::"', severity: 'error' });
      const endLine = j < L.length ? L[j].line : (L[L.length - 1]?.line ?? line);
      const w = parseWorld(title, attrs, body, line, endLine);
      // Ensure unique world ids
      let id = w.id;
      let k = 2;
      while (ctx.worlds.some((x) => x.id === id)) id = `${w.id}-${k++}`;
      w.id = id;
      ctx.worlds.push(w);
      ctx.diagnostics.push(...w.diagnostics);
      blocks.push({ t: 'world', world: w, line });
      i = j + 1;
      continue;
    }

    // Fenced code: ```lang caption
    const fm = FENCE.exec(t);
    if (fm) {
      flushPara();
      const fence = fm[1];
      const ind = indentWidth(raw);
      const body: string[] = [];
      let j = i + 1;
      while (j < L.length && !L[j].text.trim().startsWith(fence)) {
        body.push(dedent(L[j].text, ind));
        j++;
      }
      if (j >= L.length) ctx.diagnostics.push({ line, message: `Code block is not closed with ${fence}`, severity: 'warning' });
      const title = fm[3].trim().replace(/^["'](.*)["']$/, '$1') || null;
      blocks.push({ t: 'code', lang: fm[2], title, v: body.join('\n'), line });
      i = j + 1;
      continue;
    }

    // Collapsible section: +++ Summary … +++ (a longer run of + nests)
    const dm = DETAILS.exec(t);
    if (dm) {
      flushPara();
      const fence = dm[1];
      const body: SrcLine[] = [];
      let j = i + 1;
      let inCode: string | null = null;
      for (; j < L.length; j++) {
        const lt = L[j].text.trim();
        const f = FENCE.exec(lt);
        if (inCode) {
          if (lt.startsWith(inCode)) inCode = null;
        } else if (f) inCode = f[1];
        else if (lt === fence) break;
        body.push(L[j]);
      }
      if (j >= L.length) ctx.diagnostics.push({ line, message: `Collapsible section is not closed with ${fence}`, severity: 'warning' });
      const summary = dm[2]?.trim() ? parseInline(dm[2].trim()) : [{ t: 'text' as const, v: 'Details' }];
      blocks.push({ t: 'details', summary, blocks: parseBlocks(body, ctx, false), line });
      i = j + 1;
      continue;
    }

    // Heading
    const hm = /^(#{1,6})\s+(.*)$/.exec(t);
    if (hm) {
      flushPara();
      blocks.push(heading(hm[1].length, hm[2], line, ctx));
      i++;
      continue;
    }

    // Rule
    if (/^(-{3,}|\*{3,}|_{3,}|(- ?){3,}|(\* ?){3,}|(_ ?){3,})$/.test(t)) {
      flushPara();
      blocks.push({ t: 'rule', line });
      i++;
      continue;
    }

    // Footnote definition: [^id]: text, continued by indented lines
    const fn = FOOTNOTE_DEF.exec(raw);
    if (fn) {
      flushPara();
      const id = normalizeLabel(fn[1]);
      const [body, next] = indentedBody(L, i + 1, indentWidth(raw));
      const lines = [{ text: fn[2], line }, ...dedentAll(body)];
      if (ctx.footnotes.has(id)) ctx.diagnostics.push({ line, message: `Footnote [^${fn[1]}] is defined twice`, severity: 'warning' });
      else ctx.footnotes.set(id, { id, n: 0, blocks: parseBlocks(lines, ctx, false), line });
      i = next;
      continue;
    }

    // Lists
    const lm = LIST_ITEM.exec(raw);
    if (lm && lm[3] !== undefined) {
      flushPara();
      const [list, next] = parseList(L, i, ctx);
      blocks.push(list);
      i = next;
      continue;
    }

    // Quote / callout
    if (t.startsWith('>')) {
      flushPara();
      const inner: SrcLine[] = [];
      let j = i;
      while (j < L.length && L[j].text.trim().startsWith('>')) {
        inner.push({ text: L[j].text.trim().replace(/^>\s?/, ''), line: L[j].line });
        j++;
      }
      blocks.push(quote(inner, line, ctx));
      i = j;
      continue;
    }

    // Table: a header row, then a delimiter row with the same number of cells
    if (hasPipe(t) && i + 1 < L.length) {
      const align = delimiterRow(L[i + 1].text);
      const headCells = splitRow(t);
      if (align && align.length === headCells.length && (t.startsWith('|') || hasPipe(L[i + 1].text))) {
        flushPara();
        const cols = headCells.length;
        const fit = (cells: string[]) => Array.from({ length: cols }, (_, k) => parseInline(cells[k] ?? ''));
        const rows: Inline[][][] = [];
        let j = i + 2;
        while (j < L.length && L[j].text.trim() && hasPipe(L[j].text.trim())) {
          rows.push(fit(splitRow(L[j].text)));
          j++;
        }
        // Caption: a `Table: …` paragraph right after the table (one blank line allowed)
        let caption: Inline[] | null = null;
        let k = j;
        if (k < L.length && isBlank(L[k]) && k + 1 < L.length && /^Table:\s/.test(L[k + 1].text.trim())) k++;
        if (k < L.length && /^Table:\s/.test(L[k].text.trim())) {
          const cap: string[] = [L[k].text.trim().replace(/^Table:\s+/, '')];
          k++;
          while (k < L.length && !isBlank(L[k]) && !startsBlock(L[k].text.trim())) cap.push(L[k++].text);
          caption = parseInline(joinLines(cap));
          j = k;
        }
        blocks.push({ t: 'table', head: fit(headCells), rows, align, caption, line });
        i = j;
        continue;
      }
    }

    // Definition list: a term line, then lines starting with ": "
    if (/^:\s/.test(t) && para.length) {
      const term = para.pop()!.trim();
      const termLine = para.length ? L[i - 1]?.line ?? line : paraLine;
      const prev = blocks[blocks.length - 1];
      flushPara();
      const defs: string[] = [];
      let j = i;
      while (j < L.length) {
        const lt = L[j].text.trim();
        if (/^:\s/.test(lt)) defs.push(lt.replace(/^:\s+/, ''));
        else if (lt && indentWidth(L[j].text) >= 2 && defs.length) defs[defs.length - 1] += ' ' + lt;
        else break;
        j++;
      }
      const item: DefItem = { term: parseInline(term), defs: defs.map((d) => parseInline(d)) };
      // Entries separated only by blank lines join the previous definition list.
      if (prev?.t === 'deflist' && prev === blocks[blocks.length - 1] && termLine === paraLine) prev.items.push(item);
      else blocks.push({ t: 'deflist', items: [item], line: termLine });
      i = j;
      continue;
    }

    if (!para.length) paraLine = line;
    para.push(raw);
    i++;
  }
  flushPara();
  return blocks;
}

/** A paragraph, or the special forms a paragraph can take: callout, embedded view, figure. */
function paragraph(text: string, line: number): Block {
  const cm = LABEL.exec(text);
  if (cm && text.length > cm[0].length) {
    return { t: 'callout', kind: calloutKind(cm[1]), blocks: [{ t: 'para', c: parseInline(text.slice(cm[0].length)), line }], line };
  }
  const vm = VIEW.exec(text);
  if (vm) {
    const ref = vm[1].trim();
    const slash = ref.indexOf('/');
    return {
      t: 'view',
      world: slash >= 0 ? ref.slice(0, slash).trim() : null,
      path: (slash >= 0 ? ref.slice(slash + 1) : ref).trim(),
      caption: vm[2]?.trim() || null,
      attrs: vm[3] ? parseAttrs(vm[3]) : {},
      line,
    };
  }
  const c = parseInline(text);
  const only = c.filter((x) => !(x.t === 'text' && !x.v.trim()));
  if (only.length === 1 && only[0].t === 'image') {
    const img = only[0];
    return { t: 'figure', src: img.src, alt: img.alt, caption: parseInline(img.title ?? img.alt), line };
  }
  return { t: 'para', c, line };
}

function quote(inner: SrcLine[], line: number, ctx: Ctx): Block {
  const first = inner.findIndex((l) => l.text.trim());
  if (first >= 0) {
    const t = inner[first].text;
    const m = GH_LABEL.exec(t) ?? LABEL.exec(t);
    if (m) {
      const rest = t.slice(m[0].length);
      const body = inner.slice();
      if (rest.trim()) body[first] = { text: rest, line: inner[first].line };
      else body.splice(first, 1);
      return { t: 'callout', kind: calloutKind(m[1]), blocks: parseBlocks(body, ctx, false), line };
    }
  }
  return { t: 'quote', blocks: parseBlocks(inner, ctx, false), line };
}

/** Parse a list starting at L[i]. Items nest by indentation; returns the block and the next line index. */
function parseList(L: SrcLine[], i: number, ctx: Ctx): [Block, number] {
  const first = LIST_ITEM.exec(L[i].text)!;
  const indent = indentWidth(first[1]);
  const ordered = ordinal(first[2]);
  const items: ListItem[] = [];
  let j = i;
  while (j < L.length) {
    if (isBlank(L[j])) {
      // A blank line continues the list only if the next item follows.
      let k = j;
      while (k < L.length && isBlank(L[k])) k++;
      const nm = k < L.length ? LIST_ITEM.exec(L[k].text) : null;
      if (nm && nm[3] !== undefined && indentWidth(nm[1]) === indent && ordinal(nm[2]) === ordered) j = k;
      else break;
    }
    const m = LIST_ITEM.exec(L[j].text);
    if (!m || m[3] === undefined || indentWidth(m[1]) !== indent || ordinal(m[2]) !== ordered) break;
    const textLines = [m[3]];
    j++;
    // Item body: following lines indented past the marker (blank lines allowed inside).
    const body: SrcLine[] = [];
    while (j < L.length) {
      if (isBlank(L[j])) {
        let k = j;
        while (k < L.length && isBlank(L[k])) k++;
        if (k < L.length && indentWidth(L[k].text) > indent) {
          for (; j < k; j++) body.push(L[j]);
          continue;
        }
        break;
      }
      if (indentWidth(L[j].text) <= indent) break;
      body.push(L[j]);
      j++;
    }
    // Leading plain lines continue the item's text; the rest are nested blocks.
    let b = 0;
    while (b < body.length && body[b].text.trim() && !LIST_ITEM.exec(body[b].text)?.[3] && !startsBlock(body[b].text.trim())) {
      textLines.push(body[b].text);
      b++;
    }
    const text = joinLines(textLines);
    const rest = body.slice(b);
    const minInd = Math.min(...rest.filter((l) => l.text.trim()).map((l) => indentWidth(l.text)));
    const sub = rest.length ? parseBlocks(rest.map((l) => ({ text: dedent(l.text, minInd), line: l.line })), ctx, false) : [];
    const tm = /^\[([ xX])\]\s+/.exec(text);
    items.push({ c: parseInline(tm ? text.slice(tm[0].length) : text), task: tm ? tm[1] !== ' ' : null, sub });
  }
  const start = ordered ? parseInt(first[2], 10) : 1;
  return [{ t: 'list', ordered, start: Number.isFinite(start) ? start : 1, items, line: L[i].line }, j];
}

function startsBlock(t: string): boolean {
  return (
    t.startsWith('>') || t.startsWith('```') || t.startsWith('~~~') || t.startsWith('|') || t.startsWith('+++') ||
    /^#{1,6}\s/.test(t) || /^:\s/.test(t) || /^\[\^[^\]\s]+\]:/.test(t)
  );
}

/**
 * Pre-pass: link reference definitions (anywhere outside code and worlds) and footnote ids, so
 * references may come before their definitions.
 */
function scanDefinitions(L: SrcLine[], ctx: Ctx): InlineEnv {
  const links = new Map<string, LinkDef>();
  const footnotes = new Set<string>();
  let fence: string | null = null;
  let world = false;
  for (const { text, line } of L) {
    const t = text.trim();
    if (fence) {
      if (t.startsWith(fence)) fence = null;
      continue;
    }
    if (world) {
      if (t === ':::') world = false;
      continue;
    }
    const f = FENCE.exec(t);
    if (f) {
      fence = f[1];
      continue;
    }
    if (t.startsWith(':::') && t !== ':::' && indentWidth(text) === 0) {
      world = true;
      continue;
    }
    const fn = FOOTNOTE_DEF.exec(t.replace(/^(>\s?)+/, ''));
    if (fn) {
      footnotes.add(normalizeLabel(fn[1]));
      continue;
    }
    const m = LINK_DEF.exec(text);
    if (m) {
      const label = normalizeLabel(unescapePunct(m[1]));
      const href = unescapePunct(m[2].replace(/^<(.*)>$/, '$1'));
      const title = m[3] ?? m[4] ?? m[5];
      if (!links.has(label)) links.set(label, { href, title: title === undefined ? null : unescapePunct(title) });
      ctx.defLines.add(line);
    }
  }
  return { links, footnotes };
}

/** Every inline run in `blocks`, in document order (not inside worlds). */
export function eachInline(blocks: Block[], fn: (c: Inline[]) => void) {
  const deep = (c: Inline[]) => {
    fn(c);
    for (const x of c) if ('c' in x) deep(x.c);
  };
  for (const b of blocks) {
    switch (b.t) {
      case 'heading':
      case 'para':
        deep(b.c);
        break;
      case 'list':
        for (const it of b.items) {
          deep(it.c);
          eachInline(it.sub, fn);
        }
        break;
      case 'deflist':
        for (const it of b.items) {
          deep(it.term);
          for (const d of it.defs) deep(d);
        }
        break;
      case 'quote':
      case 'callout':
        eachInline(b.blocks, fn);
        break;
      case 'details':
        deep(b.summary);
        eachInline(b.blocks, fn);
        break;
      case 'table':
        for (const h of b.head) deep(h);
        for (const r of b.rows) for (const c of r) deep(c);
        if (b.caption) deep(b.caption);
        break;
      case 'figure':
        deep(b.caption);
        break;
    }
  }
}

/** Number footnote references in order of first use; returns the referenced footnotes in that order. */
function numberFootnotes(blocks: Block[], ctx: Ctx): Footnote[] {
  const order: Footnote[] = [];
  const visit = (bs: Block[]) =>
    eachInline(bs, (c) => {
      for (const x of c) {
        if (x.t !== 'fnref') continue;
        const f = ctx.footnotes.get(x.id);
        if (!f) continue;
        if (!f.n) {
          f.n = order.length + 1;
          order.push(f);
        }
        x.n = f.n;
      }
    });
  visit(blocks);
  // Footnotes may reference other footnotes.
  for (let k = 0; k < order.length; k++) visit(order[k].blocks);
  for (const f of ctx.footnotes.values()) {
    if (!f.n) ctx.diagnostics.push({ line: f.line, message: `Footnote [^${f.id}] is never referenced`, severity: 'warning' });
  }
  return order;
}

/** A world with `{hidden: true}` is only shown through embedded views; warn when it has none. */
function checkHiddenWorlds(blocks: Block[], ctx: Ctx) {
  const hidden = ctx.worlds.filter((w) => isHidden(w));
  if (!hidden.length) return;
  const shown = new Set<World>();
  const walk = (bs: Block[]) => {
    for (const b of bs) {
      if (b.t === 'view') {
        const w = viewWorld(ctx.worlds, b.world, b.line);
        if (w) shown.add(w);
      } else if (b.t === 'quote' || b.t === 'callout' || b.t === 'details') walk(b.blocks);
      else if (b.t === 'list') for (const it of b.items) walk(it.sub);
      else if (b.t === 'footnotes') for (const f of b.items) walk(f.blocks);
    }
  };
  walk(blocks);
  for (const w of hidden) {
    if (!shown.has(w)) {
      ctx.diagnostics.push({ line: w.start, message: `World "${w.id}" is hidden but no embedded view shows it`, severity: 'warning' });
    }
  }
}

/** `{hidden: true}` on a world. */
export function isHidden(w: World): boolean {
  return /^(true|yes|1)$/i.test(w.attrs.hidden ?? '');
}

/** Report embedded views whose world or node does not exist. */
function checkViews(blocks: Block[], ctx: Ctx) {
  for (const b of blocks) {
    if (b.t === 'view') {
      const w = viewWorld(ctx.worlds, b.world, b.line);
      if (!w) {
        const message = b.world ? `Embedded view: unknown world "${b.world}"` : 'Embedded view: the document has no world to show';
        ctx.diagnostics.push({ line: b.line, message, severity: 'error' });
      } else if (b.path && findNodeIn(w, b.path) < 0) {
        ctx.diagnostics.push({ line: b.line, message: `Embedded view: no node "${b.path}" in world "${w.id}"`, severity: 'error' });
      }
    } else if (b.t === 'quote' || b.t === 'callout' || b.t === 'details') checkViews(b.blocks, ctx);
    else if (b.t === 'list') for (const it of b.items) checkViews(it.sub, ctx);
    else if (b.t === 'footnotes') for (const f of b.items) checkViews(f.blocks, ctx);
  }
}

/** The world a view or ref targets: by id, else the nearest preceding world, else the first. */
export function viewWorld(worlds: World[], id: string | null, line: number): World | null {
  if (id) return worlds.find((w) => w.id === id) ?? null;
  let best: World | null = null;
  for (const w of worlds) if (w.start < line) best = w;
  return best ?? worlds[0] ?? null;
}

/** Same lookup as `findNode` in index.ts (kept here to avoid an import cycle). */
export function findNodeIn(world: World, ref: string): number {
  const exact = world.nodes.findIndex((n) => n.path === ref);
  if (exact >= 0) return exact;
  const byId = new Map<string, number>();
  for (const n of world.nodes) if (n.idx) byId.set(n.id, byId.has(n.id) ? -1 : n.idx);
  return resolveRef(world.nodes, byId, 0, ref);
}
