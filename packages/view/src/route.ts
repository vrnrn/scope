import type { World, WorldLayout } from '@scope/core';

/**
 * Square routes for edges that the layout did not plan itself: from a container's border to a box
 * inside it, and between two boxes of a container that is laid out as a grid.
 *
 * The lanes of a container are the middles of the gaps between its boxes, plus its margins. Routes
 * are shortest paths over those lanes, with a price on every turn, so they never cross a box.
 * Everything is in the interior units of one container: routes do not depend on the camera, and
 * all routes from one entry form a tree, so edges that travel together split instead of fanning out.
 */
export type Piece = { node: number; pts: number[] };
type Side = 'L' | 'R' | 'T' | 'B';
type Rect = { x: number; y: number; w: number; h: number };
type Tree = { dist: Float64Array; from: Int32Array; start: Start[] };
type Start = { pts: number[]; cost: number };
type Way = { pts: number[]; side: Side };

export class Router {
  private lanes = new Map<number, Lanes>();
  private trees = new Map<string, Tree>();
  private world: World;
  private layout: WorldLayout;
  constructor(world: World, layout: WorldLayout) {
    this.world = world;
    this.layout = layout;
  }

  /**
   * The way from a point on container `c`'s border to its descendant `t`, one piece per container
   * passed. The point is given in the units of the frame `c` lies in.
   */
  into(c: number, px: number, py: number, t: number): Piece[] | null {
    const out: Piece[] = [];
    const ls = this.layout.nodes;
    let x = px - ls[c].x;
    let y = py - ls[c].y;
    for (let guard = 0; guard < 200; guard++) {
      const L = ls[c];
      if (!L.container || !(L.s > 0)) return null;
      const u = this.childToward(c, t);
      const side: Side | null = Math.abs(x) < 0.01 ? 'L' : Math.abs(x - L.w) < 0.01 ? 'R' : Math.abs(y) < 0.01 ? 'T' : Math.abs(y - L.h) < 0.01 ? 'B' : null;
      if (!side) return null;
      const way = this.enter(c, side, (x - L.ix) / L.s, (y - L.iy) / L.s, u);
      if (!way) return null;
      out.push({ node: c, pts: way.pts });
      if (u === t) return out;
      const n = way.pts.length;
      // exactly on the border, whatever rounding did
      x = way.side === 'L' ? 0 : way.side === 'R' ? ls[u].w : way.pts[n - 2] - ls[u].x;
      y = way.side === 'T' ? 0 : way.side === 'B' ? ls[u].h : way.pts[n - 1] - ls[u].y;
      c = u;
    }
    return null;
  }

  /** Between two boxes of the same container. */
  between(c: number, a: number, b: number): number[] | null {
    const lanes = this.lanesOf(c);
    const key = `${c}:${a}`;
    let tree = this.trees.get(key);
    if (!tree) this.trees.set(key, (tree = lanes.search(lanes.leave(lanes.index(a)))));
    return lanes.arrive(tree, lanes.index(b), lanes.index(a))?.pts ?? null;
  }

  private enter(c: number, side: Side, x: number, y: number, u: number): Way | null {
    const lanes = this.lanesOf(c);
    const key = `${c}${side}${(side === 'L' || side === 'R' ? y : x).toFixed(2)}`;
    let tree = this.trees.get(key);
    if (!tree) this.trees.set(key, (tree = lanes.search(lanes.enter(side, x, y))));
    const k = lanes.index(u);
    return lanes.straight(side, x, y, k) ?? lanes.arrive(tree, k);
  }

  private lanesOf(c: number): Lanes {
    let l = this.lanes.get(c);
    if (!l) this.lanes.set(c, (l = new Lanes(this.world.nodes[c].children, this.layout, c)));
    return l;
  }

  private childToward(top: number, n: number): number {
    const ns = this.world.nodes;
    while (n > 0 && ns[n].parent !== top) n = ns[n].parent;
    return n;
  }
}

/** The least distance a lane keeps from the boxes it passes: well under half of any gap. */
const PAD = 5;

