import type { World } from './types.ts';
import { approxMeasure, fitLine, wrap, type Measurer } from './measure.ts';

/**
 * Every node lives in the *interior frame* of its parent. A container maps its own
 * interior frame into its box by `p = (x + ix, y + iy) + s * q`.
 * Nothing is ever expressed in global coordinates, which is what allows unbounded depth.
 */
export type NodeLayout = {
  x: number;
  y: number;
  w: number;
  h: number;
  /** interior origin, relative to the box's top-left, in parent units */
  ix: number;
  iy: number;
  /** interior scale (child units -> parent units) */
  s: number;
  /** interior content size, in interior units */
  cw: number;
  ch: number;
  headerH: number;
  labelLines: string[];
  sig: string | null;
  noteLines: string[];
  container: boolean;
  /** height of the figure at the top of a leaf (METRICS.figW wide), 0 without one */
  figH: number;
};

export type Route = { from: number; to: number; pts: number[]; count: number };

export type WorldLayout = {
  nodes: NodeLayout[];
  /** sibling edge routes per container, in that container's interior frame */
  routes: Map<number, Route[]>;
  /** lowest common ancestor for every edge */
  edgeLca: Int32Array;
};

export const METRICS = {
  label: 14,
  labelLH: 1.28,
  sig: 9,
  note: 5,
  noteLH: 1.4,
  pad: 12,
  ipad: 18,
  minLeafW: 112,
  maxLeafW: 236,
  maxNoteW: 300,
  gapX: 28,
  gapY: 60,
  /** distance between edges that turn in the same gap, and from the outer ones to the boxes */
  lane: 9,
  laneInset: 20,
  gridGap: 22,
  maxScale: 0.42,
  /** the figure of a concept, and the space above and below it */
  figW: 140,
  figH: 51,
  figTop: 11,
  figGap: 5,
};

const M = METRICS;

export type LayoutOptions = {
  /** For a view that is taller than wide (a phone): the overview is stacked to fill it. */
  tall?: boolean;
};

