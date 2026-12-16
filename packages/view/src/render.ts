import { METRICS as M, type Edge, type NodeLayout, type ScopeNode } from '@scope/core';
import { Space, smoothstep, type Camera, type Xf } from './space.ts';
import { paintFor, type Theme } from './theme.ts';

export type Vis = {
  node: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** px per unit of the frame the box lives in */
  k: number;
  /** interior transform (containers) */
  xf: Xf;
  /** how solidly it is shown (0..1): legibility of its level */
  alpha: number;
  /** opacity used to paint it */
  paint: number;
  /** recorded for edge routing only; not painted */
  off: boolean;
};

export type FrameState = {
  hover: number;
  selected: number;
  /** node ids matching search, highlighted */
  marks: Set<number> | null;
  /** during fast motion we skip expensive detail */
  moving: boolean;
};

export type FrameResult = {
  vis: Vis[];
  byNode: Map<number, Vis>;
  drawn: number;
  edgesDrawn: number;
  focus: number;
  offscreenTargets: { node: number; x: number; y: number; angle: number; label: string }[];
};

type Agg = { a: Vis; b: Vis; edges: Edge[]; folded: boolean; lca: number };

const LEG0 = 4.5; // child label px where children start to read
const LEG1 = 9.5;
const MAX_DRAW = 9000;

/** Canvas text measurement, cached at 100px and scaled linearly. */
export class TextCache {
  private ctx: CanvasRenderingContext2D;
  private cache = new Map<string, number>();
  private theme: Theme;
  constructor(theme: Theme) {
    // a private context: measuring must never disturb the drawing context's font state
    const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1) : document.createElement('canvas');
    this.ctx = c.getContext('2d') as CanvasRenderingContext2D;
    this.theme = theme;
  }
  setTheme(t: Theme) {
    if (t.font !== this.theme.font || t.mono !== this.theme.mono) this.cache.clear();
    this.theme = t;
  }
  width(text: string, size: number, bold: boolean, mono: boolean): number {
    const key = (bold ? 'b' : 'r') + (mono ? 'm' : 's') + text;
    let w = this.cache.get(key);
    if (w === undefined) {
      this.ctx.font = fontStr(100, bold, mono, this.theme);
      w = this.ctx.measureText(text).width;
      if (this.cache.size > 50000) this.cache.clear();
      this.cache.set(key, w);
    }
    return (w * size) / 100;
  }
}

export function fontStr(px: number, bold: boolean, mono: boolean, t: Theme) {
  return `${bold ? 600 : 400} ${px.toFixed(2)}px ${mono ? t.mono : t.font}`;
}

export class Renderer {
  space: Space;
  theme: Theme;
  text: TextCache;
  ctx: CanvasRenderingContext2D;
  /** edges indexed by endpoint for highlight */
  private edgesOf: Map<number, number[]> = new Map();

  constructor(ctx: CanvasRenderingContext2D, space: Space, theme: Theme, text: TextCache) {
    this.ctx = ctx;
    this.space = space;
    this.theme = theme;
    this.text = text;
    this.index();
  }

  setSpace(space: Space) {
    this.space = space;
    this.index();
  }

  private index() {
    this.edgesOf.clear();
    for (const e of this.space.world.edges) {
      for (const n of [e.from, e.to]) {
        const a = this.edgesOf.get(n);
        if (a) a.push(e.idx);
        else this.edgesOf.set(n, [e.idx]);
      }
    }
  }

