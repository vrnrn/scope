// Draws a world without a browser and reports how its connectors run: along borders, through boxes, on top of each other.
import { layoutWorld, type World } from '@scope/core';
import { Renderer, type Vis } from '../src/render.ts';
import { Space } from '../src/space.ts';
import { LIGHT } from '../src/theme.ts';

type Line = { a: Vis; b: Vis; lane: number; segs: number[][] };
export type LineReport = { edges: number; border: string[]; through: string[]; shared: string[]; views: number };

const ctx = new Proxy({} as Record<string, unknown>, {
  get: (t, k) => (k in t ? t[k as string] : k === 'measureText' ? (s: string) => ({ width: s.length * 6 }) : () => undefined),
  set: (t, k, v) => ((t[k as string] = v), true),
});
const text = { layoutWidth: (s: string, px: number) => s.length * px * 0.55, unit: () => 0.55, width: (s: string, px: number) => s.length * px * 0.55 };

export function checkLines(world: World, maxViews = 400, tall = false): LineReport {
  const space = new Space(world, layoutWorld(world, undefined, { tall }));
  space.vw = tall ? 390 : 1400;
  space.vh = tall ? 760 : 900;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const r = new Renderer(ctx as any, space, LIGHT, text as any) as any;
  const lines: Line[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  r.strokeEdge = (d: any) => {
    const p: number[] = d.pts;
    const segs: number[][] = [];
    let q = [p[0], p[1]];
    for (let i = 6; i < p.length; i += 6) {
      segs.push([q[0], q[1], p[i], p[i + 1]]);
      q = [p[i], p[i + 1]];
    }
    lines.push({ a: d.g.a, b: d.g.b, lane: d.lane, segs });
  };
  const out: LineReport = { edges: 0, border: [], through: [], shared: [], views: 0 };
  const views = world.nodes.filter((n) => n.children.length > 1).slice(0, maxViews);
  for (const n of views) {
    lines.length = 0;
    const res = r.draw(space.reroot(space.fitCamera(n.idx)), { hover: -1, selected: -1, marks: null, moving: false, flow: null, time: 0 });
    out.views++;
    out.edges += lines.length;
    const boxes = (res.vis as Vis[]).filter((v) => !v.off && v.paint > 0.3 && v.w > 12 && v.h > 8);
    const name = (l: Line) => `in ${n.path || 'root'}: ${world.nodes[l.a.node].path} -> ${world.nodes[l.b.node].path}`;
    for (const l of lines) {
      let border = '';
      let through = '';
      for (const [x0, y0, x1, y1] of l.segs) {
        const hor = Math.abs(y1 - y0) < 0.5;
        const ver = Math.abs(x1 - x0) < 0.5;
        if (!hor && !ver) continue;
        for (const v of boxes) {
          // the same question in both directions: `p` is where the line sits, `s..e` what it covers
          const [p, s, e, lo, hi, from, to] = hor
            ? [y0, Math.min(x0, x1), Math.max(x0, x1), v.y, v.y + v.h, v.x, v.x + v.w]
            : [x0, Math.min(y0, y1), Math.max(y0, y1), v.x, v.x + v.w, v.y, v.y + v.h];
          const over = Math.min(e, to) - Math.max(s, from);
          if (over < 8) continue;
          if (Math.abs(p - lo) < 2 || Math.abs(p - hi) < 2) border ||= world.nodes[v.node].path;
          else if (p > lo + 2 && p < hi - 2 && v !== l.a && v !== l.b && !space.isAncestor(v.node, l.a.node) && !space.isAncestor(v.node, l.b.node)) through ||= world.nodes[v.node].path;
        }
      }
      if (border) out.border.push(`${name(l)} along ${border}`);
      if (through) out.through.push(`${name(l)} through ${through}`);
    }
    for (let i = 0; i < lines.length; i++)
      for (let j = i + 1; j < lines.length; j++) {
        const [l, m] = [lines[i], lines[j]];
        if (l.lane === m.lane) continue; // one trunk
        if (l.a === m.a || l.b === m.b || l.a === m.b || l.b === m.a) continue;
        const hit = l.segs.some(([ax, ay, bx, by]) =>
          m.segs.some(([cx, cy, dx, dy]) => {
            if (Math.abs(ay - by) < 0.5 && Math.abs(cy - dy) < 0.5 && Math.abs(ay - cy) < 1.5) return Math.min(Math.max(ax, bx), Math.max(cx, dx)) - Math.max(Math.min(ax, bx), Math.min(cx, dx)) > 8;
            if (Math.abs(ax - bx) < 0.5 && Math.abs(cx - dx) < 0.5 && Math.abs(ax - cx) < 1.5) return Math.min(Math.max(ay, by), Math.max(cy, dy)) - Math.max(Math.min(ay, by), Math.min(cy, dy)) > 8;
            return false;
          }),
        );
        if (hit) out.shared.push(`${name(l)} with ${world.nodes[m.a.node].path} -> ${world.nodes[m.b.node].path}`);
      }
  }
  return out;
}