class Lanes {
  private ids: number[];
  private boxes: Rect[];
  /** where vertical lanes stand, and where horizontal ones lie */
  private xs: number[];
  private ys: number[];
  /** hFree[j * nx + i]: the lane ys[j] is free from xs[i] to xs[i + 1]; vFree: xs[i] from ys[j] to ys[j + 1] */
  private hFree: Uint8Array;
  private vFree: Uint8Array;
  /** per box, the lanes that pass its left, right, top and bottom side */
  private around: { L: number; R: number; T: number; B: number }[];
  private turn: number;

  constructor(ids: number[], layout: WorldLayout, c: number) {
    this.ids = ids;
    const L = layout.nodes[c];
    const bs = (this.boxes = ids.map((k) => layout.nodes[k]));
    const s = L.s || 1;
    const x0 = Math.min(...bs.map((b) => b.x));
    const y0 = Math.min(...bs.map((b) => b.y));
    const x1 = Math.max(...bs.map((b) => b.x + b.w));
    const y1 = Math.max(...bs.map((b) => b.y + b.h));
    // the margins: half way to the border, or a little outside the boxes where there is none
    const room = c === 0 ? 24 : 0;
    const mL = x0 - (room || L.ix / s / 2);
    const mR = x1 + (room || (L.w - L.ix) / s - x1) / (room ? 1 : 2);
    const mT = y0 - (room || (L.iy - L.headerH) / s / 2);
    const mB = y1 + (room || (L.h - L.iy) / s - y1) / (room ? 1 : 2);
    const near = bs.map((b) => {
      let l = -Infinity;
      let r = Infinity;
      let t = -Infinity;
      let u = Infinity;
      for (const o of bs) {
        if (o === b) continue;
        if (o.y < b.y + b.h && o.y + o.h > b.y) {
          if (o.x + o.w <= b.x + 0.01) l = Math.max(l, o.x + o.w);
          else if (o.x >= b.x + b.w - 0.01) r = Math.min(r, o.x);
        }
        if (o.x < b.x + b.w && o.x + o.w > b.x) {
          if (o.y + o.h <= b.y + 0.01) t = Math.max(t, o.y + o.h);
          else if (o.y >= b.y + b.h - 0.01) u = Math.min(u, o.y);
        }
      }
      return {
        L: l === -Infinity ? mL : (l + b.x) / 2,
        R: r === Infinity ? mR : (r + b.x + b.w) / 2,
        T: t === -Infinity ? mT : (t + b.y) / 2,
        B: u === Infinity ? mB : (u + b.y + b.h) / 2,
      };
    });
    const xs = (this.xs = merge([mL, mR, ...near.flatMap((n) => [n.L, n.R])]));
    const ys = (this.ys = merge([mT, mB, ...near.flatMap((n) => [n.T, n.B])]));
    this.around = near.map((n) => ({ L: nearest(xs, n.L), R: nearest(xs, n.R), T: nearest(ys, n.T), B: nearest(ys, n.B) }));
    const nx = xs.length;
    const ny = ys.length;
    this.hFree = new Uint8Array(nx * ny).fill(1);
    this.vFree = new Uint8Array(nx * ny).fill(1);
    for (const b of bs) {
      for (let j = 0; j < ny; j++) {
        if (ys[j] <= b.y - PAD || ys[j] >= b.y + b.h + PAD) continue;
        for (let i = 0; i + 1 < nx; i++) if (xs[i] < b.x + b.w && xs[i + 1] > b.x) this.hFree[j * nx + i] = 0;
      }
      for (let i = 0; i < nx; i++) {
        if (xs[i] <= b.x - PAD || xs[i] >= b.x + b.w + PAD) continue;
        for (let j = 0; j + 1 < ny; j++) if (ys[j] < b.y + b.h && ys[j + 1] > b.y) this.vFree[j * nx + i] = 0;
      }
    }
    // a turn is worth a detour of a fraction of the container, never less than a small box
    this.turn = 40 + 0.05 * (x1 - x0 + y1 - y0);
      }