  draw(cam: Camera, st: FrameState): FrameResult {
    const { ctx, space, theme } = this;
    const W = space.vw;
    const H = space.vh;
    ctx.fillStyle = theme.bg;
    ctx.fillRect(0, 0, W, H);

    const path = space.pathXfs(cam);
    const res: FrameResult = { vis: [], byNode: new Map(), drawn: 0, edgesDrawn: 0, focus: 0, offscreenTargets: [] };
    const rootXf = path.get(0)!;
    this.drawDots(rootXf);

    // pass 1: decide what is visible (and where everything nearby is)
    const rootVis: Vis = { node: 0, x: -1e9, y: -1e9, w: 2e9, h: 2e9, k: rootXf.k, xf: rootXf, alpha: 1, paint: 1, off: false };
    res.byNode.set(0, rootVis);
    this.collect(0, rootXf, 1, path, res);

    // pass 2: edges, split into those that tuck under sibling boxes and those that reach deeper
    const { under, over } = this.aggregateEdges(res, st);
    const ns = space.world.nodes;
    const ls = space.layout.nodes;
    for (const g of under.get(0) ?? []) this.paintEdge(g, st, res);
    for (const v of res.vis) {
      if (v.off) continue;
      this.drawNode(ns[v.node], ls[v.node], v, st);
      const u = under.get(v.node);
      if (u) for (const g of u) this.paintEdge(g, st, res);
    }
    for (const g of over) this.paintEdge(g, st, res);
    this.drawOffscreen(res);

    // focus: deepest container that covers the centre substantially
    let focus = 0;
    for (const v of res.vis) {
      if (v.off || v.alpha < 0.6) continue;
      if (v.x <= W / 2 && v.x + v.w >= W / 2 && v.y <= H / 2 && v.y + v.h >= H / 2 && (v.w > W * 0.3 || v.h > H * 0.3))
        focus = v.node;
    }
    res.focus = focus;
    return res;
  }

  private drawDots(xf: Xf) {
    // subtle dot grid that scales with the root frame, fading between octaves
    const { ctx, space, theme } = this;
    let step = 40 * xf.k;
    while (step < 18) step *= 4;
    while (step > 72) step /= 4;
    const a = smoothstep(18, 40, step);
    ctx.fillStyle = theme.grid;
    ctx.globalAlpha = 0.6 + 0.4 * a;
    const ox = ((xf.tx % step) + step) % step;
    const oy = ((xf.ty % step) + step) % step;
    for (let x = ox; x < space.vw; x += step) for (let y = oy; y < space.vh; y += step) ctx.fillRect(x - 0.75, y - 0.75, 1.5, 1.5);
    ctx.globalAlpha = 1;
  }

  /** Pre-order walk of everything worth drawing. Off-screen siblings are recorded (not descended) so edges can fold onto them. */
  private collect(p: number, xf: Xf, parentPaint: number, path: Map<number, Xf>, res: FrameResult) {
    const { space } = this;
    const W = space.vw;
    const H = space.vh;
    const ns = space.world.nodes;
    const ls = space.layout.nodes;
    const labelPx = M.label * xf.k;
    if (labelPx < 0.9) return;
    const leg = p === 0 ? 1 : smoothstep(LEG0, LEG1, labelPx);
    // silhouettes are visible before they are legible; fully solid once legible
    const paint = parentPaint * (0.28 + 0.72 * leg);
    const alpha = leg * (res.byNode.get(p)?.alpha ?? 1);

    for (const c of ns[p].children) {
      const L = ls[c];
      const x = xf.k * L.x + xf.tx;
      const y = xf.k * L.y + xf.ty;
      const w = xf.k * L.w;
      const h = xf.k * L.h;
      const off = x > W || y > H || x + w < 0 || y + h < 0 || w < 1.2 || res.drawn > MAX_DRAW;
      const cxf = path.get(c) ?? space.childXf(xf, c);
      const v: Vis = { node: c, x, y, w, h, k: xf.k, xf: cxf, alpha, paint, off };
      res.vis.push(v);
      res.byNode.set(c, v);
      if (off) continue;
      res.drawn++;
      if (L.container && w > 16) this.collect(c, cxf, paint, path, res);
    }
  }

