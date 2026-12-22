// Concepts drawn by how they behave: a queue fills, a breaker opens, a cache answers from the front.
//
// One vocabulary for all of them, so that knowing one is knowing the rest:
//   blue dot = a request · orange block = work that waits · green = done or kept · red = lost · dashed = not there
//
// Every figure is a pure function of a clock (seconds) and a state, drawn in a W × H area. A still figure is
// the same function at the moment in `POSE`, so nothing moves until the viewer passes a running clock.
import type { FigureState } from '@scope/core';
import type { Theme } from './theme.ts';

/** What each colour stands for. Hosts that change `HUES` may change these too: they must stay easy to tell apart. */
export const FIGURE_HUES = { request: '#3b82f6', waiting: '#f97316', done: '#10b981', lost: '#ef4444' };

export const FIGURE_W = 176;
export const FIGURE_H = 64;

const TAU = Math.PI * 2;
const clamp = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const mix = (a: number, b: number, p: number) => a + (b - a) * p;
/** where `p` is on its way from a to b, 0..1 */
const seg = (p: number, a: number, b: number) => clamp((p - a) / (b - a));
const ease = (p: number) => ((p = clamp(p)), p * p * (3 - 2 * p));
/** a steady pseudo-random number in 0..1 for step n */
const rnd = (n: number) => {
  const v = Math.sin(n * 127.1 + 11.7) * 43758.5453;
  return v - Math.floor(v);
};

type Tone = { line: string; soft: string; fill: string };
type Colors = { line: string; faint: string; ink: string; bg: string; blue: Tone; orange: Tone; green: Tone; red: Tone };

const cache = new WeakMap<Theme, Colors>();
function colorsFor(t: Theme): Colors {
  let c = cache.get(t);
  if (c) return c;
  const tone = (hue: string): Tone => ({ line: hue, soft: hue + (t.dark ? '85' : '70'), fill: hue + (t.dark ? '30' : '20') });
  c = { line: t.edge, faint: t.edge + '66', ink: t.text, bg: t.bg, blue: tone(FIGURE_HUES.request), orange: tone(FIGURE_HUES.waiting), green: tone(FIGURE_HUES.done), red: tone(FIGURE_HUES.lost) };
  cache.set(t, c);
  return c;
}

type Pt = [number, number];
type BoxStyle = { fill?: string; stroke?: string; dash?: number[]; r?: number; lw?: number };

/** The few marks every figure is made of. */
class Pen {
  readonly x: CanvasRenderingContext2D;
  readonly c: Colors;
  /** pixels per unit: hairlines stay visible when the figure is small */
  readonly u: number;
  constructor(x: CanvasRenderingContext2D, c: Colors, u: number) {
    this.x = x;
    this.c = c;
    this.u = u;
  }
  stroke(color: string, w = 1.3, dash?: number[]) {
    const { x } = this;
    x.strokeStyle = color;
    x.lineWidth = Math.max(w, 0.8 / this.u);
    if (dash) x.setLineDash(dash);
    x.stroke();
    if (dash) x.setLineDash([]);
  }
  line(pts: Pt[], color = this.c.line, w = 1.3, dash?: number[]) {
    const { x } = this;
    x.beginPath();
    pts.forEach(([a, b], i) => (i ? x.lineTo(a, b) : x.moveTo(a, b)));
    this.stroke(color, w, dash);
  }
  box(X: number, Y: number, w: number, h: number, s: BoxStyle) {
    const { x } = this;
    x.beginPath();
    x.roundRect(X, Y, w, h, s.r ?? 5);
    if (s.fill) {
      x.fillStyle = s.fill;
      x.fill();
    }
    if (s.stroke) this.stroke(s.stroke, s.lw, s.dash);
  }
  /** a service: plain, failed, or not there at all */
  service(X: number, Y: number, w: number, h: number, as: 'ok' | 'bad' | 'gone' = 'ok') {
    const t = as === 'ok' ? this.c.blue : this.c.red;
    this.box(X, Y, w, h, { fill: as === 'gone' ? undefined : t.fill, stroke: t.line, dash: as === 'gone' ? [3.5, 2.5] : undefined });
  }
  dot(X: number, Y: number, color = this.c.blue.line, r = 3.6) {
    const { x } = this;
    x.beginPath();
    x.arc(X, Y, r, 0, TAU);
    x.fillStyle = color;
    x.fill();
  }
  ring(X: number, Y: number, r: number, color: string, w = 1.3, from = 0, to = 1) {
    if (to <= from) return;
    this.x.beginPath();
    this.x.arc(X, Y, r, -TAU / 4 + from * TAU, -TAU / 4 + to * TAU);
    this.stroke(color, w);
  }
  /** a piece of work that waits, centred on X, Y */
  item(X: number, Y: number, color = this.c.orange.line) {
    this.box(X - 4.5, Y - 5.5, 9, 11, { fill: color, r: 2.2 });
  }
  cross(X: number, Y: number, r = 4) {
    this.line([[X - r, Y - r], [X + r, Y + r]], this.c.red.line, 2);
    this.line([[X + r, Y - r], [X - r, Y + r]], this.c.red.line, 2);
  }
  /** a store, filled up to `level` */
  store(X: number, Y: number, w: number, h: number, t: Tone, level = 0, dash?: number[]) {
    const { x } = this;
    const e = Math.min(5, h * 0.16);
    const body = () => {
      x.beginPath();
      x.ellipse(X + w / 2, Y + e, w / 2, e, 0, Math.PI, TAU);
      x.lineTo(X + w, Y + h - e);
      x.ellipse(X + w / 2, Y + h - e, w / 2, e, 0, 0, Math.PI);
      x.closePath();
    };
    body();
    if (!dash) {
      x.fillStyle = t.fill;
      x.fill();
    }
    if (level > 0) {
      x.save();
      x.clip();
      x.fillStyle = t.soft;
      x.fillRect(X, Y + h - (h - 2 * e) * level, w, h);
      x.restore();
      body();
    }
    this.stroke(t.line, 1.3, dash);
    x.beginPath();
    x.ellipse(X + w / 2, Y + e, w / 2, e, 0, 0, Math.PI);
    this.stroke(t.line, 1.3, dash);
  }
  fade(a: number, draw: () => void) {
    const { x } = this;
    const was = x.globalAlpha;
    x.globalAlpha = was * clamp(a);
    draw();
    x.globalAlpha = was;
  }
}