  index(node: number) {
    return this.ids.indexOf(node);
  }

  /** Nothing in the way along a stretch, with `pad` to spare on both sides of it. */
  private open(ax: number, ay: number, bx: number, by: number, pad: number, skip = -1): boolean {
    const l = Math.min(ax, bx) - (ax === bx ? pad : 0);
    const r = Math.max(ax, bx) + (ax === bx ? pad : 0);
    const t = Math.min(ay, by) - (ay === by ? pad : 0);
    const b = Math.max(ay, by) + (ay === by ? pad : 0);
    return this.boxes.every((o, k) => k === skip || o.x >= r || o.x + o.w <= l || o.y >= b || o.y + o.h <= t);
  }

  /** A border point that already faces the box: one straight line. */
  straight(side: Side, x: number, y: number, k: number): Way | null {
    const b = this.boxes[k];
    if (side === 'L' || side === 'R') {
      if (y < b.y + b.h * 0.2 || y > b.y + b.h * 0.8) return null;
      const to = side === 'L' ? b.x : b.x + b.w;
      return this.open(x, y, to, y, PAD, k) ? { pts: [x, y, to, y], side } : null;
    }
    if (x < b.x + b.w * 0.2 || x > b.x + b.w * 0.8) return null;
    const to = side === 'T' ? b.y : b.y + b.h;
    return this.open(x, y, x, to, PAD, k) ? { pts: [x, y, x, to], side } : null;
  }

  /** From a border point straight in, turning into any lane it meets until a box is in the way. */
  enter(side: Side, x: number, y: number): Map<number, Start> {
    const { xs, ys } = this;
    const nx = xs.length;
    const out = new Map<number, Start>();
    const flat = side === 'L' || side === 'R';
    const main = flat ? xs : ys;
    const cross = flat ? ys : xs;
    const at = flat ? y : x;
    const c1 = cross.findIndex((v) => v >= at);
    const steps = side === 'L' || side === 'T' ? main.map((_, i) => i) : main.map((_, i) => main.length - 1 - i);
    steps.forEach((i, n) => {
      const m = main[i];
      if (n && !(flat ? this.open(x, y, m, y, PAD) : this.open(x, y, x, m, PAD))) return;
      for (const j of [c1 - 1, c1 < 0 ? cross.length - 1 : c1]) {
        if (j < 0 || j >= cross.length) continue;
        const v = cross[j];
        if (Math.abs(v - at) > 0.01 && !(flat ? this.open(m, y, m, v, PAD) : this.open(x, m, v, m, PAD))) continue;
        const node = flat ? j * nx + i : i * nx + j;
        const state = node * 2 + (flat ? 1 : 0);
        const cost = Math.abs(m - (flat ? x : y)) + this.turn + Math.abs(v - at);
        const old = out.get(state);
        if (!old || cost < old.cost) out.set(state, { cost, pts: flat ? [x, y, m, y] : [x, y, x, m] });
      }
    });
    return out;
  }

  /** From the middle of each side of a box, into the lane that passes there. */
  leave(k: number): Map<number, Start> {
    const { xs, ys } = this;
    const nx = xs.length;
    const b = this.boxes[k];
    const out = new Map<number, Start>();
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    const add = (state: number, s: Start) => {
      const old = out.get(state);
      if (!old || s.cost < old.cost) out.set(state, s);
    };
    for (const side of ['T', 'B'] as const) {
      const j = this.around[k][side];
      const from = side === 'T' ? b.y : b.y + b.h;
      const i1 = xs.findIndex((v) => v >= cx);
      for (const i of [i1 - 1, i1]) if (i >= 0 && this.open(cx, ys[j], xs[i], ys[j], PAD)) add((j * nx + i) * 2, { cost: Math.abs(ys[j] - from) + this.turn + Math.abs(xs[i] - cx), pts: [cx, from, cx, ys[j]] });
    }
    for (const side of ['L', 'R'] as const) {
      const i = this.around[k][side];
      const from = side === 'L' ? b.x : b.x + b.w;
      const j1 = ys.findIndex((v) => v >= cy);
      for (const j of [j1 - 1, j1]) if (j >= 0 && this.open(xs[i], cy, xs[i], ys[j], PAD)) add((j * nx + i) * 2 + 1, { cost: Math.abs(xs[i] - from) + this.turn + Math.abs(ys[j] - cy), pts: [from, cy, xs[i], cy] });
    }
    return out;
  }

