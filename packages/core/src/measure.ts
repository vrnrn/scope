/** Width of `text` at font `size` (in layout units). */
export type Measurer = (text: string, size: number, bold: boolean, mono: boolean) => number;

/** Deterministic, DOM-free approximation (used in Node and tests). */
export const approxMeasure: Measurer = (text, size, bold, mono) => {
  if (mono) return text.length * size * 0.6;
  let w = 0;
  for (const ch of text) {
    if ('il.,:;|!\'`'.includes(ch)) w += 0.28;
    else if ('fjrt()[]{} '.includes(ch)) w += 0.36;
    else if ('mwMW@'.includes(ch)) w += 0.84;
    else if (ch >= 'A' && ch <= 'Z') w += 0.66;
    else w += 0.54;
  }
  return w * size * (bold ? 1.06 : 1);
};

/** Break `text` into lines of at most `maxW`. Measures words, not every growing line: large worlds hold thousands of notes. */
export function wrap(text: string, maxW: number, size: number, measure: Measurer, bold = false, mono = false): string[] {
  const width = (t: string) => measure(t, size, bold, mono);
  const out: string[] = [];
  if (!text.includes('\n') && width(text) <= maxW) return text.trim() ? [text.trim().replace(/\s+/g, ' ')] : [];
  const space = width('n n') - 2 * width('n');
  for (const para of text.split('\n')) {
    const words = para.split(/\s+/).filter(Boolean);
    let line: string[] = [];
    let used = 0;
    const flush = () => {
      // the sum of its words can differ from the line by some kerning: what sticks out moves on
      const over: string[] = [];
      while (line.length > 1 && width(line.join(' ')) > maxW) over.unshift(line.pop()!);
      if (line.length) out.push(line.join(' '));
      line = over;
      used = over.reduce((t, w, i) => t + width(w) + (i ? space : 0), 0);
    };
    for (let w of words) {
      let ww = width(w);
      while (line.length && used + space + ww > maxW) flush();
      // hard-break absurdly long words
      while (ww > maxW * 1.4 && w.length > 8) {
        let k = w.length - 1;
        while (k > 1 && width(w.slice(0, k)) > maxW) k--;
        out.push(w.slice(0, k));
        w = w.slice(k);
        ww = width(w);
      }
      used += (line.length ? space : 0) + ww;
      line.push(w);
    }
    while (line.length) flush();
  }
  return out;
}

/** One line of monospace `text` cut to `maxW`, ending in … when something was left out. */
export function fitLine(text: string, maxW: number, size: number, measure: Measurer): string {
  if (measure(text, size, false, true) <= maxW) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (measure(`${text.slice(0, mid)}…`, size, false, true) <= maxW) lo = mid;
    else hi = mid - 1;
  }
  return `${text.slice(0, lo).trimEnd()}…`;
}
