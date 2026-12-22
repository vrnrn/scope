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
  ipad: 14,
  minLeafW: 112,
  maxLeafW: 236,
  maxNoteW: 300,
  gapX: 28,
  gapY: 60,
  gridGap: 22,
  maxScale: 0.42,
};

const M = METRICS;

export function layoutWorld(world: World, measure: Measurer = approxMeasure): WorldLayout {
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
      const inner = w - 2 * M.pad;
      const labelLines = wrap(n.label, inner, M.label, measure, true, mono);
      const sig = n.signature && fitLine(n.signature, inner, M.sig, measure);
      const noteLines = n.noteText ? wrap(n.noteText, inner, M.note, measure) : [];
      let h = M.pad * 2 + labelLines.length * M.label * M.labelLH;
      if (sig) h += M.sig * 1.5;
      if (noteLines.length) h += 6 + noteLines.length * M.note * M.noteLH;
      h = Math.max(h, n.style.shape === 'person' ? 64 : n.style.shape === 'cylinder' ? 62 : 46);
      if (n.style.shape === 'cylinder') h += 10;
      if (n.style.shape === 'pipe') w += 16;
      nodes[i] = {
        x: 0, y: 0, w, h, ix: 0, iy: 0, s: 1, cw: 0, ch: 0, headerH: 0,
        labelLines, sig, noteLines, container: false,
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
    const target = isRoot ? 1.65 : 1.35;
    const fixedDir = n.style.dir ?? (isRoot ? ((world.attrs.dir as 'down' | 'right' | undefined) ?? null) : null);
    let res: PlaceResult;
    if (mode === 'row') res = line(sizes, 'x');
    else if (mode === 'column') res = line(sizes, 'y');
    else if (mode === 'flow' && edges.length) {
      const fit = (r: PlaceResult) => Math.abs(Math.log(r.w / r.h / target)) + 0.15 * Math.log((r.w * r.h) / 1e4);
      if (fixedDir) res = layered(sizes, edges, fixedDir);
      else {
        // pick the direction whose shape best fits the frame it will be shown in
        const a = layered(sizes, edges, 'down');
        const b = layered(sizes, edges, 'right');
        res = fit(b) < fit(a) - 0.05 ? b : a;
        // long chains make slivers: a grid in declaration order reads better there
        if (!n.style.layout && kids.length >= 8 && Math.abs(Math.log(res.w / res.h / target)) > Math.log(3)) {
          const g = grid(sizes, target);
          if (fit(g) < fit(res) - 0.3) res = g;
        }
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
        labelLines: [n.label], sig: null, noteLines: [], container: true,
      };
      continue;
    }

    // Box size grows slowly with complexity, interior scaled to fit.
    let desc = 0;
    const st2 = [...kids];
    while (st2.length) {
      const c = st2.pop()!;
      desc++;
      st2.push(...world.nodes[c].children);
    }
    const lw = measure(n.label, M.label, true, mono);
    let W = clamp(190 + 26 * Math.sqrt(desc), 210, 440);
    W = Math.max(W, lw + 2 * M.pad + 40);
    const labelLines = [n.label];
    const noteLines = n.noteText ? wrap(n.noteText, W - 2 * M.pad, M.note, measure) : [];
    const headerH = M.pad + M.label * M.labelLH + (noteLines.length ? 4 + noteLines.length * M.note * M.noteLH : 0) + M.pad * 0.6;
    const innerW = W - 2 * M.ipad;
    let s = Math.min(M.maxScale, innerW / cw);
    const maxInnerH = W * 1.15;
    if (ch * s > maxInnerH) s = maxInnerH / ch;
    const iw = cw * s;
    const ih = ch * s;
    const H = headerH + ih + M.ipad;
    nodes[i] = {
      x: 0, y: 0, w: W, h: H,
      ix: (W - iw) / 2, iy: headerH, s, cw, ch, headerH,
      labelLines, sig: n.signature, noteLines, container: true,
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
 */
export function layered(sizes: Size[], edgesIn: [number, number, number][], dir: 'down' | 'right'): PlaceResult {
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
  while (q.length) {
    const u = q.shift()!;
    topo.push(u);
    for (const v of succ[u]) {
      rank[v] = Math.max(rank[v], rank[u] + 1);
      if (--indeg[v] === 0) q.push(v);
    }
  }
  // pull sources down next to their earliest successor (tighter edges)
  for (let t = topo.length - 1; t >= 0; t--) {
    const u = topo[t];
    if (pred[u].length === 0 && succ[u].length) {
      rank[u] = Math.min(...succ[u].map((v) => rank[v])) - 1;
    }
  }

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
  const crossings = () => {
    let c = 0;
    for (let r = 0; r + 1 < layers.length; r++) {
      const segs: [number, number][] = [];
      for (const a of layers[r]) for (const b of down[a]) segs.push([posIn[a], posIn[b]]);
      for (let i = 0; i < segs.length; i++)
        for (let j = i + 1; j < segs.length; j++) {
          const [a1, b1] = segs[i];
          const [a2, b2] = segs[j];
          if ((a1 - a2) * (b1 - b2) < 0) c++;
        }
      if (c > 1e6) return c;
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

  // --- y per layer
  const layerH = layers.map((L) => Math.max(0, ...L.map((v) => verts[v].h)));
  const layerY: number[] = [];
  let acc = 0;
  for (const h of layerH) {
    layerY.push(acc);
    acc += h + M.gapY;
  }
  const flowH = Math.max(0, acc - M.gapY);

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
  for (let r = 0; r < layers.length; r++)
    for (const v of layers[r]) {
      if (!verts[v].real) continue;
      xs[v] = cx[v] - verts[v].w / 2 - minX;
      ys[v] = layerY[r] + (layerH[r] - verts[v].h) / 2;
    }

  // --- isolated nodes in a grid under the flow
  const iso = range(0, n).filter((i) => !connected[i]);
  let W = flowW;
  let H = flowH;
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
      const shift = (g.w - flowW) / 2;
      for (let i = 0; i < n; i++) if (connected[i]) xs[i] += shift;
      for (let v = 0; v < verts.length; v++) cx[v] += shift;
    }
  }

  // --- routes with spread ports
  const routes: PlaceResult['routes'] = [];
  const outPorts = new Map<number, number[]>(); // node -> chain indexes leaving bottom
  const inPorts = new Map<number, number[]>();
  chains.forEach((c, ci) => {
    const a = c.verts[0];
    const b = c.verts[c.verts.length - 1];
    (outPorts.get(a) ?? outPorts.set(a, []).get(a)!).push(ci);
    (inPorts.get(b) ?? inPorts.set(b, []).get(b)!).push(ci);
  });
  const portX = (node: number, ci: number, map: Map<number, number[]>, nextOf: (ci: number) => number) => {
    const list = map.get(node)!;
    if (list.length === 1) return xs[node] + sz[node].w / 2;
    const sorted = list.slice().sort((p, q) => cx[nextOf(p)] - cx[nextOf(q)]);
    const k = sorted.indexOf(ci);
    const span = sz[node].w * 0.6;
    return xs[node] + sz[node].w / 2 - span / 2 + (span * k) / (list.length - 1);
  };
  chains.forEach((c, ci) => {
    const vs = c.verts;
    const a = vs[0];
    const b = vs[vs.length - 1];
    const pts: number[] = [];
    pts.push(portX(a, ci, outPorts, (i) => chains[i].verts[1]), ys[a] + sz[a].h);
    for (let k = 1; k < vs.length - 1; k++) {
      const v = vs[k];
      const shift = minX;
      pts.push(cx[v] - shift, layerY[vrank[v]] + layerH[vrank[v]] / 2);
    }
    pts.push(portX(b, ci, inPorts, (i) => chains[i].verts[chains[i].verts.length - 2]), ys[b]);
    // fix shift for virtual points (real nodes already shifted)
    const e = edges[c.k];
    let from = e.u;
    let to = e.v;
    let p = pts;
    if (reversed[c.k]) {
      // reverse polyline so it runs from the true source
      const rp: number[] = [];
      for (let k = p.length - 2; k >= 0; k -= 2) rp.push(p[k], p[k + 1]);
      p = rp;
      from = e.u;
      to = e.v;
    }
    routes.push({ from, to, pts: p, count: e.w });
  });

  if (horiz) {
    for (const r of routes)
      for (let k = 0; k < r.pts.length; k += 2) {
        const t = r.pts[k];
        r.pts[k] = r.pts[k + 1];
        r.pts[k + 1] = t;
      }
    return { xs: ys, ys: xs, w: H, h: W, routes };
  }
  return { xs, ys, w: W, h: H, routes };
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