/** s: 0 calm, 1 busy, 2 failing */
type Draw = (p: Pen, t: number, s: 0 | 1 | 2) => void;
const Y = FIGURE_H / 2;
/** the number of the current round and how far it is, 0..1 */
const round = (t: number, period: number): [number, number] => [Math.floor(t / period), (t / period) % 1];

const DRAW: Record<string, Draw> = {
  queue(p, t, s) {
    const { c } = p;
    const n = [1, 5, 6][s];
    const [, q] = round(t, [1.2, 1.5, 1.6][s]);
    const step = 18;
    const head = 119;
    const go = s < 2 ? ease(seg(q, 0.55, 1)) : 0;
    p.box(16, Y - 14, 114, 28, { fill: c.orange.fill, stroke: c.orange.line, r: 7 });
    for (let i = 1; i < 6; i++) p.line([[head + 9 - i * step, Y - 4], [head + 9 - i * step, Y + 4]], c.orange.soft, 0.7);
    for (let i = 0; i < n; i++) p.item(i || s === 2 ? head - i * step + go * step : mix(head, 155, go), Y);
    if (s < 2) p.fade(seg(q, 0, 0.3), () => p.item(mix(5, head - n * step + step, go), Y));
    else p.fade(1 - seg(q, 0.5, 1), () => p.item(ease(seg(q, 0, 0.4)) * 8, Y + ease(seg(q, 0.45, 1)) * 26, c.red.line));
    p.x.beginPath();
    p.x.arc(155, Y, 13, 0, TAU);
    p.x.fillStyle = s === 2 ? c.red.fill : c.blue.fill;
    p.x.fill();
    p.stroke(s === 2 ? c.red.line : c.line);
    if (s === 2) p.cross(155, Y);
    else p.ring(155, Y, 13, c.blue.line, 2.6, 0, seg(q, 0, 0.55));
  },

  pubsub(p, t, s) {
    const { c } = p;
    const [, q] = round(t, 1.8);
    const ys = [10, 32, 54];
    p.line([[4, Y], [42, Y]]);
    for (const y of ys) p.line([[58, Y], [82, y], [106, y]]);
    p.x.beginPath();
    p.x.arc(50, Y, 8, 0, TAU);
    p.x.fillStyle = c.orange.fill;
    p.x.fill();
    p.stroke(c.orange.line);
    ys.forEach((y, i) => {
      const slow = i === 1 && s > 0;
      const down = slow && s === 2;
      const waiting = slow ? (down ? 4 : 2) : 0;
      p.box(106, y - 8, 44, 16, { fill: c.orange.fill, stroke: slow ? c.orange.line : c.orange.soft, r: 4 });
      for (let k = 0; k < waiting; k++) p.item(143 - k * 10, y);
      p.service(155, y - 8, 17, 16, down ? 'gone' : 'ok');
      if (down) p.cross(163.5, y, 3);
      const go = ease(seg(q, 0.3, 0.75));
      if (q > 0.3 && q < 0.96) {
        const end = slow ? 143 - waiting * 10 : 163;
        const at = mix(56, end, go);
        p.item(at, at < 82 ? mix(Y, y, (at - 56) / 26) : y);
      }
    });
    if (q < 0.3) p.item(mix(4, 50, ease(q / 0.3)), Y);
  },

  log(p, t, s) {
    const { c } = p;
    const step = 16;
    const [n, q] = round(t, 1.3);
    const shift = ease(seg(q, 0.5, 1)) * step;
    p.x.save();
    p.x.beginPath();
    p.x.rect(2, 0, FIGURE_W - 4, FIGURE_H);
    p.x.clip();
    p.x.translate(-shift, 0);
    for (let i = 0; i < 11; i++) {
      const old = i < 2;
      p.fade(old ? 0.45 : 1, () => p.box(8 + i * step, 12, 13, 20, { fill: (n + i) % 4 ? c.orange.fill : c.orange.soft, stroke: c.orange.line, r: 2.5, dash: old ? [2, 2] : undefined }));
    }
    p.x.restore();
    // readers step forward as the tape moves; one that keeps up stays where it is
    const reader = (X: number, color: string, lost = false) => {
      p.x.beginPath();
      p.x.moveTo(X, 37);
      p.x.lineTo(X + 5.5, 46);
      p.x.lineTo(X - 5.5, 46);
      p.x.closePath();
      p.x.fillStyle = color;
      p.x.fill();
      if (lost) p.cross(X, 55, 3);
      else p.line([[X, 46], [X, 54]], color, 1.6);
    };
    reader(158, c.blue.line);
    if (s === 0) reader(142, c.blue.line);
    else if (s === 1) reader(78, c.orange.line);
    else reader(14, c.red.line, true);
  },

  cache(p, t, s) {
    const { c } = p;
    const [n, q] = round(t, 1.7);
    const miss = s === 2 || (s === 1 ? n % 5 === 1 || n % 5 === 3 : n % 6 === 5);
    const hit = (n * 4) % 9;
    p.line([[4, Y], [58, Y]]);
    p.line([[102, Y], [136, Y]], s === 2 ? c.red.line : c.line, [1, 1.8, 3.4][s]);
    p.box(58, Y - 23, 44, 46, { fill: c.green.fill, stroke: c.green.line, r: 6 });
    for (let i = 0; i < 9; i++) {
      const hot = i === hit && (miss ? q > 0.8 : q > 0.32 && q < 0.7);
      p.box(63.5 + (i % 3) * 11.8, Y - 17.5 + Math.floor(i / 3) * 11.8, 9.2, 9.2, { r: 2.2, fill: hot ? c.blue.line : s < 2 ? c.green.soft : undefined, stroke: s === 2 && !hot ? c.green.soft : undefined, lw: 1 });
    }
    p.store(136, Y - 21, 34, 42, s === 2 ? c.red : c.green, s === 2 ? 0 : 0.6);
    const X = miss ? (q < 0.45 ? mix(4, 136, ease(q / 0.45)) : mix(136, 4, ease(seg(q, 0.58, 1)))) : q < 0.4 ? mix(4, 58, ease(q / 0.4)) : mix(58, 4, ease(seg(q, 0.55, 1)));
    if (X < 56 || X > 104) p.dot(X, Y, miss ? c.orange.line : c.blue.line);
  },

  replicas(p, t, s) {
    const { c } = p;
    const [, q] = round(t, 1.6);
    const grow = ease(seg(q, 0.5, 0.9));
    const bend = (y: number): Pt[] => [[50, Y], [80, Y], [96, y], [126, y]];
    p.line(bend(16), c.line, 1.3, s === 2 ? [3, 3] : undefined);
    p.line(bend(48), c.line, 1.3, s === 2 ? [3, 3] : undefined);
    if (s === 2) {
      p.store(16, Y - 19, 34, 38, c.red, 0, [3.5, 2.5]);
      p.cross(33, Y + 2, 5);
      p.line([[143, 30], [143, 39]], c.green.line, 1.6);
      p.dot(143, mix(31, 38, ease(q)), c.blue.line, 2.8);
    } else p.store(16, Y - 19, 34, 38, c.green, 0.8);
    p.store(126, 3, 34, 23, c.green, s === 2 ? 0.8 : 0.74 + grow * 0.06);
    p.store(126, 39, 34, 23, s === 1 ? c.orange : c.green, s === 1 ? 0.3 : s === 2 ? 0.76 : 0.74 + grow * 0.06);
    if (s === 2) p.box(121, -1, 44, 31, { stroke: c.green.line, r: 6, lw: 1.8 });
    const travel = (y: number, a: number, color: string) => {
      const X = mix(50, 126, a);
      p.dot(X, X < 80 ? Y : X < 96 ? mix(Y, y, (X - 80) / 16) : y, color, 3.2);
    };
    if (s < 2 && q < 0.6) travel(16, ease(q / 0.6), c.blue.line);
    if (s === 0 && q < 0.6) travel(48, ease(q / 0.6), c.blue.line);
    if (s === 1) for (let i = 0; i < 3; i++) travel(48, clamp(0.12 + i * 0.27 + q * 0.27), c.orange.line);
  },

  shards(p, t, s) {
    const { c } = p;
    const [n, q] = round(t, 0.95);
    const to = s === 1 ? (rnd(n) < 0.7 ? 2 : Math.floor(rnd(n + 9) * 4)) : Math.floor(rnd(n) * 4);
    const levels = s === 1 ? [0.4, 0.45, 1, 0.38] : [0.55, 0.62, 0.5, 0.6];
    p.line([[4, 11], [153, 11]]);
    for (let i = 0; i < 4; i++) {
      const X = 32 + i * 36;
      const gone = s === 2 && i === 1;
      const hot = s === 1 && i === 2;
      p.line([[X + 13, 11], [X + 13, 24]], c.line, 1.3, gone ? [2.5, 2.5] : undefined);
      p.store(X, 24, 26, 36, gone ? c.red : hot ? c.orange : c.green, gone ? 0 : levels[i], gone ? [3.5, 2.5] : undefined);
      if (gone) p.cross(X + 13, 44, 4.5);
    }
    const X = 45 + to * 36;
    const lost = s === 2 && to === 1;
    const along = ease(seg(q, 0, 0.6));
    const drop = ease(seg(q, 0.6, lost ? 0.8 : 0.95));
    if (q < 0.95) p.fade(lost ? 1 - seg(q, 0.7, 0.9) : 1, () => p.dot(mix(4, X, along), mix(11, lost ? 20 : 30, drop), lost && q > 0.6 ? c.red.line : c.blue.line));
  },

  balancer(p, t, s) {
    const { c } = p;
    const [n, q] = round(t, [0.95, 0.55, 0.6][s]);
    const up = s === 2 ? [0, 2] : [0, 1, 2];
    const to = up[n % up.length];
    const was = up[(n + up.length - 1) % up.length];
    const ys = [10, 32, 54];
    const load = [0.3, 0.8, 1][s];
    const X = 46;
    p.line([[4, Y], [X - 11, Y]]);
    ys.forEach((y, i) => {
      const gone = s === 2 && i === 1;
      const a = Math.atan2(y - Y, 118 - X);
      p.line([[X + Math.cos(a) * 11, Y + Math.sin(a) * 11], [118, y]], i === to ? c.blue.line : c.line, i === to ? 1.8 : 1, gone ? [3, 3] : undefined);
      if (gone) {
        p.service(118, y - 9, 54, 18, 'gone');
        p.cross(145, y);
        return;
      }
      const full = load > 0.95;
      const tone = full ? c.orange : c.blue;
      p.x.save();
      p.box(118, y - 9, 54, 18, { fill: tone.fill });
      p.x.clip();
      p.x.fillStyle = tone.soft;
      p.x.fillRect(118, y - 9, 54 * clamp(load + Math.sin(t * 2 + i * 2) * 0.05), 18);
      p.x.restore();
      p.box(118, y - 9, 54, 18, { stroke: tone.line });
    });
    const turn = mix(Math.atan2(ys[was] - Y, 118 - X), Math.atan2(ys[to] - Y, 118 - X), ease(q / 0.3));
    p.ring(X, Y, 11, c.blue.line);
    p.line([[X - Math.cos(turn) * 5, Y - Math.sin(turn) * 5], [X + Math.cos(turn) * 6, Y + Math.sin(turn) * 6]], c.blue.line, 2.4);
    if (q < 0.3) p.dot(mix(4, X - 13, q / 0.3), Y, c.blue.line, 3.2);
    else p.dot(mix(X + 11, 116, ease(seg(q, 0.3, 1))), mix(Y, ys[to], ease(seg(q, 0.3, 1))), c.blue.line, 3.2);
  },

  gateway(p, t, s) {
    const { c } = p;
    const [n, q] = round(t, 1.25);
    const turned = s === 2 || (s === 1 && n % 2 === 0);
    const ys = [10, 32, 54];
    const to = ys[n % 3];
    p.line([[4, Y], [56, Y]]);
    for (const y of ys) {
      p.line([[70, Y], [96, y], [130, y]], s === 2 ? c.faint : c.line);
      p.fade(s === 2 ? 0.45 : 1, () => p.service(130, y - 8, 40, 16));
    }
    p.box(56, 5, 14, 54, { fill: s === 2 ? c.red.fill : c.blue.fill, stroke: s === 2 ? c.red.line : c.blue.line, dash: s === 2 ? [3.5, 2.5] : undefined, r: 4 });
    if (s === 2) p.cross(63, Y, 4.5);
    else {
      const seen = q > 0.36 && q < 0.7;
      p.dot(63, 14, seen ? (turned ? c.red.line : c.green.line) : c.faint, 3);
      p.box(60, Y - 6, 6, 12, { fill: seen && !turned ? undefined : c.blue.soft, r: 2 });
    }
    if (q < 0.4) p.dot(mix(4, 51, ease(q / 0.4)), Y);
    else if (turned) p.fade(1 - seg(q, 0.85, 1), () => p.dot(mix(51, 4, ease(seg(q, 0.46, 1))), Y, c.red.line));
    else {
      const X = mix(63, 130, ease(seg(q, 0.4, 0.95)));
      if (q < 0.95) p.dot(X, X < 70 ? Y : X < 96 ? mix(Y, to, (X - 70) / 26) : to);
    }
  },

  cdn(p, t, s) {
    const { c } = p;
    const [n, q] = round(t, 1.5);
    const ends: Pt[] = [[46, 12], [130, 52], [46, 52], [130, 12]];
    ends.forEach(([X, y], i) => {
      const side = X < 88 ? -1 : 1;
      p.line([[88 + side * 9, Y + (y < Y ? -4 : 4)], [X - side * 9, y]], s === 2 ? c.red.soft : c.line, 1.1, s === 1 ? undefined : [3, 3]);
      p.line([[X + side * 9, y], [X + side * 34, y]]);
      p.box(X - 9, y - 8, 18, 16, { fill: c.green.fill, stroke: c.green.line, r: 4 });
      p.box(X - 4.5, y - 4, 9, 8, { fill: s === 1 && (i + 4 - (n % 4)) % 4 > 1 ? undefined : c.green.soft, stroke: c.green.soft, lw: 0.8, r: 2 });
      p.box(X + side * 38 - 4, y - 4, 8, 8, { fill: c.line, r: 4 });
      if (s === 1 && i === n % 4) {
        const a = ease(q / 0.8);
        if (q < 0.8) p.dot(mix(88 + side * 9, X, a), mix(Y + (y < Y ? -4 : 4), y, a), c.orange.line, 3.2);
      } else if (i === n % 4 || i === (n + 1) % 4) {
        const back = q > 0.5;
        const a = back ? 1 - ease(seg(q, 0.5, 1)) : ease(q / 0.5);
        p.dot(X + side * mix(34, 11, a), y, back ? c.green.line : c.blue.line, 3.2);
      }
    });
    p.x.beginPath();
    p.x.arc(88, Y, 10, 0, TAU);
    p.x.fillStyle = s === 2 ? c.red.fill : c.blue.fill;
    p.x.fill();
    p.stroke(s === 2 ? c.red.line : c.blue.line, 1.3, s === 2 ? [3.5, 2.5] : undefined);
    if (s === 2) p.cross(88, Y);
  },

  socket(p, t, s) {
    const { c } = p;
    p.service(4, 14, 30, 36);
    p.service(142, 14, 30, 36);
    if (s === 2) {
      const [, q] = round(t, 1.5);
      const reach = ease(seg(q, 0, 0.45)) * (1 - ease(seg(q, 0.6, 0.95)));
      for (const y of [26, 38]) {
        p.line([[34, y], [mix(56, 82, reach), y]], c.red.line, 1.6);
        p.line([[108, y], [142, y]], c.faint, 1.3, [3, 3]);
      }
      p.dot(mix(56, 82, reach), Y, c.orange.line, 3.2);
      p.cross(95, Y, 4);
      return;
    }
    p.line([[34, 26], [142, 26]], c.blue.line, 1.6);
    p.line([[34, 38], [142, 38]], c.blue.line, 1.6);
    const n = s ? 5 : 1;
    for (let i = 0; i < n; i++) {
      const a = (t / 1.8 + i / n) % 1;
      const b = (t / 1.8 + 0.5 + (i + 0.4) / n) % 1;
      p.dot(mix(38, 138, a), 26, c.blue.line, 3.4);
      p.dot(mix(138, 38, b), 38, c.green.line, 3.4);
    }
  },

  breaker(p, t, s) {
    const { c } = p;
    const y = 27;
    const [n, q] = round(t, 1.1);
    const open = s === 2;
    p.line([[4, y], [58, y]]);
    p.line([[94, y], [130, y]], open ? c.faint : c.line);
    p.service(130, y - 14, 42, 28, open ? 'gone' : 'ok');
    const a = open ? -0.62 : 0;
    p.line([[58, y], [58 + 36 * Math.cos(a), y + 36 * Math.sin(a)]], open ? c.red.line : c.ink, 2.8);
    p.dot(58, y, c.ink, 3.4);
    p.dot(94, y, c.ink, 3.4);
    const failed = s === 0 ? 0 : s === 1 ? [1, 2, 2, 0][n % 4] : 3;
    for (let i = 0; i < 3; i++) p.dot(65 + i * 11, 53, i < failed ? c.red.line : c.faint, 3.2);
    if (open) {
      const back = q > 0.5;
      p.dot(mix(4, 50, back ? 1 - ease((q - 0.5) / 0.5) : ease(q / 0.5)), y, back ? c.orange.line : c.blue.line);
    } else if (q < 0.7) p.dot(mix(4, 128, ease(q / 0.7)), y);
    else if (s === 1 && n % 4 < 2) p.cross(151, y);
  },

  retry(p, t, s) {
    const { c } = p;
    const wait = [0.35, 0.7, 1.4];
    const width = [18, 34, 62];
    const fails = [0, 2, 3][s];
    const starts: number[] = [];
    let end = 0;
    for (let i = 0; i <= Math.min(fails, 2); i++) {
      starts.push(end);
      end += 0.5 + (i < fails ? wait[i] : 0);
    }
    const u = t % (end + 0.9);
    const y = 14;
    const base = 55;
    p.line([[30, y], [146, y]]);
    p.service(4, y - 11, 26, 22);
    p.service(146, y - 11, 26, 22, s === 2 ? 'bad' : 'ok');
    let X = 30;
    for (let i = 0; i < 3; i++) {
      const live = i < starts.length && u >= starts[i];
      const arc = (to: number, color: string, w: number) => {
        p.x.beginPath();
        p.x.ellipse(X + width[i] / 2, base, width[i] / 2, width[i] * 0.42, 0, Math.PI, Math.PI + Math.PI * to);
        p.stroke(color, w);
      };
      arc(1, c.faint, 1.3);
      const done = live && i < fails ? seg(u, starts[i] + 0.5, starts[i] + 0.5 + wait[i]) : 0;
      if (done > 0) arc(done, c.orange.line, 2.2);
      p.dot(X, base, !live ? (i > fails ? c.faint : c.line) : i < fails ? c.red.line : c.green.line, 3.4);
      X += width[i];
    }
    if (s === 2) p.box(X - 5, base - 5, 10, 10, { stroke: c.red.line, fill: u > end ? c.red.line : c.red.fill, r: 2.5 });
    starts.forEach((a, i) => {
      const q = (u - a) / 0.5;
      if (q < 0 || q >= 1) return;
      if (i >= fails) p.dot(mix(30, 146, ease(q)), y, c.green.line);
      else if (q < 0.55) p.dot(mix(30, 146, ease(q / 0.55)), y);
      else p.cross(138, y);
    });
  },

  limiter(p, t, s) {
    const { c } = p;
    const [, q] = round(t, [1.3, 0.8, 1.1][s]);
    const y = 50;
    const tokens = [5, 1, 0][s];
    const gate = 88;
    p.line([[4, y], [gate - 8, y]]);
    p.line([[gate + 8, y], [172, y]], s === 2 ? c.faint : c.line);
    // the bucket
    p.x.beginPath();
    p.x.moveTo(gate - 22, 6);
    p.x.lineTo(gate - 17, 34);
    p.x.lineTo(gate + 17, 34);
    p.x.lineTo(gate + 22, 6);
    p.x.fillStyle = c.green.fill;
    p.x.fill();
    p.stroke(c.green.line, 1.5);
    const spots: Pt[] = [[-9, 28], [0, 28], [9, 28], [-5, 20], [5, 20]];
    const take = s < 2 && q > 0.4;
    for (let i = 0; i < tokens; i++) {
      const last = i === tokens - 1;
      if (last && take) p.fade(1 - seg(q, 0.55, 0.65), () => p.dot(gate + mix(spots[i][0], 0, ease(seg(q, 0.4, 0.6))), mix(spots[i][1], y, ease(seg(q, 0.4, 0.6))), c.green.line, 3.2));
      else p.dot(gate + spots[i][0], spots[i][1], c.green.line, 3.2);
    }
    if (s < 2 && q > 0.6) p.dot(gate + mix(0, spots[tokens - 1][0], ease(seg(q, 0.65, 1))), mix(2, spots[tokens - 1][1], ease(seg(q, 0.65, 1))), c.green.line, 3.2);
    p.box(gate - 8, y - 8, 16, 16, { stroke: s === 2 ? c.red.line : c.green.line, fill: s === 2 ? c.red.fill : c.green.fill, r: 4 });
    if (q < 0.5) p.dot(mix(4, s === 2 ? gate - 13 : gate, ease(q / 0.5)), y);
    else if (s === 2) p.fade(1 - seg(q, 0.85, 1), () => p.dot(mix(gate - 13, 4, ease(seg(q, 0.55, 1))), y, c.red.line));
    else p.dot(mix(gate, 172, ease(seg(q, 0.55, 1))), y);
  },

  fanout(p, t, s) {
    const { c } = p;
    const [, q] = round(t, 2.4);
    const ys = [8, 24, 40, 56];
    const ends = [[0.5, 0.53, 0.5, 0.54], [0.45, 0.5, 0.82, 0.48], [0.5, 0.52, 9, 0.5]][s];
    const [a, b] = [34, 142];
    p.line([[4, Y], [a, Y]]);
    p.line([[b, Y], [172, Y]]);
    ys.forEach((y, i) => {
      const lost = s === 2 && i === 2;
      p.x.beginPath();
      p.x.moveTo(a, Y);
      p.x.bezierCurveTo(a + 16, Y, a + 12, y, a + 28, y);
      p.x.lineTo(b - 28, y);
      p.x.bezierCurveTo(b - 12, y, b - 16, Y, b, Y);
      p.stroke(c.line, 1.1, lost ? [3, 3] : undefined);
      const k = seg(q, 0.15, ends[i]);
      if (q > 0.15 && k < 1 && !lost) {
        const X = mix(a, b - 6, k);
        const out = X < a + 28 ? ease((X - a) / 28) : X > b - 28 ? 1 - ease((X - b + 28) / 28) : 1;
        p.dot(X, mix(Y, y, out), i === 2 && s === 1 ? c.orange.line : c.blue.line, 3);
      }
      if (lost && q > 0.3) p.cross(82, y, 3.6);
    });
    p.dot(b, Y, c.bg, 8);
    p.dot(a, Y, c.blue.line, 4);
    for (let i = 0; i < 4; i++) p.ring(b, Y, 8, q >= ends[i] ? c.blue.line : s === 2 && i === 2 && q > 0.3 ? c.red.line : c.faint, 3.4, i / 4 + 0.02, (i + 1) / 4 - 0.02);
    if (q < 0.15) p.dot(mix(4, a, ease(q / 0.15)), Y);
    const all = Math.max(...ends);
    if (q > all) p.dot(mix(b, 172, ease(seg(q, all + 0.02, 1))), Y);
  },

  pool(p, t, s) {
    const { c } = p;
    const [n, q] = round(t, [1.6, 1.1, 1.8][s]);
    const taken = [[0], [0, 1, 2, 4], [0, 1, 2, 3, 4, 5]][s];
    const free = s === 0 ? 1 + (n % 5) : s === 1 ? [3, 5][n % 2] : -1;
    const at = (i: number): Pt => [86 + (i % 3) * 27, i < 3 ? 19 : 45];
    p.line([[4, Y], [66, Y]]);
    p.box(68, 3, 90, 58, { stroke: c.line, r: 8 });
    for (let i = 0; i < 6; i++) {
      const [X, y] = at(i);
      const mine = i === free && q > 0.4;
      const busy = taken.includes(i) || mine;
      p.box(X - 11, y - 10, 22, 20, { fill: s === 2 ? c.orange.fill : busy ? c.blue.fill : undefined, stroke: s === 2 ? c.orange.line : busy ? c.blue.line : c.faint, r: 4 });
      if (taken.includes(i)) p.dot(X, y, s === 2 ? c.orange.line : c.blue.line);
      if (mine) p.ring(X, y, 5.5, c.blue.line, 2, 0, seg(q, 0.45, 0.95));
    }
    if (s === 2) for (let i = 0; i < 4; i++) p.dot(58 - i * 13 + Math.sin(t * 3 + i) * 0.6, Y, c.orange.line);
    else if (q < 0.4) {
      const [X, y] = at(free);
      const k = ease(q / 0.4);
      p.dot(mix(4, X, k), mix(Y, y, ease(seg(k, 0.6, 1))));
    }
  },

  batch(p, t, s) {
    const { c } = p;
    const [, q] = round(t, [3, 1.8, 3][s]);
    const fill = seg(q, 0, 0.62) * 6;
    const go = ease(seg(q, 0.7, 1));
    const back = s === 2;
    p.line([[4, Y], [54, Y]]);
    p.line([[118, Y], [140, Y]], back ? c.faint : c.line);
    p.service(140, 14, 32, 36, back ? 'bad' : 'ok');
    const tray = (dx: number, count: number, alpha: number) =>
      p.fade(alpha, () => {
        p.box(56 + dx, 10, 60, 44, { stroke: back && go > 0 ? c.red.line : c.orange.line, fill: c.orange.fill, r: 6 });
        for (let i = 0; i < 6; i++) {
          const X = 104 - (i % 3) * 18 + dx;
          const y = i < 3 ? 22 : 42;
          if (i < count) p.item(X, y, back && i === 2 ? c.red.line : c.orange.line);
          else p.box(X - 4.5, y - 5.5, 9, 11, { stroke: c.orange.soft, r: 2.2, lw: 0.8 });
        }
      });
    if (go > 0) {
      if (!back) tray(0, 0, go);
      tray(back ? Math.sin(go * Math.PI) * 18 : go * 60, 6, back ? 1 : 1 - seg(go, 0.4, 1));
    } else tray(0, Math.floor(fill), 1);
    if (fill < 6) p.item(mix(4, 50, fill % 1), Y, back && Math.floor(fill) === 2 ? c.red.line : c.orange.line);
  },

  pipeline(p, t, s) {
    const { c } = p;
    const X = (i: number) => 18 + i * 44;
    for (let i = 0; i < 4; i++) {
      const bad = s === 2 && i === 2;
      const slow = s === 1 && i === 2;
      if (i < 3) p.line([[X(i) + 14, Y], [X(i + 1) - 14, Y]], s === 2 && i > 1 ? c.faint : c.line);
      p.fade(s === 2 && i === 3 ? 0.45 : 1, () => p.box(X(i) - 14, Y - 14, 28, 28, { fill: bad ? c.red.fill : slow ? c.orange.fill : c.blue.fill, stroke: bad ? c.red.line : slow ? c.orange.line : c.blue.line }));
      if (bad) p.cross(X(i), Y, 5);
      else if (s < 2 || i < 2) {
        const q = (t / (slow ? 2.4 : 1.2) + i * 0.3) % 1;
        p.ring(X(i), Y, 6.5, c.faint, 2);
        if (s < 2 || i === 0) p.ring(X(i), Y, 6.5, slow ? c.orange.line : c.blue.line, 2, 0, q);
      }
    }
    if (s) for (let i = 0; i < (s === 1 ? 3 : 5); i++) p.item(X(2) - 20 - i * 11, 56);
    for (let i = 0; i < 3; i++) {
      if (s === 2 && i > 0) continue;
      const q = (t / (s === 1 && i === 2 ? 2.4 : 1.2) + i * 0.33) % 1;
      if (q > 0.45) p.dot(mix(X(i) + 14, X(i + 1) - 14, ease(seg(q, 0.45, 1))), Y, c.blue.line, 3);
    }
  },

  saga(p, t, s) {
    const { c } = p;
    const X = (i: number) => 22 + i * 44;
    const y = s === 2 ? 23 : Y;
    const u = t % (s === 1 ? 6 : 4.4);
    const wait = s === 1 ? 3 : 0;
    const done = (i: number) => u > 0.45 + i * 0.5 + (i > 1 ? wait : 0);
    const undo = (i: number) => s === 2 && u > 3.3 - i * 0.6;
    for (let i = 0; i < 3; i++) {
      p.line([[X(i) + 11, y], [X(i + 1) - 11, y]], s === 2 && i === 2 ? c.faint : c.line);
      if (s === 2 && i < 2) {
        const k = seg(u, 2 + (1 - i) * 0.6, 2.6 + (1 - i) * 0.6);
        const arc = (to: number, color: string, w: number) => {
          p.x.beginPath();
          p.x.ellipse((X(i) + X(i + 1)) / 2, y + 13, 22, 16, 0, 0, Math.PI * to);
          p.stroke(color, w);
        };
        arc(1, c.faint, 1.3);
        if (k > 0) arc(k, c.orange.line, 2);
      }
    }
    for (let i = 0; i < 4; i++) {
      const bad = s === 2 && i === 2;
      const ok = done(i) && !(s === 2 && i > 1);
      const back = undo(i) && i < 2;
      const tone = bad && done(2) ? c.red : back ? c.orange : ok ? c.green : null;
      p.x.beginPath();
      p.x.arc(X(i), y, 11, 0, TAU);
      if (tone) {
        p.x.fillStyle = tone.fill;
        p.x.fill();
      }
      p.stroke(tone ? tone.line : c.faint, 1.5, back ? [3, 2.5] : undefined);
      if (bad && done(2)) p.cross(X(i), y, 4);
      else if (ok && !back) p.line([[X(i) - 4.5, y], [X(i) - 1, y + 3.8], [X(i) + 5, y - 4]], c.green.line, 2);
      else if (s === 1 && i === 2 && done(1)) p.ring(X(i), y, 11, c.orange.line, 2.4, (t * 0.7) % 1, ((t * 0.7) % 1) + 0.3);
    }
    if (s !== 2) for (let i = 0; i < 3; i++) if (done(i) && !done(i + 1)) p.dot(mix(X(i) + 11, X(i + 1) - 11, seg(u, 0.45 + i * 0.5 + (i > 1 ? wait : 0), 0.95 + i * 0.5)), y, c.blue.line, 3);
  },

  scheduler(p, t, s) {
    const { c } = p;
    const period = 4;
    const q = (t / period) % 1;
    p.x.beginPath();
    p.x.arc(32, Y, 20, 0, TAU);
    p.x.fillStyle = c.blue.fill;
    p.x.fill();
    p.stroke(c.blue.line, 1.5);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU;
      p.line([[32 + Math.cos(a) * 16, Y + Math.sin(a) * 16], [32 + Math.cos(a) * 19, Y + Math.sin(a) * 19]], c.blue.line, 1.2);
    }
    const a = q * TAU * 4 - TAU / 4;
    p.line([[32, Y], [32 + Math.cos(a) * 13, Y + Math.sin(a) * 13]], c.ink, 2.2);
    p.dot(32, Y, c.ink, 2.2);
    const from = 66;
    const gap = 26;
    p.line([[from, 48], [172, 48]]);
    const now = from + q * 4 * gap;
    const len = s === 1 ? 24 : 11;
    for (let i = 0; i < 4; i++) {
      const X = from + i * gap;
      p.line([[X, 44], [X, 52]]);
      if (s === 2 && i === 2) {
        p.box(X, 20, len, 16, { stroke: c.red.line, dash: [3, 2.5], r: 3 });
        continue;
      }
      const tone = s === 1 ? c.orange : c.blue;
      p.box(X, 20, len, 16, { stroke: tone.soft, r: 3, lw: 1 });
      const w = Math.min(len, now - X);
      if (w > 1) p.box(X, 20, w, 16, { fill: tone.soft, stroke: tone.line, r: Math.min(3, w / 2) });
    }
    p.line([[now, 12], [now, 56]], c.ink, 1);
  },

  scaler(p, t, s) {
    const { c } = p;
    const wave = Math.sin(t * 1.1) * 0.5 + 0.5;
    const load = s === 0 ? 0.2 + wave * 0.12 : s === 1 ? 0.4 + wave * 0.42 : 0.97;
    const count = s === 2 ? 6 : Math.max(1, Math.round(load * 6));
    const tone = s === 2 ? c.red : load > 0.7 ? c.orange : c.blue;
    // the dial
    p.ring(38, 40, 24, c.faint, 5, -0.25, 0.25);
    p.ring(38, 40, 24, tone.line, 5, -0.25, -0.25 + load * 0.5);
    const a = Math.PI * (1 + load) + (s === 2 ? Math.sin(t * 22) * 0.02 : 0);
    p.line([[38, 40], [38 + Math.cos(a) * 17, 40 + Math.sin(a) * 17]], c.ink, 2);
    p.dot(38, 40, c.ink, 2.6);
    for (let i = 0; i < 6; i++) {
      const X = 88 + (i % 3) * 26;
      const y = i < 3 ? 8 : 35;
      const on = i < count;
      p.box(X, y, 21, 21, { fill: on ? (s === 2 ? c.orange.soft : c.blue.soft) : undefined, stroke: on ? (s === 2 ? c.orange.line : c.blue.line) : c.faint, dash: on ? undefined : [3, 2.5], r: 4 });
    }
  },

  lock(p, t, s) {
    const { c } = p;
    const [, q] = round(t, [1.8, 1.8, 3][s]);
    const held = s > 0 || (q > 0.35 && q < 0.75);
    const tone = s === 2 ? c.red : held ? c.orange : c.green;
    p.line([[4, Y + 5], [98, Y + 5]]);
    p.box(120, 8, 50, 48, { stroke: c.line, r: 8 });
    // the padlock sits on the wall of what it guards
    const lift = held ? 0 : 5;
    p.x.beginPath();
    p.x.moveTo(112, Y - lift);
    p.x.lineTo(112, Y - 6 - lift);
    p.x.arc(120, Y - 6 - lift, 8, Math.PI, 0);
    if (held) p.x.lineTo(128, Y);
    p.stroke(tone.line, 2.4);
    p.box(107, Y - 2, 26, 19, { fill: c.bg, r: 4 });
    p.box(107, Y - 2, 26, 19, { fill: tone.fill, stroke: tone.line, r: 4 });
    p.dot(120, Y + 7.5, tone.line, 2.2);
    if (s === 2) {
      p.cross(150, Y, 4.5);
      p.ring(150, Y, 11, c.faint, 2.4);
      p.ring(150, Y, 11, c.orange.line, 2.4, 0, q);
      for (let i = 0; i < 4; i++) p.dot(92 - i * 13, Y + 5, c.orange.line);
      return;
    }
    if (s === 1) {
      const step = ease(seg(q, 0.75, 1)) * 13;
      for (let i = 0; i < 4; i++) {
        const X = 92 - i * 13 + step;
        if (i === 0 && q > 0.75) p.fade(1 - seg(q, 0.85, 0.95), () => p.dot(X, Y + 5, c.orange.line));
        else p.dot(X, Y + 5, c.orange.line);
      }
      p.fade(1 - seg(q, 0.7, 0.8) + seg(q, 0.9, 1), () => p.dot(150, Y));
      p.ring(150, Y, 9, c.blue.line, 2, 0, seg(q, 0, 0.7));
      return;
    }
    if (q < 0.35) p.dot(mix(4, 100, ease(q / 0.35)), Y + 5);
    else if (q < 0.75) p.dot(150, Y);
    else p.fade(1 - seg(q, 0.8, 1), () => p.dot(mix(150, 172, ease(seg(q, 0.75, 1))), Y));
  },

  quorum(p, t, s) {
    const { c } = p;
    const u = t % 3.4;
    const at = (i: number) => 58 + i * 25;
    const when = [[0.7, 0.85, 1, 1.15, 1.3], [0.7, 0.9, 1.15, 9, 9], [0.7, 0.9, 9, 9, 9]][s];
    p.line([[26, Y], [44, Y]]);
    p.store(4, Y - 13, 22, 26, c.blue, 0);
    let votes = 0;
    for (let i = 0; i < 5; i++) {
      const yes = u > when[i];
      const gone = s === 2 && i > 1;
      if (yes) votes++;
      p.x.beginPath();
      p.x.arc(at(i), Y - 5, 9.5, 0, TAU);
      if (yes) {
        p.x.fillStyle = c.green.soft;
        p.x.fill();
      }
      p.stroke(gone ? c.red.line : yes ? c.green.line : s === 1 && i > 2 ? c.orange.line : c.line, 1.5, gone ? [3, 2.5] : undefined);
      if (yes) p.line([[at(i) - 4, Y - 5], [at(i) - 1, Y - 1.6], [at(i) + 4.4, Y - 8.6]], c.green.line, 1.9);
      else if (gone) p.cross(at(i), Y - 5, 3);
      else if (s === 1 && i > 2) p.ring(at(i), Y - 5, 9.5, c.orange.line, 2.6, (t * 0.5) % 1, ((t * 0.5) % 1) + 0.25);
    }
    // votes against the line they have to cross
    const need = (at(2) + at(3)) / 2;
    p.line([[48, 53], [168, 53]], c.faint, 4);
    if (votes) p.line([[48, 53], [at(votes - 1) + (votes > 2 ? 12.5 : 9), 53]], votes > 2 ? c.green.line : c.orange.line, 4);
    p.line([[need, 45], [need, 61]], c.ink, 1.6);
    if (u < 0.6) p.dot(mix(28, 46, ease(u / 0.6)), Y);
  },

  dedupe(p, t, s) {
    const { c } = p;
    const [n, q] = round(t, 1.15);
    const repeat = s > 0 && n % 2 === 1;
    // which mark this request carries: its key
    const key = s === 0 ? n % 3 : Math.floor(n / 2) % 3;
    const mark = (X: number, y: number, k: number, color: string, r = 4.4) => {
      const { x } = p;
      x.beginPath();
      if (k === 0) x.arc(X, y, r, 0, TAU);
      else if (k === 1) x.rect(X - r * 0.88, y - r * 0.88, r * 1.76, r * 1.76);
      else {
        x.moveTo(X, y - r * 1.15);
        x.lineTo(X + r * 1.1, y + r * 0.8);
        x.lineTo(X - r * 1.1, y + r * 0.8);
        x.closePath();
      }
      x.fillStyle = color;
      x.fill();
    };
    p.line([[4, Y], [66, Y]]);
    p.line([[108, Y], [138, Y]]);
    p.service(138, 14, 34, 36);
    p.box(66, 5, 42, 54, { fill: c.green.fill, stroke: c.green.line, r: 6, dash: s === 2 ? [3.5, 2.5] : undefined });
    for (let k = 0; k < 3; k++) mark(87, 16 + k * 16, k, s === 2 ? c.faint : k === key && q > 0.35 && q < 0.7 ? c.blue.line : c.green.soft, 5);
    if (q < 0.4) mark(mix(4, 62, ease(q / 0.4)), Y, key, repeat ? c.orange.line : c.blue.line);
    else if (repeat && s === 1) p.fade(1 - seg(q, 0.7, 0.95), () => mark(58, mix(Y, 60, ease(seg(q, 0.45, 0.95))), key, c.orange.line));
    else if (q > 0.5) mark(mix(108, 155, ease(seg(q, 0.5, 0.9))), Y, key, repeat ? c.red.line : c.blue.line);
  },

  rollout(p, t, s) {
    const { c } = p;
    const [n, q] = round(t, 0.6);
    const share = [0.2, 0.5, 0][s];
    const y = [16, 48];
    p.line([[4, Y], [40, Y]]);
    p.line([[40, Y], [66, y[0]], [96, y[0]]], c.line, mix(1, 4, 1 - share));
    p.line([[40, Y], [66, y[1]], [96, y[1]]], s === 2 ? c.faint : c.line, mix(1, 4, share), s === 2 ? [3, 3] : undefined);
    const version = (Y0: number, part: number, tone: Tone, bad: boolean) => {
      p.x.save();
      p.box(96, Y0 - 12, 76, 24, { fill: tone.fill });
      p.x.clip();
      p.x.fillStyle = tone.soft;
      p.x.fillRect(96, Y0 - 12, 76 * part, 24);
      p.x.restore();
      p.box(96, Y0 - 12, 76, 24, { stroke: tone.line, dash: bad ? [3.5, 2.5] : undefined });
    };
    version(y[0], 1 - share, c.blue, false);
    version(y[1], share, s === 2 ? c.red : c.green, s === 2);
    if (s === 2) p.cross(134, y[1], 5);
    const fresh = s === 0 ? n % 5 === 2 : s === 1 ? n % 2 === 1 : false;
    const X = mix(4, 96, q);
    const Y1 = y[fresh ? 1 : 0];
    p.dot(X, X < 40 ? Y : X < 66 ? mix(Y, Y1, (X - 40) / 26) : Y1, fresh ? c.green.line : c.blue.line);
  },
};