  private drawNode(n: ScopeNode, L: NodeLayout, v: Vis, st: FrameState) {
    const alpha = v.paint;
    const { ctx, theme } = this;
    const { x, y, w, h, k } = v;
    const paint = paintFor(n.style.hue, theme);
    const hovered = st.hover === n.idx;
    const selected = st.selected === n.idx;
    const marked = st.marks?.has(n.idx) ?? false;
    const dimmed = st.marks !== null && !marked;
    ctx.globalAlpha = alpha * (dimmed ? 0.35 : 1);

    const shape = L.container && n.style.shape !== 'cylinder' ? 'box' : n.style.shape;
    const r = Math.min(shape === 'round' ? 12 * k : (L.container ? 9 : 7) * k, h / 2, w / 2);
    const group = n.style.border === 'none';

    // body
    this.shapePath(shape, x, y, w, h, r);
    ctx.fillStyle = group ? (theme.dark ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.022)') : L.container ? paint.inner : paint.fill;
    ctx.fill();
    if (L.container && !group && w > 30) {
      // header band
      ctx.save();
      this.shapePath(shape, x, y, w, h, r);
      ctx.clip();
      ctx.fillStyle = paint.fill;
      ctx.fillRect(x, y, w, L.headerH * k);
      ctx.restore();
    }
    if (n.style.border !== 'none' || hovered || selected || marked) {
      const sw = hovered || selected || marked ? Math.max(1.6, Math.min(3, 1.6 * k)) : Math.max(0.6, Math.min(1.6, 1.1 * k));
      ctx.lineWidth = sw;
      ctx.strokeStyle = selected || marked ? theme.focus : hovered ? paint.accent : paint.stroke;
      ctx.setLineDash(n.style.border === 'dashed' ? [5 * Math.min(k, 2), 4 * Math.min(k, 2)] : []);
      this.shapePath(shape, x, y, w, h, r);
      ctx.stroke();
      ctx.setLineDash([]);
      if (shape === 'cylinder') this.cylinderLip(x, y, w, h);
    }

    if (w < 10) {
      ctx.globalAlpha = 1;
      return;
    }

    // text
    const pad = M.pad * k;
    const lpx = M.label * k;
    const textA = smoothstep(2.5, 5.5, lpx);
    const mono = n.style.mono;
    if (textA > 0.01) {
      const base = ctx.globalAlpha;
      if (L.container) {
        // sticky header label: stays on screen while the box is huge
        const lw = this.text.width(n.label, lpx, true, mono);
        const kindLabel = n.kind === 'box' || n.kind === 'group' ? '' : n.kind.toUpperCase();
        const lx = x + pad;
        const ly = y + pad;
        const W = this.space.vw;
        const cap = Math.min(lpx, 64);
        ctx.globalAlpha = base * textA;
        ctx.fillStyle = theme.text;
        ctx.textBaseline = 'top';
        ctx.font = fontStr(cap, true, mono, theme);
        ctx.fillText(n.label, lx, ly + (lpx - cap) * 0.2);
        if (kindLabel && lpx > 7) {
          const kpx = Math.min(8.5 * k, 22);
          ctx.font = fontStr(kpx, true, false, theme);
          ctx.fillStyle = paint.accent;
          ctx.globalAlpha = base * textA * 0.75;
          const kw = ctx.measureText(kindLabel).width;
          const kx = Math.min(x + w - pad - kw, W - 12 - kw);
          if (kx > lx + Math.min(lw, this.text.width(n.label, cap, true, mono)) + 8) ctx.fillText(kindLabel, kx, ly + 2 * Math.min(k, 2.5));
        }
        if (L.noteLines.length) this.drawNote(L.noteLines, x + pad, y + pad + lpx * M.labelLH + 4 * k, k, base);
      } else {
        const hasDetail = L.noteLines.length > 0 || !!L.sig;
        ctx.globalAlpha = base * textA;
        ctx.fillStyle = theme.text;
        ctx.textBaseline = 'top';
        ctx.font = fontStr(lpx, true, mono, theme);
        const lh = lpx * M.labelLH;
        let ty = hasDetail ? y + pad : y + (h - L.labelLines.length * lh) / 2 + (lh - lpx) / 2;
        if (n.style.shape === 'cylinder' && !hasDetail) ty += 5 * k;
        for (const line of L.labelLines) {
          const lw = this.text.width(line, lpx, true, mono);
          const tx = hasDetail ? x + pad + (n.style.shape === 'person' ? 14 * k : 0) : x + (w - lw) / 2;
          ctx.fillText(line, tx, ty);
          ty += lh;
        }
        if (n.style.shape === 'person') this.personGlyph(x + pad, hasDetail ? y + pad + lpx * 0.15 : y + h / 2 - lpx * 0.42, lpx * 0.7, paint.accent);
        if (L.sig) {
          const spx = M.sig * k;
          if (spx > 2.5) {
            ctx.globalAlpha = base * smoothstep(2.5, 5, spx);
            ctx.font = fontStr(spx, false, true, theme);
            ctx.fillStyle = theme.muted;
            ctx.fillText(L.sig, x + pad, ty + 1 * k);
          }
          ty += M.sig * 1.5 * k;
        }
        if (L.noteLines.length) this.drawNote(L.noteLines, x + pad, ty + 4 * k, k, base);
      }
    }
    ctx.globalAlpha = 1;
  }