export function layoutWorld(world: World, measure: Measurer = approxMeasure, opts: LayoutOptions = {}): WorldLayout {
  const N = world.nodes.length;
  const nodes: NodeLayout[] = new Array(N);
  const routes = new Map<number, Route[]>();

  // --- lifted edges per container
  const lifted = new Map<number, Map<string, { a: number; b: number; w: number }>>();
  const edgeLca = new Int32Array(world.edges.length);
  for (const e of world.edges) {
    const { lca, ca, cb } = liftPair(world, e.from, e.to);
    edgeLca[e.idx] = lca;
    if (ca < 0 || cb < 0 || ca === cb) continue;
    let m = lifted.get(lca);
    if (!m) lifted.set(lca, (m = new Map()));
    const k = `${ca}>${cb}`;
    const cur = m.get(k);
    if (cur) cur.w++;
    else m.set(k, { a: ca, b: cb, w: 1 });
  }

  // --- post-order
  const order: number[] = [];
  const st = [0];
  while (st.length) {
    const i = st.pop()!;
    order.push(i);
    for (const c of world.nodes[i].children) st.push(c);
  }
  order.reverse();

  /** how many nodes each one contains, at any depth */
  const inside = new Int32Array(N);
  for (const i of order) if (i) inside[world.nodes[i].parent] += inside[i] + 1;

  for (const i of order) {
    const n = world.nodes[i];
    const mono = n.style.mono;
    const isRoot = i === 0;
    const container = n.children.length > 0;

    if (!container) {
      // ---- leaf
      const lw = measure(n.label, M.label, true, mono);
      const sigW = n.signature ? measure(n.signature, M.sig, false, true) : 0;
      let w = Math.max(clamp(lw + 2 * M.pad, M.minLeafW, M.maxLeafW), Math.min(sigW + 2 * M.pad, M.maxNoteW));
      if (n.noteText) w = Math.max(w, Math.min(M.maxNoteW, 150 + Math.sqrt(n.noteText.length) * 6));
      const figH = n.style.figure ? M.figH : 0;
      if (figH) w = Math.max(w, M.figW + 2 * M.pad);
      const inner = w - 2 * M.pad;
      const labelLines = wrap(n.label, inner, M.label, measure, true, mono);
      const sig = n.signature && fitLine(n.signature, inner, M.sig, measure);
      const noteLines = n.noteText ? wrap(n.noteText, inner, M.note, measure) : [];
      let h = M.pad * 2 + labelLines.length * M.label * M.labelLH;
      if (sig) h += M.sig * 1.5;
      if (noteLines.length) h += 6 + noteLines.length * M.note * M.noteLH;
      if (figH) h += M.figTop + figH + M.figGap - M.pad;
      else h = Math.max(h, n.style.shape === 'person' ? 64 : n.style.shape === 'cylinder' ? 62 : 46);
      if (!figH && n.style.shape === 'cylinder') h += 10;
      if (!figH && n.style.shape === 'pipe') w += 16;
      nodes[i] = {
        x: 0, y: 0, w, h, ix: 0, iy: 0, s: 1, cw: 0, ch: 0, headerH: 0,
        labelLines, sig, noteLines, container: false, figH,
      };
      continue;
    }

    // ---- container: lay out children in the interior frame
    const kids = n.children;
    const sizes = kids.map((c) => nodes[c]);
    const le = lifted.get(i);
    const edges: [number, number, number][] = [];
    if (le) {
      const pos = new Map(kids.map((c, k) => [c, k]));
      for (const { a, b, w } of le.values()) edges.push([pos.get(a)!, pos.get(b)!, w]);
    }
    const mode = n.style.layout ?? (edges.length ? 'flow' : 'grid');
    // what the overview frames: the world, and its only box when there is just one
    const tall = !!opts.tall && (isRoot || (n.parent === 0 && world.nodes[0].children.length === 1));
    const target = tall ? 0.6 : isRoot ? 1.65 : 1.35;
    const fixedDir = n.style.dir ?? (isRoot && !tall ? ((world.attrs.dir as 'down' | 'right' | undefined) ?? null) : null);
    let res: PlaceResult;
    if (mode === 'row') res = line(sizes, 'x');
    else if (mode === 'column') res = line(sizes, 'y');
    else if (mode === 'flow' && edges.length) {
      // how small the children end up in a frame of the target shape: lower is more readable
      const fit = (r: PlaceResult) => Math.max(Math.log(r.w / target), Math.log(r.h));
      const dirs: ('down' | 'right')[] = fixedDir ? [fixedDir] : ['down', 'right'];
      const plain = dirs.map((dir) => layered(sizes, edges, dir));
      res = plain[0];
      if (plain[1] && fit(plain[1]) < fit(res) - 0.05) res = plain[1];
      // a long row or column wastes most of the frame: try again with rows no longer than the frame
      if (kids.length >= 5 && Math.abs(Math.log(res.w / res.h / target)) > 0.45) {
        const area = sizes.reduce((t, z) => t + (z.w + M.gapX) * (z.h + M.gapY), 0);
        dirs.forEach((dir, d) => {
          const len = dir === 'down' ? Math.sqrt(area * target) : Math.sqrt(area / target);
          for (const f of [1.1, 1.5]) {
            if (plain[d].row! <= len * f) break;
            const r = layered(sizes, edges, dir, len * f);
            if (fit(r) < fit(res) - 0.08) res = r;
          }
        });
      }
      // long chains make slivers: a grid in declaration order reads better there
      if (!fixedDir && !n.style.layout && kids.length >= 8) {
        const g = grid(sizes, target);
        if (fit(g) < fit(res) - 1) res = g;
      }
    } else res = grid(sizes, target);

    for (let k = 0; k < kids.length; k++) {
      nodes[kids[k]].x = res.xs[k];
      nodes[kids[k]].y = res.ys[k];
    }
    if (res.routes.length) {
      routes.set(
        i,
        res.routes.map((r) => ({ from: kids[r.from], to: kids[r.to], pts: r.pts, count: r.count })),
      );
    }

    const cw = res.w;
    const ch = res.h;
    if (isRoot) {
      nodes[i] = {
        x: 0, y: 0, w: cw, h: ch, ix: 0, iy: 0, s: 1, cw, ch, headerH: 0,
        labelLines: [n.label], sig: null, noteLines: [], container: true, figH: 0,
      };
      continue;
    }

    // Box size grows slowly with complexity, interior scaled to fit.
    const desc = inside[i];
    const lw = measure(n.label, M.label, true, mono);
    const minW = Math.max(n.noteText ? 250 : 170, lw + 2 * M.pad + 40);
    let W = Math.max(clamp(190 + 26 * Math.sqrt(desc), 210, 440), minW);
    // much content earns a larger box, half way to the size at which it would need no shrinking
    const slim = tall ? 1.7 : 1.15; // height of the interior, at most, over the width of the box
    const natural = Math.max(M.maxScale * cw + 2 * M.ipad, (M.maxScale * ch) / slim);
    if (natural > W) W = Math.min(900, Math.sqrt(W * natural));
    const s = Math.min(M.maxScale, (W - 2 * M.ipad) / cw, (W * slim) / ch);
    // when height or scale is the limit, close in on the contents: the margin is the same all round
    W = Math.max(minW, Math.min(W, cw * s + 2 * M.ipad));
    const labelLines = [n.label];
    const noteLines = n.noteText ? wrap(n.noteText, W - 2 * M.pad, M.note, measure) : [];
    const headerH = M.pad + M.label * M.labelLH + (noteLines.length ? 4 + noteLines.length * M.note * M.noteLH : 0) + M.pad * 0.6;
    const iw = cw * s;
    const ih = ch * s;
    const H = headerH + ih + 2 * M.ipad;
    nodes[i] = {
      x: 0, y: 0, w: W, h: H,
      ix: (W - iw) / 2, iy: headerH + M.ipad, s, cw, ch, headerH,
      labelLines, sig: n.signature, noteLines, container: true, figH: 0,
    };
  }

  return { nodes, routes, edgeLca };
}

