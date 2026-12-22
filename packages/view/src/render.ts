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
  /** a tour step's edge: highlighted with an animated flow from → to */
  flow: { from: number; to: number } | null;
  /** ms clock that drives animations */
  time: number;
};

export type FrameResult = {
  vis: Vis[];
  byNode: Map<number, Vis>;
  drawn: number;
  edgesDrawn: number;
  focus: number;
  offscreenTargets: { node: number; x: number; y: number; angle: number; label: string }[];
  /** an edge is still fading toward its new emphasis: draw another frame */
  settling: boolean;
};

type Agg = { a: Vis; b: Vis; edges: Edge[]; folded: boolean; lca: number };

/** An edge ready to stroke, and its label waiting for a free spot. */
type EdgeDraw = {
  g: Agg;
  pts: number[];
  alpha: number;
  lw: number;
  color: string;
  /** hovered/selected context or a tour flow: drawn last, labelled first */
  hl: boolean;
  flow: boolean;
  text: string;
  count: number;
  fpx: number;
  /** preferred label spots: the stretch of the path that belongs to this edge alone */
  anchors: number[];
};

export const STATUS: Record<string, { hue: string; text: string }> = {
  planned: { hue: 'sky', text: 'PLANNED' },
  new: { hue: 'green', text: 'NEW' },
  changed: { hue: 'amber', text: 'CHANGED' },
  deprecated: { hue: 'red', text: 'DEPRECATED' },
};

const LEG0 = 4.5; // child label px where children start to read
const LEG1 = 9.5;
const MAX_DRAW = 9000;

/** Canvas text measurement, cached at 100px and scaled linearly. */
/** The sizes a string is measured at when its font has optical sizes, smallest first. */
const REF = [8, 20, 100];

/**
 * Text widths per unit of font size. Most fonts scale linearly, so one measurement does. Fonts with optical
 * sizes do not: Apple's system font is about 20% wider per unit at 8 px than at 100 px. For those a string is
 * measured at a few sizes, and widths in between are read off a line in log(size).
 */
export class TextCache {
  private ctx: CanvasRenderingContext2D;
  private cache = new Map<string, number[]>();
  private optical = new Map<string, boolean>();
  private theme: Theme;
  constructor(theme: Theme) {
    // a private context: measuring must never disturb the drawing context's font state
    const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1) : document.createElement('canvas');
    this.ctx = c.getContext('2d') as CanvasRenderingContext2D;
    this.theme = theme;
  }
  setTheme(t: Theme) {
    if (t.font !== this.theme.font || t.mono !== this.theme.mono) {
      this.cache.clear();
      this.optical.clear();
    }
    this.theme = t;
  }
  private at(px: number, text: string, bold: boolean, mono: boolean): number {
    this.ctx.font = fontStr(px, bold, mono, this.theme);
    return this.ctx.measureText(text).width / px;
  }
  /** Widths per unit of size at each REF size, or a single one for a font that scales linearly. */
  private units(text: string, bold: boolean, mono: boolean): number[] {
    const face = (bold ? 'b' : 'r') + (mono ? 'm' : 's');
    const key = face + text;
    let u = this.cache.get(key);
    if (u) return u;
    let optical = this.optical.get(face);
    if (optical === undefined) {
      const probe = 'Hamburgefonstiv 0123456789';
      const big = this.at(REF[2], probe, bold, mono);
      optical = Math.abs(this.at(REF[0], probe, bold, mono) - big) > big * 0.02;
      this.optical.set(face, optical);
    }
    u = optical ? REF.map((px) => this.at(px, text, bold, mono)) : [this.at(REF[2], text, bold, mono)];
    if (this.cache.size > 50000) this.cache.clear();
    this.cache.set(key, u);
    return u;
  }
  /** Width of `text` drawn at `size` pixels. */
  width(text: string, size: number, bold: boolean, mono: boolean): number {
    return size * unitAt(this.units(text, bold, mono), size);
  }
  /** Width to lay text out with: boxes scale with the zoom, so they must fit the text at its widest. */
  layoutWidth(text: string, size: number, bold: boolean, mono: boolean): number {
    return size * Math.max(...this.units(text, bold, mono));
  }
}