  /** Notes are drawn tiny: greeked bars far away, readable text up close. */
  private drawNote(lines: string[], x: number, y: number, k: number, base: number) {
    const { ctx, theme } = this;
    const px = M.note * k;
    const lh = M.note * M.noteLH * k;
    if (px < 0.6) return;
    const H = this.space.vh;
    if (px < 3.6) {
      ctx.globalAlpha = base * 0.22;
      ctx.fillStyle = theme.muted;
      for (let i = 0; i < lines.length; i++) {
        const yy = y + i * lh;
        if (yy > H) break;
        ctx.fillRect(x, yy + px * 0.25, this.text.width(lines[i], px, false, false), Math.max(0.6, px * 0.55));
      }
      return;
    }
    ctx.globalAlpha = base * smoothstep(3.6, 6.5, px);
    ctx.fillStyle = theme.muted;
    ctx.textBaseline = 'top';
    ctx.font = fontStr(px, false, false, theme);
    for (let i = 0; i < lines.length; i++) {
      const yy = y + i * lh;
      if (yy + lh < 0) continue;
      if (yy > H) break;
      ctx.fillText(lines[i], x, yy);
    }
  }

  private shapePath(shape: string, x: number, y: number, w: number, h: number, r: number) {
    const ctx = this.ctx;
    ctx.beginPath();
    switch (shape) {
      case 'cylinder': {
        const ry = Math.min(h * 0.12, w * 0.12, 9 * (w / Math.max(w, 1)));
        ctx.moveTo(x, y + ry);
        ctx.ellipse(x + w / 2, y + ry, w / 2, ry, 0, Math.PI, 0);
        ctx.lineTo(x + w, y + h - ry);
        ctx.ellipse(x + w / 2, y + h - ry, w / 2, ry, 0, 0, Math.PI);
        ctx.closePath();
        return;
      }
      case 'pipe': {
        const rx = Math.min(w * 0.08, h * 0.3);
        ctx.moveTo(x + rx, y);
        ctx.lineTo(x + w - rx, y);
        ctx.ellipse(x + w - rx, y + h / 2, rx, h / 2, 0, -Math.PI / 2, Math.PI / 2);
        ctx.lineTo(x + rx, y + h);
        ctx.ellipse(x + rx, y + h / 2, rx, h / 2, 0, Math.PI / 2, (3 * Math.PI) / 2);
        ctx.closePath();
        return;
      }
      case 'hex': {
        const d = Math.min(h * 0.28, w * 0.15);
        ctx.moveTo(x + d, y);
        ctx.lineTo(x + w - d, y);
        ctx.lineTo(x + w, y + h / 2);
        ctx.lineTo(x + w - d, y + h);
        ctx.lineTo(x + d, y + h);
        ctx.lineTo(x, y + h / 2);
        ctx.closePath();
        return;
      }
      case 'note': {
        const f = Math.min(w, h) * 0.14;
        ctx.moveTo(x + r, y);
        ctx.lineTo(x + w - f, y);
        ctx.lineTo(x + w, y + f);
        ctx.lineTo(x + w, y + h - r);
        ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
        ctx.lineTo(x + r, y + h);
        ctx.arcTo(x, y + h, x, y + h - r, r);
        ctx.lineTo(x, y + r);
        ctx.arcTo(x, y, x + r, y, r);
        ctx.closePath();
        return;
      }
      case 'person':
      case 'round':
        ctx.roundRect(x, y, w, h, Math.min(h / 2, w / 2, Math.max(r, h * 0.3)));
        return;
      default:
        ctx.roundRect(x, y, w, h, r);
    }
  }