/** The moment that says the most when the figure stands still: calm, busy, failing. */
const POSE: Record<string, [number, number, number]> = {
  queue: [0.5, 0.6, 0.75],
  pubsub: [1.05, 0.95, 0.95],
  log: [0.3, 0.3, 0.3],
  cache: [0.35, 2.3, 0.6],
  replicas: [0.55, 0.5, 0.8],
  shards: [0.4, 0.4, 0.4],
  balancer: [0.7, 0.4, 0.4],
  gateway: [0.95, 0.9, 0.95],
  cdn: [0.45, 0.6, 0.45],
  socket: [0.55, 0.3, 0.75],
  breaker: [0.2, 1.3, 0.8],
  retry: [0.3, 2.35, 4.2],
  limiter: [0.4, 0.2, 0.85],
  fanout: [0.8, 1.6, 1.6],
  pool: [1.1, 0.8, 0.5],
  batch: [1.4, 0.95, 1.7],
  pipeline: [0.9, 0.95, 0.9],
  saga: [2.6, 2.4, 2.75],
  scheduler: [2.3, 2.3, 3.1],
  scaler: [0, 1.4, 0],
  lock: [0.4, 0.9, 1.7],
  quorum: [2, 2, 2],
  dedupe: [0.95, 1.75, 1.95],
  rollout: [0.35, 0.95, 0.35],
};

const INDEX: Record<string, 0 | 1 | 2> = { calm: 0, busy: 1, failing: 2 };

export const hasFigure = (name: string | null | undefined): name is string => !!name && Object.hasOwn(DRAW, name);

/**
 * Draw a figure into the box (x, y, w × w·H/W). `ms` is how long it has been moving; null draws it still.
 * Motion starts from the still image, so a figure that wakes up does not jump.
 */
export function drawFigure(ctx: CanvasRenderingContext2D, name: string, state: string | undefined, theme: Theme, x: number, y: number, w: number, ms: number | null) {
  const s = INDEX[(state as FigureState) ?? 'calm'] ?? 0;
  const u = w / FIGURE_W;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(u, u);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  DRAW[name](new Pen(ctx, colorsFor(theme), u), POSE[name][s] + (ms ?? 0) / 1000, s);
  ctx.restore();
}