/** LCA of a and b, plus the children of the LCA that lead to each (-1 if a/b is the LCA). */
export function liftPair(world: World, a: number, b: number): { lca: number; ca: number; cb: number } {
  const ns = world.nodes;
  let x = a;
  let y = b;
  let px = -1;
  let py = -1;
  while (ns[x].depth > ns[y].depth) {
    px = x;
    x = ns[x].parent;
  }
  while (ns[y].depth > ns[x].depth) {
    py = y;
    y = ns[y].parent;
  }
  while (x !== y) {
    px = x;
    py = y;
    x = ns[x].parent;
    y = ns[y].parent;
  }
  return { lca: x, ca: px, cb: py };
}

// ---------------------------------------------------------------- placement

type Size = { w: number; h: number };
type PlaceResult = {
  xs: number[];
  ys: number[];
  w: number;
  h: number;
  /** the length of the longest rank, for layered placement */
  row?: number;
  routes: { from: number; to: number; pts: number[]; count: number }[];
};

function clamp(v: number, a: number, b: number) {
  return v < a ? a : v > b ? b : v;
}

function line(sizes: Size[], axis: 'x' | 'y'): PlaceResult {
  const xs: number[] = [];
  const ys: number[] = [];
  let p = 0;
  let cross = 0;
  for (const s of sizes) cross = Math.max(cross, axis === 'x' ? s.h : s.w);
  for (const s of sizes) {
    if (axis === 'x') {
      xs.push(p);
      ys.push((cross - s.h) / 2);
      p += s.w + M.gridGap;
    } else {
      xs.push((cross - s.w) / 2);
      ys.push(p);
      p += s.h + M.gridGap;
    }
  }
  p -= M.gridGap;
  return { xs, ys, w: axis === 'x' ? p : cross, h: axis === 'x' ? cross : p, routes: [] };
}