  private cylinderLip(x: number, y: number, w: number, h: number) {
    const ctx = this.ctx;
    const ry = Math.min(h * 0.12, w * 0.12, 9 * (w / Math.max(w, 1)));
    ctx.beginPath();
    ctx.ellipse(x + w / 2, y + ry, w / 2, ry, 0, 0, Math.PI);
    ctx.stroke();
  }

  private personGlyph(x: number, y: number, s: number, color: string) {
    const ctx = this.ctx;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x + s * 0.5, y + s * 0.3, s * 0.24, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(x + s * 0.5, y + s * 0.95, s * 0.42, s * 0.3, 0, Math.PI, 0);
    ctx.fill();
  }

  // ------------------------------------------------------------------ edges

  private visibleEndpoint(n: number, res: FrameResult): Vis | null {
    const ns = this.space.world.nodes;
    while (n > 0) {
      const v = res.byNode.get(n);
      if (v && v.alpha >= 0.5) return v;
      n = ns[n].parent;
    }
    return null;
  }

  private aggregateEdges(res: FrameResult, st: FrameState) {
    const { space } = this;
    const ns = space.world.nodes;
    const W = space.vw;
    const H = space.vh;
    const agg = new Map<string, Agg>();
    for (const e of space.world.edges) {
      const a = this.visibleEndpoint(e.from, res);
      const b = this.visibleEndpoint(e.to, res);
      if (!a || !b || a === b) continue;
      if (a.off && b.off) continue;
      if (space.isAncestor(a.node, b.node) || space.isAncestor(b.node, a.node)) continue;
      const key = `${a.node}>${b.node}`;
      const folded = a.node !== e.from || b.node !== e.to;
      const g = agg.get(key);
      if (g) {
        g.edges.push(e);
        g.folded ||= folded;
      } else agg.set(key, { a, b, edges: [e], folded, lca: -1 });
    }
    const under = new Map<number, Agg[]>();
    const over: Agg[] = [];
    for (const g of agg.values()) {
      const { a, b } = g;
      if ((a.x + a.w < 0 && b.x + b.w < 0) || (a.x > W && b.x > W) || (a.y + a.h < 0 && b.y + b.h < 0) || (a.y > H && b.y > H)) continue;
      if (Math.abs(a.x) > 4e5 || Math.abs(b.x) > 4e5 || Math.abs(a.y) > 4e5 || Math.abs(b.y) > 4e5) continue;
      g.lca = space.lca(a.node, b.node);
      if (ns[a.node].parent === g.lca && ns[b.node].parent === g.lca) {
        const l = under.get(g.lca);
        if (l) l.push(g);
        else under.set(g.lca, [g]);
      } else over.push(g);
    }
    void st;
    return { under, over };
  }

