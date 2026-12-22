import type { World, WorldLayout } from '@scope/core';

/** screen = k * p + t, for points p in some node's interior frame. */
export type Xf = { k: number; tx: number; ty: number };

/**
 * The camera is anchored to a node: (cx, cy) is the point in the anchor's interior
 * frame shown at the viewport centre, and z is pixels per interior unit.
 * Re-rooting keeps every number well-conditioned at any depth.
 */
export type Camera = { anchor: number; cx: number; cy: number; z: number };

export class Space {
  world: World;
  layout: WorldLayout;
  vw = 1;
  vh = 1;

  constructor(world: World, layout: WorldLayout) {
    this.world = world;
    this.layout = layout;
  }

  anchorXf(cam: Camera): Xf {
    return { k: cam.z, tx: this.vw / 2 - cam.z * cam.cx, ty: this.vh / 2 - cam.z * cam.cy };
  }

  childXf(p: Xf, c: number): Xf {
    const L = this.layout.nodes[c];
    return { k: p.k * L.s, tx: p.tx + p.k * (L.x + L.ix), ty: p.ty + p.k * (L.y + L.iy) };
  }

  parentXf(cx: Xf, c: number): Xf {
    const L = this.layout.nodes[c];
    const k = cx.k / L.s;
    return { k, tx: cx.tx - k * (L.x + L.ix), ty: cx.ty - k * (L.y + L.iy) };
  }

  /** Interior transforms along the anchor's ancestor chain (anchor..root). */
  pathXfs(cam: Camera): Map<number, Xf> {
    const m = new Map<number, Xf>();
    let x = this.anchorXf(cam);
    let n = cam.anchor;
    m.set(n, x);
    while (n !== 0) {
      x = this.parentXf(x, n);
      n = this.world.nodes[n].parent;
      m.set(n, x);
    }
    return m;
  }

  /** Interior transform for any node, composed from the nearest anchor-chain ancestor. */
  xfOf(node: number, path: Map<number, Xf>): Xf {
    const chain: number[] = [];
    let n = node;
    while (!path.has(n)) {
      chain.push(n);
      n = this.world.nodes[n].parent;
    }
    let x = path.get(n)!;
    for (let i = chain.length - 1; i >= 0; i--) x = this.childXf(x, chain[i]);
    return x;
  }

  /** Screen rect of a node's box given its parent's interior transform. */
  boxRect(parentXf: Xf, n: number) {
    const L = this.layout.nodes[n];
    return { x: parentXf.k * L.x + parentXf.tx, y: parentXf.k * L.y + parentXf.ty, w: parentXf.k * L.w, h: parentXf.k * L.h };
  }

  /** Re-root the camera into a child or out to the parent as needed. Mutates and returns cam. */
  reroot(cam: Camera): Camera {
    const W = this.vw;
    const H = this.vh;
    for (let guard = 0; guard < 512; guard++) {
      const ax = this.anchorXf(cam);
      // ascend?
      if (cam.anchor !== 0) {
        const px = this.parentXf(ax, cam.anchor);
        const r = this.boxRect(px, cam.anchor);
        const small = Math.max(r.w / W, r.h / H) < 0.45;
        const away = W / 2 < r.x - r.w || W / 2 > r.x + 2 * r.w || H / 2 < r.y - r.h || H / 2 > r.y + 2 * r.h;
        if (small || away) {
          const L = this.layout.nodes[cam.anchor];
          cam.cx = L.x + L.ix + L.s * cam.cx;
          cam.cy = L.y + L.iy + L.s * cam.cy;
          cam.z = cam.z / L.s;
          cam.anchor = this.world.nodes[cam.anchor].parent;
          continue;
        }
      }
      // descend?
      let moved = false;
      for (const c of this.world.nodes[cam.anchor].children) {
        const L = this.layout.nodes[c];
        if (!L.container) continue;
        const r = this.boxRect(ax, c);
        if (r.x <= W / 2 && r.x + r.w >= W / 2 && r.y <= H / 2 && r.y + r.h >= H / 2 && Math.min(r.w / W, r.h / H) > 0.7) {
          cam.cx = (cam.cx - L.x - L.ix) / L.s;
          cam.cy = (cam.cy - L.y - L.iy) / L.s;
          cam.z = cam.z * L.s;
          cam.anchor = c;
          moved = true;
          break;
        }
      }
      if (!moved) break;
    }
    return cam;
  }

  /** The node the "home" view frames: the world, or its only top-level container. */
  home(): number {
    const top = this.world.nodes[0].children;
    return top.length === 1 && this.layout.nodes[top[0]].container ? top[0] : 0;
  }

  /** Camera that frames node `n` (in its parent's frame). */
  fitCamera(n: number, margin = 0.12): Camera {
    if (n === 0) {
      const L = this.layout.nodes[0];
      margin *= 0.6; // nothing around the whole world to show
      const z = Math.min(this.vw / (L.cw * (1 + 2 * margin) || 1), this.vh / (L.ch * (1 + 2 * margin) || 1));
      return { anchor: 0, cx: L.cw / 2, cy: L.ch / 2, z };
    }
    const p = this.world.nodes[n].parent;
    const L = this.layout.nodes[n];
    let z = Math.min(this.vw / (L.w * (1 + 2 * margin)), this.vh / (L.h * (1 + 2 * margin)));
    // Leaves: do not zoom so far that the label becomes absurd
    if (!L.container) z = Math.min(z, 2.2);
    return this.reroot({ anchor: p, cx: L.x + L.w / 2, cy: L.y + L.h / 2, z });
  }

