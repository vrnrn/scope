import type { Block, Diagnostic, Inline, ScopeDoc, World } from './types.ts';
import { parseInline } from './inline.ts';
import { parseAttrs, parseWorld, slug, type SrcLine } from './world.ts';

const WORLD_OPEN = /^:::\s*(.*?)\s*(\{[^}]*\})?\s*$/;

/** Parse a whole .scope document. Never throws; problems become diagnostics. */
export function parse(src: string): ScopeDoc {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const meta: Record<string, string> = {};
  const blocks: Block[] = [];
  const worlds: World[] = [];
  const diagnostics: Diagnostic[] = [];
  const headingIds = new Set<string>();
  let i = 0;

  // Front matter
  if (lines[0]?.trim() === '---') {
    let j = 1;
    while (j < lines.length && lines[j].trim() !== '---') {
      const m = /^([\w-]+)\s*:\s*(.*)$/.exec(lines[j]);
      if (m) meta[m[1]] = m[2].trim().replace(/^"(.*)"$/, '$1');
      j++;
    }
    if (j < lines.length) i = j + 1;
  }

  let para: string[] = [];
  let paraLine = 0;
  const flushPara = () => {
    if (para.length) {
      blocks.push({ t: 'para', c: parseInline(para.join(' ')), line: paraLine });
      para = [];
    }
  };

  while (i < lines.length) {
    const raw = lines[i];
    const line = i + 1;
    const t = raw.trim();

    if (!t) {
      flushPara();
      i++;
      continue;
    }

    // Comment: <!-- ... --> (may span lines; never rendered)
    if (t.startsWith('<!--')) {
      flushPara();
      let j = i;
      while (j < lines.length && !lines[j].includes('-->')) j++;
      i = j + 1;
      continue;
    }

    // World block
    const wm = t.startsWith(':::') && t !== ':::' ? WORLD_OPEN.exec(t) : null;
    if (wm) {
      flushPara();
      const title = wm[1] || 'Untitled';
      const attrs = wm[2] ? parseAttrs(wm[2]) : {};
      const body: SrcLine[] = [];
      let j = i + 1;
      while (j < lines.length && lines[j].trim() !== ':::') {
        body.push({ text: lines[j].replace(/\s+$/, ''), line: j + 1 });
        j++;
      }
      if (j >= lines.length) {
        diagnostics.push({ line, message: 'World is not closed with ":::"', severity: 'error' });
      }
      const w = parseWorld(title, attrs, body, line, Math.min(j + 1, lines.length));
      // Ensure unique world ids
      let id = w.id;
      let k = 2;
      while (worlds.some((x) => x.id === id)) id = `${w.id}-${k++}`;
      w.id = id;
      worlds.push(w);
      diagnostics.push(...w.diagnostics);
      blocks.push({ t: 'world', world: w, line });
      i = j + 1;
      continue;
    }

    // Fenced code
    const fm = /^(```+|~~~+)\s*([\w+-]*)/.exec(t);
    if (fm) {
      flushPara();
      const fence = fm[1];
      const body: string[] = [];
      let j = i + 1;
      while (j < lines.length && !lines[j].trim().startsWith(fence)) {
        body.push(lines[j]);
        j++;
      }
      blocks.push({ t: 'code', lang: fm[2], v: body.join('\n'), line });
      i = j + 1;
      continue;
    }

    // Heading
    const hm = /^(#{1,6})\s+(.*)$/.exec(t);
    if (hm) {
      flushPara();
      let id = slug(hm[2]);
      let k = 2;
      while (headingIds.has(id)) id = `${slug(hm[2])}-${k++}`;
      headingIds.add(id);
      blocks.push({ t: 'heading', level: hm[1].length, c: parseInline(hm[2]), line, id });
      i++;
      continue;
    }

    // Rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) {
      flushPara();
      blocks.push({ t: 'rule', line });
      i++;
      continue;
    }

    // Lists
    const lm = /^([-*+]|\d+[.)])\s+/.exec(t);
    if (lm) {
      flushPara();
      const ordered = /\d/.test(lm[1]);
      const items: Inline[][] = [];
      let cur: string[] = [];
      let j = i;
      while (j < lines.length) {
        const lt = lines[j].trim();
        const im = /^([-*+]|\d+[.)])\s+(.*)$/.exec(lt);
        if (im && /\d/.test(im[1]) === ordered) {
          if (cur.length) items.push(parseInline(cur.join(' ')));
          cur = [im[2]];
        } else if (lt && /^\s+/.test(lines[j]) && cur.length) {
          cur.push(lt); // continuation line
        } else break;
        j++;
      }
      if (cur.length) items.push(parseInline(cur.join(' ')));
      blocks.push({ t: 'list', ordered, items, line });
      i = j;
      continue;
    }

    // Quote
    if (t.startsWith('>')) {
      flushPara();
      const body: string[] = [];
      let j = i;
      while (j < lines.length && lines[j].trim().startsWith('>')) {
        body.push(lines[j].trim().replace(/^>\s?/, ''));
        j++;
      }
      blocks.push({ t: 'quote', c: parseInline(body.join(' ')), line });
      i = j;
      continue;
    }

    // Table
    if (t.startsWith('|') && /^\|?\s*:?-{2,}/.test(lines[i + 1]?.trim() ?? '')) {
      flushPara();
      const cells = (l: string) =>
        l
          .trim()
          .replace(/^\||\|$/g, '')
          .split('|')
          .map((c) => parseInline(c.trim()));
      const head = cells(t);
      const rows: Inline[][][] = [];
      let j = i + 2;
      while (j < lines.length && lines[j].trim().startsWith('|')) {
        rows.push(cells(lines[j]));
        j++;
      }
      blocks.push({ t: 'table', head, rows, line });
      i = j;
      continue;
    }

    if (!para.length) paraLine = line;
    para.push(t);
    i++;
  }
  flushPara();

  return { meta, blocks, worlds, diagnostics };
}