  private paintEdge(g: Agg, st: FrameState, res: FrameResult) {
    const { ctx, space, theme } = this;
    const { a, b, lca } = g;
    const lv = res.byNode.get(lca);
    const kL = lv ? lv.xf.k : a.k;
    const e0 = g.edges[0];
    const hl = st.hover >= 0 ? st.hover : st.selected;
    const touches =
      hl >= 0 && (space.isAncestor(hl, a.node) || space.isAncestor(hl, b.node) || space.isAncestor(a.node, hl) || space.isAncestor(b.node, hl));
    const dim = (hl >= 0 && !touches) || (st.marks !== null && !st.marks.has(a.node) && !st.marks.has(b.node));
    const alpha = Math.min(a.alpha, b.alpha) * (dim ? 0.16 : 1) * smoothstep(0.08, 0.35, kL);
    if (alpha < 0.02) return;
    res.edgesDrawn++;

    const heavy = e0.arrow === '=>';
    let lw = Math.max(0.8, Math.min(2.6, 1.3 * Math.sqrt(kL))) * (heavy ? 1.8 : 1);
    if (g.edges.length > 1) lw *= Math.min(2.2, 1 + Math.log2(g.edges.length) * 0.35);
    const color = e0.attrs.color
      ? e0.attrs.color.startsWith('#')
        ? e0.attrs.color
        : paintFor(e0.attrs.color, theme).stroke
      : touches
        ? theme.focus
        : theme.edge;

    // geometry: use the layout route when the visible endpoints are siblings with a route
    const pts = this.routeFor(a, b, lca, res) ?? this.dynamicCurve(a, b);
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = lw;
    const dashed = e0.arrow === '~>' || e0.attrs.style === 'dashed';
    ctx.setLineDash(dashed ? [6 * Math.min(1.5, lw), 5 * Math.min(1.5, lw)] : e0.attrs.style === 'dotted' ? [1.5, 4] : []);
    ctx.beginPath();
    ctx.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 6) ctx.bezierCurveTo(pts[i], pts[i + 1], pts[i + 2], pts[i + 3], pts[i + 4], pts[i + 5]);
    ctx.stroke();
    ctx.setLineDash([]);
    const n = pts.length;
    const head = Math.max(5, Math.min(14, lw * 4.2));
    if (e0.arrow !== '--') this.arrowHead(pts[n - 2], pts[n - 1], pts[n - 4], pts[n - 3], head);
    if (e0.arrow === '<->') this.arrowHead(pts[0], pts[1], pts[2], pts[3], head);