  /** Shortest ways from the given starts to every crossing of lanes. States: crossing * 2 + (arrived vertically). */
  search(starts: Map<number, Start>): Tree {
    const { xs, ys, hFree, vFree } = this;
    const nx = xs.length;
    const ny = ys.length;
    const dist = new Float64Array(nx * ny * 2).fill(Infinity);
    const from = new Int32Array(nx * ny * 2).fill(-1);
    const start: Start[] = [];
    const heap = new Heap();
    for (const [state, s] of starts) {
      dist[state] = s.cost;
      from[state] = -2 - start.length;
      start.push(s);
      heap.push(s.cost, state);
    }
    const relax = (state: number, d: number, by: number) => {
      if (d >= dist[state] - 1e-6) return;
      dist[state] = d;
      from[state] = by;
      heap.push(d, state);
    };
    while (heap.size) {
      const d = heap.min;
      const st = heap.pop();
      if (d > dist[st]) continue;
      const node = st >> 1;
      const vert = st & 1;
      const i = node % nx;
      const j = (node - i) / nx;
      const h = d + (vert ? this.turn : 0);
      const v = d + (vert ? 0 : this.turn);
      if (i + 1 < nx && hFree[node]) relax((node + 1) * 2, h + xs[i + 1] - xs[i], st);
      if (i > 0 && hFree[node - 1]) relax((node - 1) * 2, h + xs[i] - xs[i - 1], st);
      if (j + 1 < ny && vFree[node]) relax((node + nx) * 2 + 1, v + ys[j + 1] - ys[j], st);
      if (j > 0 && vFree[node - nx]) relax((node - nx) * 2 + 1, v + ys[j] - ys[j - 1], st);
    }
    return { dist, from, start };
  }

  /** The best way from a searched tree onto one side of box `k`. */
  arrive(tree: Tree, k: number, self = -1): Way | null {
    const { xs, ys, turn } = this;
    const nx = xs.length;
    const b = this.boxes[k];
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    let best = Infinity;
    let state = -1;
    let tail: number[] = [];
    let side: Side = 'L';
    const offer = (cost: number, st: number, pts: number[], s: Side) => {
      if (cost < best - 1e-6) {
        best = cost;
        state = st;
        tail = pts;
        side = s;
      }
    };
    // straight from where the edge came in, with a single turn
    tree.start.forEach(({ pts }, n) => {
      const [x, y, mx, my] = pts;
      if (self >= 0) return;
      if (Math.abs(y - my) < 0.01 && (cx - x) * (mx - x) > 0) {
        const s = y < b.y ? 'T' : y > b.y + b.h ? 'B' : null;
        const to = s === 'T' ? b.y : b.y + b.h;
        if (s && this.open(x, y, cx, y, PAD) && this.open(cx, y, cx, to, PAD, k)) offer(Math.abs(cx - x) + turn + Math.abs(to - y), -2 - n, [x, y, cx, y, cx, to], s);
      } else if (Math.abs(x - mx) < 0.01 && (cy - y) * (my - y) > 0) {
        const s = x < b.x ? 'L' : x > b.x + b.w ? 'R' : null;
        const to = s === 'L' ? b.x : b.x + b.w;
        if (s && this.open(x, y, x, cy, PAD) && this.open(x, cy, to, cy, PAD, k)) offer(Math.abs(cy - y) + turn + Math.abs(to - x), -2 - n, [x, y, x, cy, to, cy], s);
      }
    });
    for (const s of ['T', 'B'] as const) {
      const j = this.around[k][s];
      const to = s === 'T' ? b.y : b.y + b.h;
      const i1 = xs.findIndex((v) => v >= cx);
      for (const i of [i1 - 1, i1]) {
        if (i < 0 || !this.open(cx, ys[j], xs[i], ys[j], PAD)) continue;
        const node = j * nx + i;
        const end = Math.abs(xs[i] - cx) + turn + Math.abs(to - ys[j]);
        offer(tree.dist[node * 2] + end, node * 2, [cx, ys[j], cx, to], s);
        offer(tree.dist[node * 2 + 1] + end + turn, node * 2 + 1, [cx, ys[j], cx, to], s);
      }
    }
    for (const s of ['L', 'R'] as const) {
      const i = this.around[k][s];
      const to = s === 'L' ? b.x : b.x + b.w;
      const j1 = ys.findIndex((v) => v >= cy);
      for (const j of [j1 - 1, j1]) {
        if (j < 0 || !this.open(xs[i], cy, xs[i], ys[j], PAD)) continue;
        const node = j * nx + i;
        const end = Math.abs(ys[j] - cy) + turn + Math.abs(to - xs[i]);
        offer(tree.dist[node * 2] + end + turn, node * 2, [xs[i], cy, to, cy], s);
        offer(tree.dist[node * 2 + 1] + end, node * 2 + 1, [xs[i], cy, to, cy], s);
      }
    }
    if (best === Infinity) return null;
    if (state < -1) return { pts: tail, side };
    const mid: number[] = [];
    let st = state;
    while (st >= 0) {
      const node = st >> 1;
      const i = node % nx;
      mid.push(ys[(node - i) / nx], xs[i]);
      st = tree.from[st];
    }
    mid.reverse();
    return { pts: simplify([...tree.start[-2 - st].pts, ...mid, ...tail]), side };
  }
}