/** Width per unit at `size`, from widths per unit measured at the REF sizes. */
export function unitAt(units: number[], size: number): number {
  if (units.length === 1 || size <= REF[0]) return units[0];
  for (let i = 1; i < REF.length; i++) {
    if (size > REF[i]) continue;
    const t = Math.log(size / REF[i - 1]) / Math.log(REF[i] / REF[i - 1]);
    return units[i - 1] + (units[i] - units[i - 1]) * t;
  }
  return units[units.length - 1];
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
  /** per edge, the emphasis it is shown at now; eased toward its target so dimming never pops */
  private fade = new Map<string, number>();
  private fadeT = -1;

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
    const res: FrameResult = { vis: [], byNode: new Map(), drawn: 0, edgesDrawn: 0, focus: 0, offscreenTargets: [], settling: false };
    const rootXf = path.get(0)!;
    this.drawDots(rootXf);

    // pass 1: decide what is visible (and where everything nearby is)
    const rootVis: Vis = { node: 0, x: -1e9, y: -1e9, w: 2e9, h: 2e9, k: rootXf.k, xf: rootXf, alpha: 1, paint: 1, off: false };
    res.byNode.set(0, rootVis);
    this.collect(0, rootXf, 1, path, res);

    // focus: deepest container that covers the centre substantially
    let focus = 0;
    for (const v of res.vis) {
      if (v.off || v.alpha < 0.6) continue;
      const most = space.layout.nodes[v.node].container ? 0.6 : 0.3;
      if (v.x <= W / 2 && v.x + v.w >= W / 2 && v.y <= H / 2 && v.y + v.h >= H / 2 && (v.w > W * most || v.h > H * most)) focus = v.node;
    }
    // a box you picked is what the view is about while it is large and in view
    const pick = st.selected > 0 ? res.byNode.get(st.selected) : undefined;
    if (pick && !pick.off && pick.alpha >= 0.6 && (pick.w > W * 0.3 || pick.h > H * 0.3) && pick.x + pick.w > 0 && pick.x < W && pick.y + pick.h > 0 && pick.y < H) focus = st.selected;

    // pass 2: containers, back to front (pre-order keeps nesting right)
    const ns = space.world.nodes;
    const ls = space.layout.nodes;
    for (const v of res.vis) if (!v.off && ls[v.node].container) this.drawNode(ns[v.node], ls[v.node], v, st);

    // pass 3: edges above container fills, below leaf boxes; context first, highlights last
    const edges = this.prepareEdges(res, st, focus);
    const gaps = this.headerText(res, edges);
    if (gaps.length) {
      // an edge into a box from above passes its header: it breaks where the words are
      const { ctx } = this;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, W, H);
      for (const [x, y, w, h] of gaps) ctx.rect(x, y, w, h);
      ctx.clip('evenodd');
    }
    for (const d of edges) this.strokeEdge(d, st);
    if (gaps.length) this.ctx.restore();

    // pass 4: leaves
    for (const v of res.vis) if (!v.off && !ls[v.node].container) this.drawNode(ns[v.node], ls[v.node], v, st);

    // pass 5: labels where they fit, then pointers to what is off screen
    this.placeLabels(edges, res);
    this.drawOffscreen(res, st);

    res.focus = focus;
    return res;
  }

  /** Where the readable words of container headers are, for those an edge runs through. */
  private headerText(res: FrameResult, edges: EdgeDraw[]): number[][] {
    const ns = this.space.world.nodes;
    const ls = this.space.layout.nodes;
    const out: number[][] = [];
    for (const v of res.vis) {
      const L = ls[v.node];
      const { x, y, k } = v;
      if (v.off || !L.container || v.paint < 0.3 || M.label * k < 5.5) continue;
      const band = y + L.headerH * k;
      const lines: number[][] = [];
      const pad = Math.min(6, 3 * k);
      const add = (text: string, ty: number, px: number, lh: number, bold: boolean, mono: boolean) =>
        lines.push([x + M.pad * k - pad, ty, this.text.width(text, px, bold, mono) + 2 * pad, lh]);
      add(ns[v.node].label, y + M.pad * k, M.label * k, M.label * M.labelLH * k, true, ns[v.node].style.mono);
      if (M.note * k >= 4.6) L.noteLines.forEach((t, i) => add(t, y + (M.pad + M.label * M.labelLH + 4 + i * M.note * M.noteLH) * k, M.note * k, M.note * M.noteLH * k, false, false));
      const right = Math.max(...lines.map((l) => l[0] + l[2]));
      const crossed = edges.some(({ pts }) => {
        for (let i = 0; i + 7 < pts.length; i += 6) {
          const x0 = Math.min(pts[i], pts[i + 6]);
          const x1 = Math.max(pts[i], pts[i + 6]);
          if (x1 > x && x0 < right && Math.min(pts[i + 1], pts[i + 7]) < band && Math.max(pts[i + 1], pts[i + 7]) > y + M.pad * k) return true;
        }
        return false;
      });
      if (crossed) out.push(...lines);
    }
    return out;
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
    const status = STATUS[n.attrs.status ?? ''] ? n.attrs.status : null;
    ctx.globalAlpha = alpha * (dimmed ? 0.35 : 1) * (status === 'planned' ? 0.72 : 1);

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
      ctx.setLineDash(n.style.border === 'dashed' || status === 'planned' ? [5 * Math.min(k, 2), 4 * Math.min(k, 2)] : []);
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
    const textA = smoothstep(4.5, 7, lpx);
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
        const cap = Math.min(lpx, 46);
        ctx.globalAlpha = base * textA;
        ctx.fillStyle = theme.text;
        ctx.textBaseline = 'top';
        ctx.font = fontStr(cap, true, mono, theme);
        ctx.fillText(n.label, lx, ly + (lpx - cap) * 0.2);
        if (kindLabel && lpx > 9) {
          const kpx = Math.min(8.5 * k, 15);
          ctx.font = fontStr(kpx, true, false, theme);
          ctx.fillStyle = paint.accent;
          ctx.globalAlpha = base * textA * 0.75;
          const kw = ctx.measureText(kindLabel).width;
          const kx = Math.min(x + w - pad - kw, W - 12 - kw);
          // leave room for the status badge that follows the label
          const bpx = Math.min(8 * k, 13);
          const badgeW = status ? this.text.width(STATUS[status].text, bpx, true, false) + bpx * 1.2 + 10 : 0;
          if (kx > lx + Math.min(lw, this.text.width(n.label, cap, true, mono)) + 8 + badgeW) ctx.fillText(kindLabel, kx, ly + 2 * Math.min(k, 2.5));
        }
        if (status && lpx > 9) {
          ctx.globalAlpha = base * textA;
          this.badge(status, lx + Math.min(lw, this.text.width(n.label, cap, true, mono)) + 10, ly + (lpx - cap) * 0.2 + cap * 0.12, Math.min(8 * k, 13));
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
          if (status === 'deprecated') ctx.fillRect(tx, ty + lpx * 0.55, lw, Math.max(1, lpx * 0.08));
          ty += lh;
        }
        if (status && lpx > 9) {
          ctx.globalAlpha = base * textA;
          const bpx = Math.min(6.5 * k, 12);
          const bw = this.text.width(STATUS[status].text, bpx, true, false) + bpx * 1.2;
          this.badge(status, x + w - bw - 4 * k, y + 4 * k, bpx);
          ctx.globalAlpha = base * textA;
          ctx.fillStyle = theme.text;
        }
        if (n.style.shape === 'person') this.personGlyph(x + pad, hasDetail ? y + pad + lpx * 0.15 : y + h / 2 - lpx * 0.42, lpx * 0.7, paint.accent);
        if (L.sig) {
          const spx = M.sig * k;
          if (spx > 4.5) {
            ctx.globalAlpha = base * smoothstep(4.5, 6.5, spx);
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

  /** Notes are drawn small and fade in as they become readable. */
  private drawNote(lines: string[], x: number, y: number, k: number, base: number) {
    const { ctx, theme } = this;
    const px = M.note * k;
    const lh = M.note * M.noteLH * k;
    if (px < 4.6) return; // unreadable detail is noise: it appears when it can be read
    const H = this.space.vh;
    ctx.globalAlpha = base * smoothstep(4.6, 6.8, px);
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

  /** A small status pill, e.g. PLANNED, with its top-left at (x, y). */
  private badge(status: string, x: number, y: number, px: number) {
    const { ctx, theme } = this;
    const s = STATUS[status];
    const p = paintFor(s.hue, theme);
    ctx.font = fontStr(px, true, false, theme);
    const tw = ctx.measureText(s.text).width;
    const w = tw + px * 1.2;
    const h = px * 1.6;
    ctx.fillStyle = p.inner;
    ctx.strokeStyle = p.accent;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, h / 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = p.accent;
    ctx.textBaseline = 'middle';
    ctx.fillText(s.text, x + px * 0.6, y + h / 2 + px * 0.05);
    ctx.textBaseline = 'top';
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

  /** Fold every edge onto its visible endpoints, merge parallels, and work out how each is shown. */
  private prepareEdges(res: FrameResult, st: FrameState, focus: number): EdgeDraw[] {
    const { space, theme } = this;
    const ns = space.world.nodes;
    const W = space.vw;
    const H = space.vh;
    const agg = new Map<string, Agg>();
    const add = (e: Edge, a: Vis | null, b: Vis | null) => {
      if (!a || !b || a === b) return;
      if (space.isAncestor(a.node, b.node) || space.isAncestor(b.node, a.node)) return;
      const key = `${a.node}>${b.node}`;
      const folded = a.node !== e.from || b.node !== e.to;
      const g = agg.get(key);
      if (g) {
        g.edges.push(e);
        g.folded ||= folded;
      } else agg.set(key, { a, b, edges: [e], folded, lca: -1 });
    };
    for (const e of space.world.edges) add(e, this.visibleEndpoint(e.from, res), this.visibleEndpoint(e.to, res));

    // a tour step may name an edge that is not written in the world: show it anyway
    let fa: Vis | null = null;
    let fb: Vis | null = null;
    if (st.flow) {
      fa = this.visibleEndpoint(st.flow.from, res);
      fb = this.visibleEndpoint(st.flow.to, res);
      if (fa && fb && !agg.has(`${fa.node}>${fb.node}`) && !agg.has(`${fb.node}>${fa.node}`))
        add({ idx: -1, from: st.flow.from, to: st.flow.to, arrow: '->', label: null, attrs: {}, line: 0 }, fa, fb);
    }

    // emphasis changes (focus moving under a pan, hover, tours) fade over ~150 ms instead of popping
    const dt = this.fadeT < 0 || !st.time ? Infinity : Math.max(0, st.time - this.fadeT);
    this.fadeT = st.time || -1;
    const seen = new Set<string>();
    this.fadeSeen = seen;
    const hl = st.hover >= 0 ? st.hover : st.selected;
    const inside = (n: number, top: number) => top >= 0 && space.isAncestor(top, n);
    const out: EdgeDraw[] = [];
    for (const g of agg.values()) {
      const { a, b } = g;
      if ((a.x + a.w < 0 && b.x + b.w < 0) || (a.x > W && b.x > W) || (a.y + a.h < 0 && b.y + b.h < 0) || (a.y > H && b.y > H)) continue;
      if (Math.abs(a.x) > 4e5 || Math.abs(b.x) > 4e5 || Math.abs(a.y) > 4e5 || Math.abs(b.y) > 4e5) continue;
      g.lca = space.lca(a.node, b.node);
      const lv = res.byNode.get(g.lca);
      const kL = lv ? lv.xf.k : a.k;
      const e0 = g.edges[0];

      const flow = !!fa && !!fb && ((a === fa && b === fb) || (a === fb && b === fa && e0.arrow === '<->'));
      const touches =
        hl >= 0 && g.edges.some((e) => inside(e.from, hl) || inside(e.to, hl) || (e.idx >= 0 && (space.isAncestor(a.node, hl) || space.isAncestor(b.node, hl))));
      // context: when you have zoomed into something, edges that do not touch it recede
      const relevant = focus <= 0 || g.edges.some((e) => inside(e.from, focus) || inside(e.to, focus));
      let k = 1;
      if (st.flow && !flow) k = 0.22;
      else if (hl >= 0 && !touches) k = 0.14;
      else if (!relevant && !flow && !touches) k = 0.3;
      if (st.marks !== null && !st.marks.has(a.node) && !st.marks.has(b.node)) k = Math.min(k, 0.16);
      k = this.ease(`${a.node}>${b.node}`, k, dt, res);
      const alpha = Math.min(a.alpha, b.alpha) * k * smoothstep(0.08, 0.35, kL);
      if (alpha < 0.02) continue;

      const heavy = e0.arrow === '=>';
      let lw = Math.max(0.8, Math.min(2.6, 1.3 * Math.sqrt(kL))) * (heavy ? 1.8 : 1);
      if (g.edges.length > 1) lw = Math.min(3.4, lw * Math.min(2.2, 1 + Math.log2(g.edges.length) * 0.35));
      const custom = e0.attrs.color ? (e0.attrs.color.startsWith('#') ? e0.attrs.color : paintFor(e0.attrs.color, theme).stroke) : null;
      const color = flow || (touches && !custom) ? theme.focus : custom ?? theme.edge;

      const labels = [...new Set(g.edges.map((e) => e.label).filter(Boolean))] as string[];
      const text = labels.length === 1 ? labels[0] : labels.length > 1 ? `${labels[0]} +${labels.length - 1}` : '';
      const path = this.pathFor(g, res);
      out.push({
        g,
        pts: path.pts,
        anchors: path.anchors,
        alpha,
        lw,
        color,
        hl: touches || flow,
        flow,
        text,
        count: g.folded ? g.edges.length : 1,
        // collision-managed, so labels can stay at a readable size instead of shrinking into noise
        // a step below the box labels at the same level; collision-managed, so never shrunk into noise
        fpx: Math.min(12.5, kL > 0.45 ? Math.max(8.5, 11 * kL) : 11 * kL),
      });
    }
    this.spreadLines(out, res);
    for (const d of out) d.pts = roundedPolyline(d.pts);
    for (const key of this.fade.keys()) if (!seen.has(key)) this.fade.delete(key);
    // receding edges first, highlights on top
    out.sort((x, y) => Number(x.hl) - Number(y.hl) || x.alpha - y.alpha);
    res.edgesDrawn = out.length;
    return out;
  }

  private fadeSeen: Set<string> = new Set();

  private ease(key: string, target: number, dt: number, res: FrameResult): number {
    this.fadeSeen.add(key);
    const cur = this.fade.get(key);
    let k = target;
    if (cur !== undefined && dt !== Infinity) {
      k = target + (cur - target) * Math.exp(-dt / 50);
      if (Math.abs(k - target) < 0.01) k = target;
      else res.settling = true;
    }
    this.fade.set(key, k);
    return k;
  }

  private strokeEdge(d: EdgeDraw, st: FrameState) {
    const { ctx } = this;
    const { pts, lw } = d;
    const e0 = d.g.edges[0];
    ctx.globalAlpha = d.alpha;
    ctx.strokeStyle = d.color;
    ctx.fillStyle = d.color;
    ctx.lineWidth = d.flow ? lw + 0.8 : lw;
    const dashed = e0.arrow === '~>' || e0.attrs.style === 'dashed';
    ctx.setLineDash(dashed ? [6 * Math.min(1.5, lw), 5 * Math.min(1.5, lw)] : e0.attrs.style === 'dotted' ? [1.5, 4] : []);
    this.tracePath(pts);
    ctx.stroke();
    ctx.setLineDash([]);
    const n = pts.length;
    const head = Math.max(5, Math.min(14, lw * 4.2));
    if (e0.arrow !== '--') this.arrowHead(pts[n - 2], pts[n - 1], pts[n - 4], pts[n - 3], head);
    if (e0.arrow === '<->') this.arrowHead(pts[0], pts[1], pts[2], pts[3], head);
    if (d.flow) {
      // particles travelling along the edge
      ctx.lineCap = 'round';
      ctx.lineWidth = Math.max(3.5, lw * 2.4);
      ctx.setLineDash([0.1, 18]);
      ctx.lineDashOffset = -((st.time * 0.045) % 18.1);
      ctx.globalAlpha = Math.min(1, d.alpha * 1.1);
      this.tracePath(pts);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.lineDashOffset = 0;
      ctx.lineCap = 'butt';
    }
    ctx.globalAlpha = 1;
  }

  private tracePath(pts: number[]) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 6) ctx.bezierCurveTo(pts[i], pts[i + 1], pts[i + 2], pts[i + 3], pts[i + 4], pts[i + 5]);
  }

  /**
   * Labels go where they fit: slid along their edge until they clear every box and every label
   * already placed. A label that fits nowhere is dropped (hover the edge's node to see it).
   */
  private placeLabels(items: EdgeDraw[], res: FrameResult) {
    const { ctx, space, theme } = this;
    const W = space.vw;
    const H = space.vh;
    const ls = space.layout.nodes;
    const busy = new RectIndex(96, W, H);
    for (const v of res.vis) {
      if (v.off || v.paint < 0.35 || v.w < 4) continue;
      const L = ls[v.node];
      if (!L.container) busy.add(v.x, v.y, v.w, v.h);
      else if (v.w > 30) {
        busy.add(v.x, v.y, v.w, Math.min(v.h, L.headerH * v.k)); // the header text
        // and the border: a label across it reads as part of the box
        busy.add(v.x - 1, v.y, 2, v.h);
        busy.add(v.x + v.w - 1, v.y, 2, v.h);
        busy.add(v.x, v.y + v.h - 1, v.w, 2);
      }
    }
    const order = items
      .filter((d) => (d.text || d.count > 1) && d.fpx >= 7.5 && d.alpha > 0.12)
      .sort((x, y) => Number(y.hl) - Number(x.hl) || y.fpx - x.fpx || y.count - x.count);
    const T = [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74, 0.18, 0.82];
    for (const d of order) {
      const fpx = d.fpx;
      ctx.font = fontStr(fpx, d.hl, false, theme);
      const tw = d.text ? ctx.measureText(d.text).width : 0;
      const badge = d.count > 1 ? String(d.count) : '';
      const bwid = badge ? Math.max(fpx * 1.45, ctx.measureText(badge).width + fpx * 0.8) : 0;
      const w = (d.text ? tw + 10 : 0) + (badge ? bwid + (d.text ? 2 : 0) : 0);
      const h = fpx * 1.5;
      let at: [number, number] | null = null;
      const spots: [number, number][] = [];
      for (let i = 0; i < d.anchors.length; i += 2) spots.push([d.anchors[i], d.anchors[i + 1]]);
      for (const t of T) spots.push(pointAt(d.pts, t));
      for (const [mx, my] of spots) {
        const x = mx - w / 2;
        const y = my - h / 2;
        if (x < 4 || y < 4 || x + w > W - 4 || y + h > H - 4) continue;
        if (!busy.hits(x - 2, y - 2, w + 4, h + 4)) {
          at = [x, y];
          break;
        }
      }
      if (!at) continue;
      const [x, y] = at;
      busy.add(x, y, w, h);
      ctx.globalAlpha = Math.min(1, d.alpha * 1.15);
      ctx.textBaseline = 'middle';
      if (d.text) {
        ctx.fillStyle = theme.edgeLabelBg;
        ctx.beginPath();
        ctx.roundRect(x, y, tw + 10, h, h / 2);
        ctx.fill();
        ctx.fillStyle = d.hl ? theme.focus : theme.muted;
        ctx.fillText(d.text, x + 5, y + h / 2 + fpx * 0.04);
      }
      if (badge) {
        const bx = x + (d.text ? tw + 12 : 0);
        ctx.fillStyle = d.hl ? theme.focus : theme.edge;
        ctx.beginPath();
        ctx.roundRect(bx, y + h * 0.1, bwid, h * 0.8, h * 0.4);
        ctx.fill();
        ctx.fillStyle = theme.bg;
        ctx.font = fontStr(fpx * 0.82, true, false, theme);
        const bw = ctx.measureText(badge).width;
        ctx.fillText(badge, bx + (bwid - bw) / 2, y + h / 2 + fpx * 0.04);
      }
    }
    ctx.globalAlpha = 1;
  }

  /**
   * Edges that enter a container share its margins and the lanes between its children. Where
   * edges to different places would lie on one another, set them side by side in the room there is.
   */
  private spreadLines(items: EdgeDraw[], res: FrameResult) {
    type Run = { d: EdgeDraw; i: number; at: number; s: number; e: number; side: number };
    const moves: [number[], number, number][] = [];
    const boxes = res.vis.filter((v) => !v.off && v.paint > 0.05 && v.w > 6);
    const ls = this.space.layout.nodes;
    for (const d of items) d.pts = straighten(d.pts);
    for (const axis of [0, 1]) {
      // axis 1: horizontal runs, which share a y; axis 0: vertical runs, which share an x
      const o = 1 - axis;
      const runs: Run[] = [];
      for (const d of items) {
        const P = d.pts;
        for (let i = 0; i + 3 < P.length; i += 2) {
          const at = P[i + axis];
          if (Math.abs(P[i + 2 + axis] - at) > 0.5 || Math.abs(P[i + 2 + o] - P[i + o]) < 8) continue;
          const before = i ? P[i - 2 + axis] - at : 0;
          const after = i + 5 < P.length ? P[i + 4 + axis] - at : 0;
          runs.push({ d, i, at, s: Math.min(P[i + o], P[i + 2 + o]), e: Math.max(P[i + o], P[i + 2 + o]), side: Math.sign(before) + Math.sign(after) });
        }
      }
      runs.sort((x, y) => x.at - y.at || x.s - y.s);
      for (let i = 0; i < runs.length; ) {
        let j = i + 1;
        while (j < runs.length && runs[j].at - runs[j - 1].at < 1.5) j++;
        const row = runs.slice(i, j).sort((x, y) => x.s - y.s);
        i = j;
        // split the row into stretches that really overlap
        for (let p = 0; p < row.length; ) {
          let q = p + 1;
          let end = row[p].e;
          while (q < row.length && row[q].s < end - 4) end = Math.max(end, row[q++].e);
          const group = row.slice(p, q);
          const from = row[p].s;
          p = q;
          // edges to one and the same place may stay together
          const keys = [...new Set(group.map((r) => r.d.g.b.node))];
          if (keys.length < 2 || group.every((r) => r.d.g.a === group[0].d.g.a)) continue;
          const at = group[0].at;
          let before = 40;
          let after = 40;
          const wall = (w: number) => {
            if (w <= at) before = Math.min(before, at - w);
            else after = Math.min(after, w - at);
          };
          for (const v of boxes) {
            const lo = axis ? v.y : v.x;
            const size = axis ? v.h : v.w;
            const os = axis ? v.x : v.y;
            if (os > end + 12 || os + (axis ? v.w : v.h) < from - 12 || lo > at + 40 || lo + size < at - 40) continue;
            const ends = group.some((r) => r.d.g.a === v || r.d.g.b === v);
            // an edge may slide along the side it is attached to, but not onto the corner
            const inset = ends && at > lo && at < lo + size ? size * 0.2 : 0;
            wall(lo + inset);
            wall(lo + size - inset);
            if (axis && ls[v.node].container) wall(lo + ls[v.node].headerH * v.k);
          }
          // the room is shared evenly on both sides, so the group stays centred on its lane
          const room = Math.min(before, after) * 0.5;
          const order = keys
            .map((k) => {
              const rs = group.filter((r) => r.d.g.b.node === k);
              return { k, side: rs.reduce((t, r) => t + r.side, 0) / rs.length, len: Math.max(...rs.map((r) => r.e - r.s)) };
            })
            // lanes that lead up go above those that lead down; the shorter of two nested ones stays inside
            .sort((x, y) => x.side - y.side || (x.side < 0 ? x.len - y.len : y.len - x.len) || x.k - y.k);
          const step = Math.min(5, (2 * room) / (order.length - 1));
          order.forEach(({ k }, n) => {
            const shift = (n - (order.length - 1) / 2) * step;
            for (const r of group) if (r.d.g.b.node === k) moves.push([r.d.pts, r.i + axis, r.at + shift]);
          });
        }
      }
    }
    for (const [pts, i, to] of moves) pts[i] = pts[i + 2] = to;
  }

  /**
   * Edge geometry in screen space. Between containers, an edge follows the corridor the layout
   * reserved for that pair of containers (so related edges bundle and unrelated boxes are not
   * crossed), then drops to its endpoint inside each container.
   */
  private pathFor(g: Agg, res: FrameResult): { pts: number[]; anchors: number[] } {
    const { a, b, lca } = g;
    const ca = this.childToward(lca, a.node);
    const cb = this.childToward(lca, b.node);
    const routes = this.space.layout.routes.get(lca);
    const xf = res.byNode.get(lca)?.xf;
    let r = routes?.find((r) => r.from === ca && r.to === cb);
    let rev = false;
    if (!r && routes) {
      r = routes.find((r) => r.from === cb && r.to === ca);
      rev = !!r;
    }
    if (!r || !xf) return { pts: this.elbow(a, b), anchors: [] };
    let P: number[] = [];
    for (let i = 0; i < r.pts.length; i += 2) P.push(xf.k * r.pts[i] + xf.tx, xf.k * r.pts[i + 1] + xf.ty);
    if (rev) {
      const Q: number[] = [];
      for (let i = P.length - 2; i >= 0; i -= 2) Q.push(P[i], P[i + 1]);
      P = Q;
    }
    const n = P.length;
    if (a.node === ca && b.node === cb) return { pts: P, anchors: [] };
    const anchors: number[] = [];
    // the label belongs on the lane that leads to the endpoint: shared corridors carry many edges
    const laneMid = (d: number[], from: [number, number]) => {
      const m = d.length;
      if (m < 4) return;
      const ax = m >= 6 ? d[m - 6] : from[0];
      const ay = m >= 6 ? d[m - 5] : from[1];
      anchors.push((ax + d[m - 4]) / 2, (ay + d[m - 3]) / 2);
    };
    if (b.node !== cb) {
      const d = this.dropInto(cb, b, P[n - 2], P[n - 1], res);
      laneMid(d.pts, [P[n - 2], P[n - 1]]);
      P.push(...d.pts);
    }
    if (a.node !== ca) {
      const d = this.dropInto(ca, a, P[0], P[1], res);
      laneMid(d.pts, [P[0], P[1]]);
      const Q: number[] = [];
      for (let i = d.pts.length - 2; i >= 0; i -= 2) Q.push(d.pts[i], d.pts[i + 1]);
      P = [...Q, ...P];
    }
    return { pts: dedupe(P), anchors };
  }

  /**
   * From point (ex, ey) on container `c`'s border to its descendant `t`, avoiding the boxes inside `c`:
   * step into the margin, run along it to a free lane between rows or columns, follow the lane to the
   * child that holds `t`, then drop straight onto `t`. Returns points after (ex, ey), ending on `t`.
   */
  private dropInto(c: number, t: Vis, ex: number, ey: number, res: FrameResult, depth = 0): { pts: number[]; vertical: boolean } {
    const C = res.byNode.get(c);
    const U = res.byNode.get(this.childToward(c, t.node));
    const direct = () => {
      // no free lane: still square, entering t from the side that faces us
      const p = portToward(t, ex, ey);
      return { pts: p[2] ? [ex, (ey + p[1]) / 2, p[0], (ey + p[1]) / 2, p[0], p[1]] : [(ex + p[0]) / 2, ey, (ex + p[0]) / 2, p[1], p[0], p[1]], vertical: p[2] };
    };
    if (!C || !U) return direct();
    const sibs: Vis[] = [];
    for (const k of this.space.world.nodes[c].children) {
      const v = res.byNode.get(k);
      if (v) sibs.push(v);
    }
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const v of sibs) {
      x0 = Math.min(x0, v.x);
      y0 = Math.min(y0, v.y);
      x1 = Math.max(x1, v.x + v.w);
      y1 = Math.max(y1, v.y + v.h);
    }
    const top = C.y + this.space.layout.nodes[c].headerH * C.k;
    const mL = (C.x + x0) / 2;
    const mR = (x1 + C.x + C.w) / 2;
    const mT = (Math.min(top, y0) + y0) / 2;
    const mB = (y1 + C.y + C.h) / 2;
    const side = Math.abs(ex - C.x) < 2 ? 'L' : Math.abs(ex - C.x - C.w) < 2 ? 'R' : Math.abs(ey - C.y) < 2 ? 'T' : Math.abs(ey - C.y - C.h) < 2 ? 'B' : null;
    if (!side) return direct();
    const others = sibs.filter((v) => v !== U);
    const blocked = (x: number, y: number, w: number, h: number) => others.some((v) => x < v.x + v.w && x + w > v.x && y < v.y + v.h && y + h > v.y);

    type Cand = { pts: number[]; vertical: boolean; len: number };
    const cands: Cand[] = [];
    const len = (pts: number[]) => {
      let l = 0;
      let px = ex;
      let py = ey;
      for (let i = 0; i < pts.length; i += 2) {
        l += Math.abs(pts[i] - px) + Math.abs(pts[i + 1] - py);
        px = pts[i];
        py = pts[i + 1];
      }
      return l;
    };
    const push = (pts: number[], vertical: boolean) => cands.push({ pts, vertical, len: len(pts) });
    const ucx = U.x + U.w / 2;
    const ucy = U.y + U.h / 2;
    if (side === 'L' || side === 'R') {
      const mx = side === 'L' ? mL : mR;
      // straight in from the side when nothing stands between the margin and U
      const gx0 = side === 'L' ? mx : U.x + U.w;
      const gx1 = side === 'L' ? U.x : mx;
      // (a zero-width margin counts: U then sits flush against the side, which is as straight as it gets)
      if (gx1 > gx0 - 1 && !blocked(gx0, U.y + U.h * 0.3, Math.max(0, gx1 - gx0), U.h * 0.4))
        push([mx, ey, mx, ucy, side === 'L' ? U.x : U.x + U.w, ucy], false);
      // or along the first free lane above / below U, past every box the lane would cross
      const xa = Math.min(mx, ucx);
      const xb = Math.max(mx, ucx);
      for (const dir of [-1, 1]) {
        const ly = freeLane(others, dir, dir < 0 ? U.y : U.y + U.h, xa, xb, dir < 0 ? mT : mB, true);
        if (ly === null) continue;
        const edgeY = dir < 0 ? U.y : U.y + U.h;
        if (blocked(ucx - 0.5, Math.min(ly, edgeY), 1, Math.abs(edgeY - ly))) continue;
        push([mx, ey, mx, ly, ucx, ly, ucx, edgeY], true);
      }
    } else {
      const my = side === 'T' ? mT : mB;
      const gy0 = side === 'T' ? my : U.y + U.h;
      const gy1 = side === 'T' ? U.y : my;
      if (gy1 > gy0 - 1 && !blocked(U.x + U.w * 0.3, gy0, U.w * 0.4, Math.max(0, gy1 - gy0)))
        push([ex, my, ucx, my, ucx, side === 'T' ? U.y : U.y + U.h], true);
      const ya = Math.min(my, ucy);
      const yb = Math.max(my, ucy);
      for (const dir of [-1, 1]) {
        const lx = freeLane(others, dir, dir < 0 ? U.x : U.x + U.w, ya, yb, dir < 0 ? mL : mR, false);
        if (lx === null) continue;
        const edgeX = dir < 0 ? U.x : U.x + U.w;
        if (blocked(Math.min(lx, edgeX), ucy - 0.5, Math.abs(edgeX - lx), 1)) continue;
        push([ex, my, lx, my, lx, ucy, edgeX, ucy], false);
      }
    }
    if (!cands.length) return direct();
    // equal-length lanes (a box with free lanes on both sides) must not trade places as the
    // camera moves: only a clearly shorter route beats one found earlier
    const eps = 0.5 + 1e-3 * (C.w + C.h);
    let best = cands[0];
    for (const c of cands) if (c.len < best.len - eps) best = c;
    if (U !== t && depth < 48) {
      // deeper endpoint: the same again, one container down, until we reach it
      const n = best.pts.length;
      const inner = this.dropInto(U.node, t, best.pts[n - 2], best.pts[n - 1], res, depth + 1);
      best.pts.push(...inner.pts);
      best.vertical = inner.vertical;
    }
    return best;
  }

  private childToward(top: number, n: number): number {
    const ns = this.space.world.nodes;
    while (n > 0 && ns[n].parent !== top) n = ns[n].parent;
    return n;
  }

  /** Square route between two boxes with no reserved corridor: out of one side, one turn in the gap, into the other. */
  private elbow(a: Vis, b: Vis): number[] {
    const dx = b.x + b.w / 2 - (a.x + a.w / 2);
    const dy = b.y + b.h / 2 - (a.y + a.h / 2);
    if (Math.abs(dx) / (a.w + b.w) > Math.abs(dy) / (a.h + b.h)) {
      const x0 = dx > 0 ? a.x + a.w : a.x;
      const x1 = dx > 0 ? b.x : b.x + b.w;
      const y0 = clamp(b.y + b.h / 2, a.y + a.h * 0.25, a.y + a.h * 0.75);
      const y1 = clamp(y0, b.y + b.h * 0.25, b.y + b.h * 0.75);
      const mx = (x0 + x1) / 2;
      return dedupe([x0, y0, mx, y0, mx, y1, x1, y1]);
    }
    const y0 = dy > 0 ? a.y + a.h : a.y;
    const y1 = dy > 0 ? b.y : b.y + b.h;
    const x0 = clamp(b.x + b.w / 2, a.x + a.w * 0.25, a.x + a.w * 0.75);
    const x1 = clamp(x0, b.x + b.w * 0.25, b.x + b.w * 0.75);
    const my = (y0 + y1) / 2;
    return dedupe([x0, y0, x0, my, x1, my, x1, y1]);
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

  /** For the hovered or selected node only: where its connections that leave the view go. */
  private drawOffscreen(res: FrameResult, st: FrameState) {
    res.offscreenTargets = [];
    const hl = st.hover >= 0 ? st.hover : st.selected;
    if (hl <= 0) return;
    const { ctx, space, theme } = this;
    const W = space.vw;
    const H = space.vh;
    const world = space.world;
    const src = this.visibleEndpoint(hl, res);
    if (!src || src.off) return;
    const acx = clamp(src.x + src.w / 2, 0, W);
    const acy = clamp(src.y + src.h / 2, 0, H);
    const seen = new Set<number>();
    const out: FrameResult['offscreenTargets'] = [];
    for (const e of world.edges) {
      const fromIn = space.isAncestor(hl, e.from);
      const toIn = space.isAncestor(hl, e.to);
      if (fromIn === toIn) continue;
      const target = this.visibleEndpoint(fromIn ? e.to : e.from, res);
      if (!target || seen.has(target.node)) continue;
      if (space.isAncestor(target.node, hl)) continue;
      const bcx = target.x + target.w / 2;
      const bcy = target.y + target.h / 2;
      if (bcx > -40 && bcx < W + 40 && bcy > -40 && bcy < H + 40) continue;
      seen.add(target.node);
      const ang = Math.atan2(bcy - acy, bcx - acx);
      const p = edgeOfView(W / 2, H / 2, ang, W, H, 26);
      out.push({ node: target.node, x: p[0], y: p[1], angle: ang, label: world.nodes[target.node].label });
    }
    ctx.font = fontStr(11, true, false, theme);
    ctx.textBaseline = 'middle';
    for (const o of out.slice(0, 10)) {
      const tw = ctx.measureText(o.label).width;
      const bw = tw + 22;
      const bx = clamp(o.x - bw / 2, 6, W - bw - 6);
      const by = clamp(o.y - 10, 6, H - 26);
      ctx.globalAlpha = 0.95;
      ctx.fillStyle = theme.edgeLabelBg;
      ctx.strokeStyle = theme.focus;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, 20, 10);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = theme.focus;
      ctx.save();
      ctx.translate(bx + 9, by + 10);
      ctx.rotate(o.angle);
      ctx.beginPath();
      ctx.moveTo(5, 0);
      ctx.lineTo(-4, -3.6);
      ctx.lineTo(-1.8, 0);
      ctx.lineTo(-4, 3.6);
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
    res.offscreenTargets = out.slice(0, 10);
  }
}

/**
 * A polyline with its corners rounded off, as cubic segments: the path never loops back on itself,
 * however close its points are (unlike a spline through them).
 */
function roundedPolyline(P: number[]): number[] {
  const n = P.length / 2;
  if (n === 2) return [P[0], P[1], P[0] + (P[2] - P[0]) / 3, P[1] + (P[3] - P[1]) / 3, P[0] + ((P[2] - P[0]) * 2) / 3, P[1] + ((P[3] - P[1]) * 2) / 3, P[2], P[3]];
  const out: number[] = [P[0], P[1]];
  let cx = P[0];
  let cy = P[1];
  const line = (x: number, y: number) => {
    out.push(cx + (x - cx) / 3, cy + (y - cy) / 3, cx + ((x - cx) * 2) / 3, cy + ((y - cy) * 2) / 3, x, y);
    cx = x;
    cy = y;
  };
  for (let i = 1; i < n - 1; i++) {
    const px = P[2 * i - 2];
    const py = P[2 * i - 1];
    const x = P[2 * i];
    const y = P[2 * i + 1];
    const nx = P[2 * i + 2];
    const ny = P[2 * i + 3];
    const l1 = Math.hypot(x - px, y - py) || 1;
    const l2 = Math.hypot(nx - x, ny - y) || 1;
    const r = Math.min(l1 / 2, l2 / 2, 16);
    const ax = x - ((x - px) / l1) * r;
    const ay = y - ((y - py) / l1) * r;
    const bx = x + ((nx - x) / l2) * r;
    const by = y + ((ny - y) / l2) * r;
    line(ax, ay);
    // quadratic corner through (x, y), written as a cubic
    out.push(ax + ((x - ax) * 2) / 3, ay + ((y - ay) * 2) / 3, bx + ((x - bx) * 2) / 3, by + ((y - by) * 2) / 3, bx, by);
    cx = bx;
    cy = by;
  }
  line(P[2 * n - 2], P[2 * n - 1]);
  return out;
}

/**
 * A free lane next to a box: starting at `from` and moving in `dir` (−1 up/left, +1 down/right),
 * skip past every box that overlaps the lane's span [a, b], and return the middle of the first gap
 * (bounded by `limit`, the container margin). `horizontal` lanes run along x; otherwise along y.
 */
function freeLane(boxes: Vis[], dir: number, from: number, a: number, b: number, limit: number, horizontal: boolean): number | null {
  const lo = (v: Vis) => (horizontal ? v.y : v.x);
  const hi = (v: Vis) => (horizontal ? v.y + v.h : v.x + v.w);
  const inSpan = boxes.filter((v) => (horizontal ? v.x < b && v.x + v.w > a : v.y < b && v.y + v.h > a));
  let edge = from;
  for (let guard = 0; guard < 64; guard++) {
    // boxes the lane would currently cut through
    const cut = inSpan.filter((v) => (dir > 0 ? lo(v) < edge + 4 && hi(v) > edge : hi(v) > edge - 4 && lo(v) < edge));
    if (!cut.length) break;
    edge = dir > 0 ? Math.max(...cut.map(hi)) : Math.min(...cut.map(lo));
  }
  let next = limit;
  for (const v of inSpan) {
    if (dir > 0 && lo(v) >= edge) next = Math.min(next, lo(v));
    if (dir < 0 && hi(v) <= edge) next = Math.max(next, hi(v));
  }
  // a gap only a hair wide is not a lane: whether rounding opens it would change with every pan
  if (dir > 0 ? next - edge < 6 : edge - next < 6) return null;
  return (edge + next) / 2;
}

/** Join runs that continue in the same direction, so that each straight stretch is one segment. */
function straighten(P: number[]): number[] {
  const out = [P[0], P[1]];
  for (let i = 2; i < P.length; i += 2) {
    const n = out.length;
    const along = (o: number) => i + 3 <= P.length && Math.abs(out[n - 2 + o] - P[i + o]) < 0.5 && Math.abs(P[i + 2 + o] - P[i + o]) < 0.5;
    if (!along(0) && !along(1)) out.push(P[i], P[i + 1]);
  }
  return out;
}

/** Drop consecutive points that (nearly) coincide: they make kinks in the smoothed curve. */
function dedupe(P: number[]): number[] {
  const out = [P[0], P[1]];
  for (let i = 2; i < P.length; i += 2) {
    const n = out.length;
    if (Math.abs(P[i] - out[n - 2]) + Math.abs(P[i + 1] - out[n - 1]) > 1.5) out.push(P[i], P[i + 1]);
  }
  if (out.length < 4) out.push(P[P.length - 2] + 0.01, P[P.length - 1] + 0.01);
  return out;
}

/** Uniform grid of rectangles, for "is this spot free?" questions in screen space. */
class RectIndex {
  private cells = new Map<number, number[]>();
  private r: number[] = [];
  private size: number;
  private W: number;
  private H: number;
  constructor(size: number, W: number, H: number) {
    this.size = size;
    this.W = W;
    this.H = H;
  }
  private span(x: number, y: number, w: number, h: number, f: (key: number) => void) {
    const x0 = Math.floor(clamp(x, -64, this.W + 64) / this.size);
    const x1 = Math.floor(clamp(x + w, -64, this.W + 64) / this.size);
    const y0 = Math.floor(clamp(y, -64, this.H + 64) / this.size);
    const y1 = Math.floor(clamp(y + h, -64, this.H + 64) / this.size);
    for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) f((gx + 1024) * 4096 + gy + 1024);
  }
  add(x: number, y: number, w: number, h: number) {
    const i = this.r.length;
    this.r.push(x, y, w, h);
    this.span(x, y, w, h, (k) => {
      const c = this.cells.get(k);
      if (c) c.push(i);
      else this.cells.set(k, [i]);
    });
  }
  hits(x: number, y: number, w: number, h: number): boolean {
    let hit = false;
    const r = this.r;
    this.span(x, y, w, h, (k) => {
      if (hit) return;
      for (const i of this.cells.get(k) ?? []) {
        if (x < r[i] + r[i + 2] && x + w > r[i] && y < r[i + 1] + r[i + 3] && y + h > r[i + 1]) {
          hit = true;
          return;
        }
      }
    });
    return hit;
  }
}

/** The point on a box's border that faces (tx, ty), and whether the edge leaves it vertically. */
function portToward(v: Vis, tx: number, ty: number): [number, number, boolean] {
  const cx = v.x + v.w / 2;
  const cy = v.y + v.h / 2;
  const dx = tx - cx;
  const dy = ty - cy;
  if (Math.abs(dy) / v.h >= Math.abs(dx) / v.w) return [clamp(tx, v.x + v.w * 0.2, v.x + v.w * 0.8), dy > 0 ? v.y + v.h : v.y, true];
  return [dx > 0 ? v.x + v.w : v.x, clamp(ty, v.y + v.h * 0.2, v.y + v.h * 0.8), false];
}

/** Point at parameter t (0..1, by segment) along a cubic path. */
function pointAt(pts: number[], t: number): [number, number] {
  const segs = (pts.length - 2) / 6;
  let u = t * segs;
  const si = Math.min(segs - 1, Math.floor(u));
  u -= si;
  const o = si * 6;
  const mt = 1 - u;
  const a = mt * mt * mt;
  const b = 3 * mt * mt * u;
  const c = 3 * mt * u * u;
  const d = u * u * u;
  return [a * pts[o] + b * pts[o + 2] + c * pts[o + 4] + d * pts[o + 6], a * pts[o + 1] + b * pts[o + 3] + c * pts[o + 5] + d * pts[o + 7]];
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