  /** Box of node `n` expressed in the interior frame of its ancestor `f`. */
  rectIn(n: number, f: number): { x: number; y: number; w: number; h: number } {
    const L = this.layout.nodes[n];
    let x = L.x;
    let y = L.y;
    let w = L.w;
    let h = L.h;
    for (let p = this.world.nodes[n].parent; p !== f && p > 0; p = this.world.nodes[p].parent) {
      const P = this.layout.nodes[p];
      x = P.x + P.ix + P.s * x;
      y = P.y + P.iy + P.s * y;
      w *= P.s;
      h *= P.s;
    }
    return { x, y, w, h };
  }

  /** Camera that frames two nodes together (an edge), anchored at their common ancestor. */
  fitPair(a: number, b: number, margin = 0.14): Camera {
    if (this.isAncestor(a, b)) return this.fitCamera(a);
    if (this.isAncestor(b, a)) return this.fitCamera(b);
    const f = this.lca(a, b);
    const ra = this.rectIn(a, f);
    const rb = this.rectIn(b, f);
    const x0 = Math.min(ra.x, rb.x);
    const y0 = Math.min(ra.y, rb.y);
    const x1 = Math.max(ra.x + ra.w, rb.x + rb.w);
    const y1 = Math.max(ra.y + ra.h, rb.y + rb.h);
    const z = Math.min(this.vw / ((x1 - x0) * (1 + 2 * margin)), this.vh / ((y1 - y0) * (1 + 2 * margin)));
    return this.reroot({ anchor: f, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, z });
  }

  /** Express a camera in the frame of an ancestor `f` of its anchor. */
  liftCamera(cam: Camera, f: number): Camera {
    const c = { ...cam };
    while (c.anchor !== f) {
      const L = this.layout.nodes[c.anchor];
      c.cx = L.x + L.ix + L.s * c.cx;
      c.cy = L.y + L.iy + L.s * c.cy;
      c.z = c.z / L.s;
      c.anchor = this.world.nodes[c.anchor].parent;
    }
    return c;
  }

  lca(a: number, b: number): number {
    const ns = this.world.nodes;
    while (ns[a].depth > ns[b].depth) a = ns[a].parent;
    while (ns[b].depth > ns[a].depth) b = ns[b].parent;
    while (a !== b) {
      a = ns[a].parent;
      b = ns[b].parent;
    }
    return a;
  }

  isAncestor(a: number, b: number): boolean {
    const ns = this.world.nodes;
    while (b > 0 && ns[b].depth > ns[a].depth) b = ns[b].parent;
    return a === b;
  }
}

/**
 * Optimal zoom-pan path (van Wijk & Nuij 2003), in a cancellation-free form.
 * u: centre, w: visible width, both in one common frame. `at(t)` returns the width and the
 * offsets of the centre from u0 and from u1, so callers can place the camera relative to the
 * nearer endpoint's own frame and keep full precision at any depth ratio.
 */
export function flightPath(u0: [number, number], w0: number, u1: [number, number], w1: number, rho = 1.4) {
  const dx = u1[0] - u0[0];
  const dy = u1[1] - u0[1];
  const d = Math.hypot(dx, dy);
  const rho2 = rho * rho;
  const rho4 = rho2 * rho2;
  if (d < 1e-9 * Math.max(w0, w1)) {
    const S = Math.log(w1 / w0) / rho;
    return {
      S: Math.abs(S),
      at(t: number) {
        return { w: w0 * Math.exp(rho * S * t), fromStart: [t * dx, t * dy] as [number, number], toEnd: [(t - 1) * dx, (t - 1) * dy] as [number, number] };
      },
    };
  }
  const ux = dx / d;
  const uy = dy / d;
  const b0 = (w1 * w1 - w0 * w0 + rho4 * d * d) / (2 * w0 * rho2 * d);
  const b1 = (w1 * w1 - w0 * w0 - rho4 * d * d) / (2 * w1 * rho2 * d);
  const r0 = -Math.asinh(b0);
  const r1 = -Math.asinh(b1);
  const S = (r1 - r0) / rho;
  const ch0 = Math.cosh(r0);
  return {
    S,
    at(t: number) {
      const s = t * S;
      const a = rho * s + r0;
      // u(s) - u0  = w0/rho^2 * sinh(rho s) / cosh(a)
      const f = ((w0 / rho2) * Math.sinh(rho * s)) / Math.cosh(a);
      // u1 - u(s)  = w0 cosh r0 / rho^2 * sinh(rho (S - s)) / (cosh(rho S + r0) cosh(a))
      const g = ((w0 * ch0) / rho2) * Math.sinh(rho * (S - s)) / (Math.cosh(rho * S + r0) * Math.cosh(a));
      return {
        w: (w0 * ch0) / Math.cosh(a),
        fromStart: [f * ux, f * uy] as [number, number],
        toEnd: [-g * ux, -g * uy] as [number, number],
      };
    },
  };
}

/** Product of interior scales from ancestor `f` down to node `n` (units of f per unit of n). */
export function scaleBetween(space: Space, f: number, n: number): number {
  let k = 1;
  while (n !== f) {
    k *= space.layout.nodes[n].s;
    n = space.world.nodes[n].parent;
  }
  return k;
}

export const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