/** Row-major grid in declaration order; picks the column count whose aspect is closest to `target`. */
function grid(sizes: Size[], target: number): PlaceResult {
  const n = sizes.length;
  const g = M.gridGap;
  let best: { c: number; score: number } = { c: 1, score: Infinity };
  const maxC = Math.min(n, 64);
  for (let c = 1; c <= maxC; c++) {
    const { W, H } = gridDims(sizes, c, g);
    const area = sizes.reduce((a, s) => a + (s.w + g) * (s.h + g), 0);
    const waste = (W * H) / area;
    const score = Math.abs(Math.log(W / H / target)) + 0.6 * Math.log(waste);
    if (score < best.score) best = { c, score };
  }
  const c = best.c;
  const colW: number[] = new Array(c).fill(0);
  const rows = Math.ceil(n / c);
  const rowH: number[] = new Array(rows).fill(0);
  sizes.forEach((s, k) => {
    colW[k % c] = Math.max(colW[k % c], s.w);
    rowH[Math.floor(k / c)] = Math.max(rowH[Math.floor(k / c)], s.h);
  });
  const colX: number[] = [];
  let acc = 0;
  for (const w of colW) {
    colX.push(acc);
    acc += w + g;
  }
  const W = acc - g;
  const rowY: number[] = [];
  acc = 0;
  for (const h of rowH) {
    rowY.push(acc);
    acc += h + g;
  }
  const H = acc - g;
  const xs: number[] = [];
  const ys: number[] = [];
  sizes.forEach((s, k) => {
    const ci = k % c;
    const ri = Math.floor(k / c);
    xs.push(colX[ci] + (colW[ci] - s.w) / 2);
    ys.push(rowY[ri] + (rowH[ri] - s.h) / 2);
  });
  return { xs, ys, w: W, h: H, routes: [] };
}

function gridDims(sizes: Size[], c: number, g: number) {
  const colW: number[] = new Array(c).fill(0);
  const rowH: number[] = [];
  sizes.forEach((s, k) => {
    const r = Math.floor(k / c);
    colW[k % c] = Math.max(colW[k % c], s.w);
    rowH[r] = Math.max(rowH[r] ?? 0, s.h);
  });
  const W = colW.reduce((a, b) => a + b + g, -g);
  const H = rowH.reduce((a, b) => a + b + g, -g);
  return { W, H };
}

/**
 * Layered placement for a small flat graph:
 * cycle breaking -> longest-path ranks -> virtual nodes -> barycentre ordering
 * -> order-preserving least-squares x placement (pool adjacent violators).
 * A rank longer than `maxRow` continues on the next one.
 */
