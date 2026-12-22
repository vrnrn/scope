export const HUES: Record<string, string> = {
  indigo: '#6366f1',
  blue: '#3b82f6',
  sky: '#0ea5e9',
  violet: '#8b5cf6',
  purple: '#a855f7',
  teal: '#14b8a6',
  emerald: '#10b981',
  green: '#22c55e',
  lime: '#84cc16',
  slate: '#64748b',
  gray: '#9ca3af',
  neutral: '#8a8a8a',
  amber: '#f59e0b',
  yellow: '#eab308',
  orange: '#f97316',
  red: '#ef4444',
  rose: '#f43f5e',
  pink: '#ec4899',
  cyan: '#06b6d4',
};

export type Theme = {
  dark: boolean;
  bg: string;
  grid: string;
  text: string;
  muted: string;
  edge: string;
  edgeLabelBg: string;
  focus: string;
  font: string;
  mono: string;
  /** How strongly boxes take their kind's colour: 1 is the default, 2 twice as strong. */
  tint: number;
};

export const LIGHT: Theme = {
  dark: false,
  bg: '#f7f7f5',
  grid: 'rgba(0,0,0,0.05)',
  text: '#1d2026',
  muted: '#6b7280',
  edge: '#7c8491',
  edgeLabelBg: 'rgba(247,247,245,0.92)',
  focus: '#2563eb',
  font: 'Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  mono: 'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace',
  tint: 1,
};

export const DARK: Theme = {
  ...LIGHT,
  dark: true,
  bg: '#101215',
  grid: 'rgba(255,255,255,0.045)',
  text: '#e8e9ec',
  muted: '#9aa1ad',
  edge: '#8a93a3',
  edgeLabelBg: 'rgba(16,18,21,0.9)',
  focus: '#60a5fa',
};

export type Paint = { fill: string; inner: string; stroke: string; accent: string };

const paintCache = new Map<string, Paint>();

export function paintFor(hue: string, theme: Theme): Paint {
  const key = `${hue}|${theme.dark}|${theme.bg}|${theme.tint}`;
  const t = theme.tint;
  let p = paintCache.get(key);
  if (p) return p;
  const base = parseHex(HUES[hue] ?? (hue.startsWith('#') ? hue : HUES.slate));
  const bg = parseHex(theme.bg);
  if (theme.dark) {
    p = {
      fill: hex(mix(base, bg, 1 - 0.16 * t)),
      inner: hex(mix(base, bg, 1 - 0.08 * t)),
      stroke: hex(mix(base, bg, 0.45)),
      accent: hex(mix(base, [255, 255, 255], 0.35)),
    };
  } else {
    p = {
      fill: hex(mix(base, [255, 255, 255], 1 - 0.1 * t)),
      inner: hex(mix(base, [255, 255, 255], 1 - 0.045 * t)),
      stroke: hex(mix(base, [255, 255, 255], 0.42)),
      accent: hex(mix(base, [0, 0, 0], 0.25)),
    };
  }
  paintCache.set(key, p);
  return p;
}

function parseHex(h: string): [number, number, number] {
  let s = h.replace('#', '');
  if (s.length === 3) s = s.replace(/./g, (c) => c + c);
  const n = parseInt(s.slice(0, 6), 16);
  if (Number.isNaN(n)) return [128, 128, 128];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mix(a: number[], b: number[], t: number): number[] {
  return a.map((v, i) => v * (1 - t) + b[i] * t);
}

function hex(c: number[]): string {
  return '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
}

/** Read overrides from CSS custom properties on an element. */
export function themeFromElement(el: Element, base: Theme): Theme {
  const cs = getComputedStyle(el);
  const v = (n: string) => cs.getPropertyValue(n).trim();
  return {
    ...base,
    bg: v('--scope-bg') || base.bg,
    text: v('--scope-fg') || base.text,
    muted: v('--scope-muted') || base.muted,
    edge: v('--scope-edge') || base.edge,
    focus: v('--scope-accent') || base.focus,
    font: v('--scope-font') || base.font,
    mono: v('--scope-mono') || base.mono,
    tint: Math.max(0, Math.min(5, Number(v('--scope-tint') || base.tint))) || base.tint,
  };
}