/** Sorted, with values that nearly coincide joined into one lane. */
function merge(v: number[]): number[] {
  const s = v.slice().sort((a, b) => a - b);
  const out: number[] = [];
  for (const x of s) if (!out.length || x - out[out.length - 1] > 0.5) out.push(x);
  return out;
}

function nearest(v: number[], x: number): number {
  let best = 0;
  for (let i = 1; i < v.length; i++) if (Math.abs(v[i] - x) < Math.abs(v[best] - x)) best = i;
  return best;
}

/** Drop points that repeat, and points in the middle of a straight stretch or of a step back along it. */
function simplify(P: number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < P.length; i += 2) {
    const x = P[i];
    const y = P[i + 1];
    let n = out.length;
    if (n >= 2 && Math.abs(out[n - 2] - x) + Math.abs(out[n - 1] - y) < 0.01) continue;
    while (n >= 4 && ((Math.abs(out[n - 4] - out[n - 2]) < 0.01 && Math.abs(out[n - 2] - x) < 0.01) || (Math.abs(out[n - 3] - out[n - 1]) < 0.01 && Math.abs(out[n - 1] - y) < 0.01))) {
      out.length = n -= 2;
    }
    out.push(x, y);
  }
  return out;
}

/** A small binary heap of (cost, value). */
class Heap {
  private c: number[] = [];
  private v: number[] = [];
  get size() {
    return this.c.length;
  }
  get min() {
    return this.c[0];
  }
  push(cost: number, value: number) {
    const { c, v } = this;
    let i = c.length;
    c.push(cost);
    v.push(value);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (c[p] <= cost) break;
      c[i] = c[p];
      v[i] = v[p];
      i = p;
    }
    c[i] = cost;
    v[i] = value;
  }
  pop(): number {
    const { c, v } = this;
    const top = v[0];
    const cost = c.pop()!;
    const value = v.pop()!;
    const n = c.length;
    if (n) {
      let i = 0;
      for (;;) {
        let k = 2 * i + 1;
        if (k >= n) break;
        if (k + 1 < n && c[k + 1] < c[k]) k++;
        if (c[k] >= cost) break;
        c[i] = c[k];
        v[i] = v[k];
        i = k;
      }
      c[i] = cost;
      v[i] = value;
    }
    return top;
  }
}