export function layered(sizes: Size[], edgesIn: [number, number, number][], dir: 'down' | 'right', maxRow = Infinity): PlaceResult {
  const horiz = dir === 'right';
  const sz = sizes.map((s) => (horiz ? { w: s.h, h: s.w } : { w: s.w, h: s.h }));
  const n = sz.length;

  // merge + drop self loops
  const em = new Map<string, { u: number; v: number; w: number }>();
  for (const [u, v, w] of edgesIn) {
    if (u === v) continue;
    const k = `${u}>${v}`;
    const e = em.get(k);
    if (e) e.w += w;
    else em.set(k, { u, v, w });
  }
  const edges = [...em.values()];

  const connected = new Array(n).fill(false);
  for (const e of edges) connected[e.u] = connected[e.v] = true;

  // --- cycle breaking by DFS in declaration order
  const out: number[][] = Array.from({ length: n }, () => []);
  edges.forEach((e, k) => out[e.u].push(k));
  const state = new Uint8Array(n); // 0 new, 1 on stack, 2 done
  const reversed = new Array(edges.length).fill(false);
  for (let s = 0; s < n; s++) {
    if (state[s]) continue;
    const stack: [number, number][] = [[s, 0]];
    state[s] = 1;
    while (stack.length) {
      const top = stack[stack.length - 1];
      const [u, k] = top;
      if (k < out[u].length) {
        top[1]++;
        const ei = out[u][k];
        const v = edges[ei].v;
        if (state[v] === 1) reversed[ei] = true;
        else if (state[v] === 0) {
          state[v] = 1;
          stack.push([v, 0]);
        }
      } else {
        state[u] = 2;
        stack.pop();
      }
    }
  }
  const dag = edges.map((e, k) => (reversed[k] ? { u: e.v, v: e.u, w: e.w, k } : { u: e.u, v: e.v, w: e.w, k }));

  // --- longest-path ranking (Kahn)
  const indeg = new Array(n).fill(0);
  const succ: number[][] = Array.from({ length: n }, () => []);
  const pred: number[][] = Array.from({ length: n }, () => []);
  for (const e of dag) {
    indeg[e.v]++;
    succ[e.u].push(e.v);
    pred[e.v].push(e.u);
  }
  const rank = new Array(n).fill(0);
  const q: number[] = [];
  for (let i = 0; i < n; i++) if (indeg[i] === 0 && connected[i]) q.push(i);
  const topo: number[] = [];
  const rowW: number[] = [];
  const full = (u: number, r: number) => rowW[r] > 0 && rowW[r] + sz[u].w + M.gapX > maxRow;
  const settle = (u: number) => {
    while (full(u, rank[u])) rank[u]++;
    rowW[rank[u]] = (rowW[rank[u]] ?? 0) + sz[u].w + M.gapX;
  };
  for (let head = 0; head < q.length; head++) {
    const u = q[head];
    topo.push(u);
    settle(u);
    for (const v of succ[u]) {
      rank[v] = Math.max(rank[v], rank[u] + 1);
      if (--indeg[v] === 0) q.push(v);
    }
  }
  // pull sources down next to their earliest successor (tighter edges)
  for (let t = topo.length - 1; t >= 0; t--) {
    const u = topo[t];
    if (pred[u].length === 0 && succ[u].length) {
      const to = Math.min(...succ[u].map((v) => rank[v])) - 1;
      if (to === rank[u] || full(u, to)) continue;
      rowW[rank[u]] -= sz[u].w + M.gapX;
      rowW[to] = (rowW[to] ?? 0) + sz[u].w + M.gapX;
      rank[u] = to;
    }
  }

  const row = Math.max(0, ...rowW.map((w) => w ?? 0));
  // no empty ranks: sources that moved down may leave some
  const used = [...new Set(rank.filter((_, i) => connected[i]))].sort((a, b) => a - b);
  for (let i = 0; i < n; i++) if (connected[i]) rank[i] = used.indexOf(rank[i]);

  // --- layers with virtual nodes
  type V = { id: number; w: number; h: number; real: boolean };
  const verts: V[] = [];
  for (let i = 0; i < n; i++) verts.push({ id: i, w: sz[i].w, h: sz[i].h, real: true });
  const nlayers = connected.some(Boolean) ? Math.max(...rank.filter((_, i) => connected[i])) + 1 : 0;
  const layers: number[][] = Array.from({ length: nlayers }, () => []);
  for (let i = 0; i < n; i++) if (connected[i]) layers[rank[i]].push(i);
  const vrank: number[] = rank.slice();
  const chains: { k: number; verts: number[] }[] = [];
  const up: number[][] = Array.from({ length: n }, () => []);
  const down: number[][] = Array.from({ length: n }, () => []);
  const link = (a: number, b: number) => {
    down[a].push(b);
    up[b].push(a);
  };
  for (const e of dag) {
    const chain = [e.u];
    for (let r = rank[e.u] + 1; r < rank[e.v]; r++) {
      const id = verts.length;
      verts.push({ id, w: 6, h: 0, real: false });
      vrank.push(r);
      up.push([]);
      down.push([]);
      layers[r].push(id);
      chain.push(id);
    }
    chain.push(e.v);
    for (let c = 0; c + 1 < chain.length; c++) link(chain[c], chain[c + 1]);
    chains.push({ k: e.k, verts: chain });
  }

  // --- ordering: barycentre sweeps, keep the best
  const posIn = new Float64Array(verts.length);
  const setPos = () => {
    for (const L of layers) L.forEach((v, i) => (posIn[v] = i));
  };
  setPos();
  // crossings between two ranks are the inversions among their edges: counted with a Fenwick tree
  const tree = new Int32Array(Math.max(1, ...layers.map((L) => L.length)) + 1);
  const crossings = () => {
    let c = 0;
    for (let r = 0; r + 1 < layers.length; r++) {
      const m = layers[r + 1].length;
      tree.fill(0, 0, m + 1);
      let seen = 0;
      const L = layers[r];
      for (let i = 0; i < L.length; i++) {
        const to = down[L[i]];
        // edges from one node do not cross each other: count them all before adding any
        for (let k = 0; k < to.length; k++) {
          let upTo = 0;
          for (let p = posIn[to[k]] + 1; p > 0; p -= p & -p) upTo += tree[p];
          c += seen - upTo;
        }
        for (let k = 0; k < to.length; k++) for (let p = posIn[to[k]] + 1; p <= m; p += p & -p) tree[p]++;
        seen += to.length;
      }
    }
    return c;
  };
  let best = layers.map((L) => L.slice());
  let bestC = crossings();
  const iters = verts.length > 400 ? 4 : 14;
  for (let it = 0; it < iters && bestC > 0; it++) {
    const downward = it % 2 === 0;
    const rs = downward ? range(1, layers.length) : range(layers.length - 2, -1, -1);
    for (const r of rs) {
      const L = layers[r];
      const key = new Map<number, number>();
      for (const v of L) {
        const nb = downward ? up[v] : down[v];
        key.set(v, nb.length ? median(nb.map((x) => posIn[x])) : posIn[v]);
      }
      L.sort((a, b) => key.get(a)! - key.get(b)! || posIn[a] - posIn[b]);
      L.forEach((v, i) => (posIn[v] = i));
    }
    const c = crossings();
    if (c < bestC) {
      bestC = c;
      best = layers.map((L) => L.slice());
    }
  }
  for (let r = 0; r < layers.length; r++) layers[r] = best[r];
  setPos();

  // --- x: initial packing, then alternating least-squares refinement
  const cx = new Float64Array(verts.length);
  for (const L of layers) {
    let x = 0;
    for (const v of L) {
      cx[v] = x + verts[v].w / 2;
      x += verts[v].w + gapFor(verts[v]);
    }
  }
  const sweep = (L: number[], nbOf: (v: number) => number[]) => {
    const want = L.map((v) => {
      const nb = nbOf(v);
      if (!nb.length) return cx[v];
      let s = 0;
      for (const x of nb) s += cx[x];
      return s / nb.length;
    });
    const res = pav(
      want,
      L.map((v) => verts[v].w),
      L.map((v) => gapFor(verts[v])),
    );
    L.forEach((v, i) => (cx[v] = res[i]));
  };
  for (let it = 0; it < 10; it++) {
    for (let r = 1; r < layers.length; r++) sweep(layers[r], (v) => up[v]);
    for (let r = layers.length - 2; r >= 0; r--) sweep(layers[r], (v) => down[v]);
  }
  // both directions blended for the final pass
  for (let r = 0; r < layers.length; r++) sweep(layers[r], (v) => [...up[v], ...down[v]]);

  let minX = Infinity;
  let maxX = -Infinity;
  for (const L of layers)
    for (const v of L) {
      minX = Math.min(minX, cx[v] - verts[v].w / 2);
      maxX = Math.max(maxX, cx[v] + verts[v].w / 2);
    }
  if (!isFinite(minX)) {
    minX = 0;
    maxX = 0;
  }
  const flowW = maxX - minX;

  const xs = new Array(n).fill(0);
  const ys = new Array(n).fill(0);
  for (const L of layers) for (const v of L) if (verts[v].real) xs[v] = cx[v] - verts[v].w / 2 - minX;

  // --- where each edge crosses each gap between layers: chainX[c][k] is its x at the k-th vertex
  const chainX = chains.map((c) => c.verts.map((v) => cx[v] - minX));
  const last = (ci: number) => chains[ci].verts.length - 1;
  const spreadPorts = (end: 'out' | 'in') => {
    const by = new Map<number, number[]>();
    chains.forEach((c, ci) => {
      const v = c.verts[end === 'out' ? 0 : last(ci)];
      (by.get(v) ?? by.set(v, []).get(v)!).push(ci);
    });
    for (const [v, list] of by) {
      // aim straight at the other end, but stay off the rounded corners and apart from each other
      const inset = horiz ? sz[v].w * 0.3 : Math.max(sz[v].w * 0.15, Math.min(sz[v].h * 0.3, sz[v].w * 0.4));
      const lo = xs[v] + inset;
      const hi = xs[v] + sz[v].w - inset;
      const other = (ci: number) => chainX[ci][end === 'out' ? 1 : last(ci) - 1];
      list.sort((p, q) => other(p) - other(q) || p - q);
      const m = list.length;
      const gap = Math.min(24, (hi - lo) / Math.max(1, m - 1));
      const at = pav(list.map((ci) => clamp(other(ci), lo, hi)), list.map(() => 0), list.map(() => gap));
      list.forEach((ci, k) => {
        chainX[ci][end === 'out' ? 0 : last(ci)] = Math.min(Math.max(at[k], lo + k * gap), hi - (m - 1 - k) * gap);
      });
    }
  };
  spreadPorts('out');
  spreadPorts('in');

  // --- every edge that turns in a gap gets a lane there; a gap grows with its lanes
  const lanes = layers.map(() => [] as Turn[]);
  chains.forEach((c, ci) => {
    for (let k = 0; k + 1 < c.verts.length; k++) {
      const x1 = chainX[ci][k];
      const x2 = chainX[ci][k + 1];
      if (Math.abs(x1 - x2) > 0.5) lanes[vrank[c.verts[k]]].push({ ci, k, x1, x2, lane: 0 });
    }
  });
  const layerH = layers.map((L) => Math.max(0, ...L.map((v) => verts[v].h)));
  const layerY: number[] = [];
  const turnY = chains.map(() => new Map<number, number>());
  let acc = 0;
  let flowH = 0;
  for (let r = 0; r < layers.length; r++) {
    layerY.push(acc);
    flowH = acc + layerH[r];
    const count = assignLanes(lanes[r]);
    const step = Math.min(M.lane, 240 / Math.max(1, count - 1));
    const gap = Math.max(M.gapY, 2 * M.laneInset + (count - 1) * step);
    const first = flowH + (gap - (count - 1) * step) / 2;
    for (const t of lanes[r]) turnY[t.ci].set(t.k, first + t.lane * step);
    acc = flowH + gap;
  }
  for (let r = 0; r < layers.length; r++)
    for (const v of layers[r]) if (verts[v].real) ys[v] = layerY[r] + (layerH[r] - verts[v].h) / 2;

  // --- isolated nodes in a grid under the flow
  const iso = range(0, n).filter((i) => !connected[i]);
  let W = flowW;
  let H = flowH;
  let shift = 0;
  if (iso.length) {
    const g = grid(
      iso.map((i) => sz[i]),
      Math.max(2, flowW / Math.max(1, flowH)),
    );
    const top = flowH ? flowH + M.gapY * 0.8 : 0;
    const left = Math.max(0, (flowW - g.w) / 2);
    iso.forEach((i, k) => {
      xs[i] = left + g.xs[k];
      ys[i] = top + g.ys[k];
    });
    W = Math.max(flowW, g.w);
    H = top + g.h;
    if (g.w > flowW) {
      shift = (g.w - flowW) / 2;
      for (let i = 0; i < n; i++) if (connected[i]) xs[i] += shift;
    }
  }

  // --- routes: square paths, straight along the flow, turning only in their lane
  const routes: PlaceResult['routes'] = chains.map((c, ci) => {
    const a = c.verts[0];
    const b = c.verts[last(ci)];
    const X = chainX[ci];
    const pts: number[] = [X[0] + shift, ys[a] + sz[a].h];
    for (let k = 0; k < last(ci); k++) {
      const y = turnY[ci].get(k);
      if (y !== undefined) pts.push(X[k] + shift, y, X[k + 1] + shift, y);
    }
    pts.push(X[last(ci)] + shift, ys[b]);
    if (reversed[c.k]) {
      // drawn against the flow: start from the true source
      const back: number[] = [];
      for (let k = pts.length - 2; k >= 0; k -= 2) back.push(pts[k], pts[k + 1]);
      pts.splice(0, pts.length, ...back);
    }
    const e = edges[c.k];
    return { from: e.u, to: e.v, pts, count: e.w };
  });

  if (horiz) {
    for (const r of routes)
      for (let k = 0; k < r.pts.length; k += 2) {
        const t = r.pts[k];
        r.pts[k] = r.pts[k + 1];
        r.pts[k + 1] = t;
      }
    return { xs: ys, ys: xs, w: H, h: W, row, routes };
  }
  return { xs, ys, w: W, h: H, row, routes };
}