    // label
    const labels = [...new Set(g.edges.map((e) => e.label).filter(Boolean))] as string[];
    let text = labels.length === 1 ? labels[0] : labels.length > 1 ? `${labels[0]} +${labels.length - 1}` : '';
    if (g.folded && g.edges.length > 1) text = text ? `${text} · ${g.edges.length}` : `${g.edges.length} links`;
    const fpx = Math.min(13, 10.5 * kL);
    if (text && fpx > 6.5) {
      const m = bezierMid(pts);
      ctx.font = fontStr(fpx, false, false, theme);
      const tw = ctx.measureText(text).width;
      ctx.globalAlpha = alpha * smoothstep(6.5, 9, fpx);
      ctx.fillStyle = theme.edgeLabelBg;
      ctx.beginPath();
      ctx.roundRect(m[0] - tw / 2 - 5, m[1] - fpx * 0.75, tw + 10, fpx * 1.5, fpx * 0.5);
      ctx.fill();
      ctx.fillStyle = touches ? theme.focus : theme.muted;
      ctx.textBaseline = 'middle';
      ctx.fillText(text, m[0] - tw / 2, m[1] + fpx * 0.04);
    }
    ctx.globalAlpha = 1;
  }

  /** Returns cubic segments [x0,y0, c1x,c1y,c2x,c2y,x1,y1, ...] in screen space, or null. */
  private routeFor(a: Vis, b: Vis, lca: number, res: FrameResult): number[] | null {
    const ns = this.space.world.nodes;
    if (ns[a.node].parent !== lca || ns[b.node].parent !== lca) return null;
    const routes = this.space.layout.routes.get(lca);
    if (!routes) return null;
    const r = routes.find((r) => r.from === a.node && r.to === b.node);
    if (!r) return null;
    const xf = res.byNode.get(lca)?.xf;
    if (!xf) return null;
    const P: number[] = [];
    for (let i = 0; i < r.pts.length; i += 2) P.push(xf.k * r.pts[i] + xf.tx, xf.k * r.pts[i + 1] + xf.ty);
    // determine flow axis from first segment
    const vertical = Math.abs(P[3] - P[1]) >= Math.abs(P[2] - P[0]);
    return smoothPolyline(P, vertical);
  }

  private dynamicCurve(a: Vis, b: Vis): number[] {
    const acx = a.x + a.w / 2;
    const acy = a.y + a.h / 2;
    const bcx = b.x + b.w / 2;
    const bcy = b.y + b.h / 2;
    const dx = bcx - acx;
    const dy = bcy - acy;
    const horiz = Math.abs(dx) / (a.w + b.w) > Math.abs(dy) / (a.h + b.h);
    let x0, y0, x1, y1;
    if (horiz) {
      x0 = dx > 0 ? a.x + a.w : a.x;
      x1 = dx > 0 ? b.x : b.x + b.w;
      y0 = clamp(bcy, a.y + a.h * 0.2, a.y + a.h * 0.8);
      y1 = clamp(acy, b.y + b.h * 0.2, b.y + b.h * 0.8);
      const c = Math.max(20, Math.abs(x1 - x0) * 0.5);
      const s = dx > 0 ? 1 : -1;
      return [x0, y0, x0 + s * c, y0, x1 - s * c, y1, x1, y1];
    }
    y0 = dy > 0 ? a.y + a.h : a.y;
    y1 = dy > 0 ? b.y : b.y + b.h;
    x0 = clamp(bcx, a.x + a.w * 0.2, a.x + a.w * 0.8);
    x1 = clamp(acx, b.x + b.w * 0.2, b.x + b.w * 0.8);
    const c = Math.max(20, Math.abs(y1 - y0) * 0.5);
    const s = dy > 0 ? 1 : -1;
    return [x0, y0, x0, y0 + s * c, x1, y1 - s * c, x1, y1];
  }

  private arrowHead(x: number, y: number, fx: number, fy: number, size: number) {
    const ctx = this.ctx;
    let dx = x - fx;
    let dy = y - fy;
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x - dx * size - dy * size * 0.45, y - dy * size + dx * size * 0.45);
    ctx.lineTo(x - dx * size * 0.72, y - dy * size * 0.72);
    ctx.lineTo(x - dx * size + dy * size * 0.45, y - dy * size - dx * size * 0.45);
    ctx.closePath();
    ctx.fill();
  }

  /** When zoomed in, show where edges leaving the view go. */
  private drawOffscreen(res: FrameResult) {
    const { ctx, space, theme } = this;
    const W = space.vw;
    const H = space.vh;
    const world = space.world;
    const seen = new Set<string>();
    const out: FrameResult['offscreenTargets'] = [];
    for (const e of world.edges) {
      for (const [src, dst] of [
        [e.from, e.to],
        [e.to, e.from],
      ]) {
        const a = this.visibleEndpoint(src, res);
        if (!a || a.off || a.alpha < 0.9) continue;
        const acx = a.x + a.w / 2;
        const acy = a.y + a.h / 2;
        if (acx < 0 || acx > W || acy < 0 || acy > H) continue;
        if (a.w > W * 0.8) continue;
        const b = this.visibleEndpoint(dst, res);
        // destination: deepest drawn ancestor or an ancestor beyond the view
        let target = b;
        if (!target) continue;
        if (space.isAncestor(a.node, target.node) || space.isAncestor(target.node, a.node)) continue;
        const bcx = target.x + target.w / 2;
        const bcy = target.y + target.h / 2;
        if (bcx > -40 && bcx < W + 40 && bcy > -40 && bcy < H + 40) continue;
        const key = `${target.node}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const ang = Math.atan2(bcy - acy, bcx - acx);
        const p = edgeOfView(W / 2, H / 2, ang, W, H, 26);
        out.push({ node: target.node, x: p[0], y: p[1], angle: ang, label: world.nodes[target.node].label });
      }
    }
    // draw as small pills on the viewport edge
    ctx.font = fontStr(11, true, false, theme);
    ctx.textBaseline = 'middle';
    for (const o of out.slice(0, 24)) {
      const tw = ctx.measureText(o.label).width;
      const bw = tw + 22;
      const bx = clamp(o.x - bw / 2, 6, W - bw - 6);
      const by = clamp(o.y - 10, 6, H - 26);
      ctx.globalAlpha = 0.92;
      ctx.fillStyle = theme.edgeLabelBg;
      ctx.strokeStyle = theme.edge;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, 20, 10);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = theme.muted;
      // small direction chevron
      const cx = bx + 9;
      const cy = by + 10;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(o.angle);
      ctx.beginPath();
      ctx.moveTo(3.5, 0);
      ctx.lineTo(-2.5, -3.5);
      ctx.lineTo(-2.5, 3.5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      ctx.fillStyle = theme.text;
      ctx.fillText(o.label, bx + 16, by + 10.5);
      o.x = bx;
      o.y = by;
      (o as { w?: number }).w = bw;
    }
    ctx.globalAlpha = 1;
    res.offscreenTargets = out.slice(0, 24);
  }
}

function clamp(v: number, a: number, b: number) {
  return v < a ? a : v > b ? b : v;
}

function edgeOfView(cx: number, cy: number, ang: number, W: number, H: number, inset: number): [number, number] {
  const dx = Math.cos(ang);
  const dy = Math.sin(ang);
  const tx = dx > 0 ? (W - inset - cx) / dx : dx < 0 ? (inset - cx) / dx : Infinity;
  const ty = dy > 0 ? (H - inset - cy) / dy : dy < 0 ? (inset - cy) / dy : Infinity;
  const t = Math.min(tx, ty);
  return [cx + dx * t, cy + dy * t];
}

/** Turn a polyline into smooth cubic segments with axis-aligned end tangents. */
function smoothPolyline(P: number[], vertical: boolean): number[] {
  const n = P.length / 2;
  if (n === 2) {
    const [x0, y0, x1, y1] = P;
    if (vertical) {
      const c = Math.max(12, Math.abs(y1 - y0) * 0.5) * Math.sign(y1 - y0 || 1);
      return [x0, y0, x0, y0 + c, x1, y1 - c, x1, y1];
    }
    const c = Math.max(12, Math.abs(x1 - x0) * 0.5) * Math.sign(x1 - x0 || 1);
    return [x0, y0, x0 + c, y0, x1 - c, y1, x1, y1];
  }
  // Catmull-Rom through points, converted to Bézier
  const out: number[] = [P[0], P[1]];
  for (let i = 0; i < n - 1; i++) {
    const p0 = i === 0 ? [P[0], P[1]] : [P[2 * i - 2], P[2 * i - 1]];
    const p1 = [P[2 * i], P[2 * i + 1]];
    const p2 = [P[2 * i + 2], P[2 * i + 3]];
    const p3 = i + 2 < n ? [P[2 * i + 4], P[2 * i + 5]] : p2;
    let c1x = p1[0] + (p2[0] - p0[0]) / 6;
    let c1y = p1[1] + (p2[1] - p0[1]) / 6;
    let c2x = p2[0] - (p3[0] - p1[0]) / 6;
    let c2y = p2[1] - (p3[1] - p1[1]) / 6;
    if (i === 0) {
      if (vertical) {
        c1x = p1[0];
        c1y = p1[1] + (p2[1] - p1[1]) * 0.5;
      } else {
        c1y = p1[1];
        c1x = p1[0] + (p2[0] - p1[0]) * 0.5;
      }
    }
    if (i === n - 2) {
      if (vertical) {
        c2x = p2[0];
        c2y = p2[1] - (p2[1] - p1[1]) * 0.5;
      } else {
        c2y = p2[1];
        c2x = p2[0] - (p2[0] - p1[0]) * 0.5;
      }
    }
    out.push(c1x, c1y, c2x, c2y, p2[0], p2[1]);
  }
  return out;
}

function bezierMid(pts: number[]): [number, number] {
  const segs = (pts.length - 2) / 6;
  const si = Math.floor(segs / 2);
  const t = segs % 2 === 1 ? 0.5 : 0;
  const o = si * 6;
  if (t === 0 && si > 0) return [pts[o], pts[o + 1]];
  const [x0, y0, x1, y1, x2, y2, x3, y3] = pts.slice(o, o + 8);
  const mt = 1 - t;
  return [
    mt * mt * mt * x0 + 3 * mt * mt * t * x1 + 3 * mt * t * t * x2 + t * t * t * x3,
    mt * mt * mt * y0 + 3 * mt * mt * t * y1 + 3 * mt * t * t * y2 + t * t * t * y3,
  ];
}
