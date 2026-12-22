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

export function wrap(text: string, maxW: number, size: number, measure: Measurer, bold = false, mono = false): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    const words = para.split(/\s+/).filter(Boolean);
    let cur = '';
    for (const w of words) {
      const next = cur ? `${cur} ${w}` : w;
      if (cur && measure(next, size, bold, mono) > maxW) {
        out.push(cur);
        cur = w;
      } else cur = next;
      // hard-break absurdly long words
      while (measure(cur, size, bold, mono) > maxW * 1.4 && cur.length > 8) {
        let k = cur.length - 1;
        while (k > 1 && measure(cur.slice(0, k), size, bold, mono) > maxW) k--;
        out.push(cur.slice(0, k));
        cur = cur.slice(k);
      }
    }
    if (cur) out.push(cur);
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