/** One edge crossing a gap between layers: it arrives at x1, leaves at x2, and turns in `lane`. */
type Turn = { ci: number; k: number; x1: number; x2: number; lane: number };

/**
 * Give every turn in a gap its own lane where it would otherwise lie on another, ordered so that
 * the edges cross as little as possible. Returns the number of lanes used.
 */
function assignLanes(turns: Turn[]): number {
  const n = turns.length;
  if (n < 2) return n;
  const near = 6;
  const lo = turns.map((t) => Math.min(t.x1, t.x2));
  const hi = turns.map((t) => Math.max(t.x1, t.x2));
  const covers = (i: number, x: number) => x > lo[i] - near && x < hi[i] + near;
  // crossings if i's lane lies before j's: i goes on past j's lane, j came past i's; and two
  // edges in one column must not run on top of each other
  const cost = (i: number, j: number) =>
    Number(covers(j, turns[i].x2)) + Number(covers(i, turns[j].x1)) + (Math.abs(turns[i].x2 - turns[j].x1) < near ? 4 : 0);
  const order = range(0, n).sort((a, b) => lo[a] - lo[b] || a - b);
  if (n <= 1500) {
    // greedy linear ordering: repeatedly take the turn that most wants to come first
    const pull = new Float64Array(n);
    // turns that do not meet do not care: only neighbours in `order`, sorted by where they begin, can
    const meets: { j: number; want: number }[][] = turns.map(() => []);
    for (let p = 0; p < n; p++) {
      const i = order[p];
      for (let q = p + 1; q < n; q++) {
        const j = order[q];
        if (lo[j] > hi[i] + near) break;
        const want = cost(j, i) - cost(i, j);
        if (!want) continue;
        pull[i] += want;
        pull[j] -= want;
        meets[i].push({ j, want: -want });
        meets[j].push({ j: i, want });
      }
    }
    const left = order.splice(0, n);
    while (left.length) {
      let at = 0;
      for (let k = 1; k < left.length; k++) if (pull[left[k]] > pull[left[at]]) at = k;
      const [i] = left.splice(at, 1);
      order.push(i);
      for (const m of meets[i]) pull[m.j] -= m.want;
    }
  }
  let count = 0;
  const done: number[] = [];
  for (const i of order) {
    let lane = 0;
    for (const j of done) if (lo[j] < hi[i] + near && hi[j] > lo[i] - near) lane = Math.max(lane, turns[j].lane + 1);
    turns[i].lane = lane;
    count = Math.max(count, lane + 1);
    done.push(i);
  }
  return count;
}

function gapFor(v: { real: boolean }) {
  return v.real ? M.gapX : 10;
}

/**
 * Pool-adjacent-violators: minimise sum (x_i - want_i)^2 subject to
 * x_{i+1} - x_i >= (w_i + w_{i+1})/2 + gap_i. Exact, O(n).
 */
function pav(want: number[], w: number[], gap: number[]): number[] {
  const n = want.length;
  if (!n) return [];
  const off = new Float64Array(n);
  for (let i = 1; i < n; i++) off[i] = off[i - 1] + (w[i - 1] + w[i]) / 2 + Math.max(gap[i - 1], gap[i]);
  // blocks of (sum, count, start)
  const bs: { sum: number; cnt: number; start: number }[] = [];
  for (let i = 0; i < n; i++) {
    bs.push({ sum: want[i] - off[i], cnt: 1, start: i });
    while (bs.length > 1) {
      const b = bs[bs.length - 1];
      const a = bs[bs.length - 2];
      if (a.sum / a.cnt <= b.sum / b.cnt) break;
      a.sum += b.sum;
      a.cnt += b.cnt;
      bs.pop();
    }
  }
  const res = new Array(n);
  for (let k = 0; k < bs.length; k++) {
    const b = bs[k];
    const val = b.sum / b.cnt;
    for (let i = b.start; i < b.start + b.cnt; i++) res[i] = val + off[i];
  }
  return res;
}

function median(a: number[]) {
  const s = a.slice().sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function range(a: number, b: number, step = 1): number[] {
  const r: number[] = [];
  if (step > 0) for (let i = a; i < b; i += step) r.push(i);
  else for (let i = a; i > b; i += step) r.push(i);
  return r;
}
