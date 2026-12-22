# Scope architecture

```
 .scope text ──► @scope/core ──────────────────────────► @scope/view ─────────► pixels
                 parse()        layoutWorld()             Space + Renderer
                 ScopeDoc       WorldLayout                (canvas 2D)
                 (tree+edges)   (local frames)
```

Hosts: the `<scope-view>` element, `Scope.render()`, the VS Code extension
(webview + Markdown preview), and the CLI (`scope build` writes a single offline
HTML file; `scope gen` turns a repository into a `.scope` document).

## 1. One tree, local frames

A world is a tree. Every node is laid out **in its parent's interior frame**, and
a container maps its interior into its box with a uniform scale `s` (≤ 0.42) and an
offset. Nothing has global coordinates, which has three consequences:

* **Layout is bottom-up and local.** Each container lays out only its direct
  children, using *lifted* edges: an edge `a → b` contributes to the container that
  is their lowest common ancestor, between the two children of that container on
  the paths to `a` and `b`. Cost is linear in nodes; 13k nodes take ~130 ms.
* **Depth is unbounded.** Interior scales compound (0.42ⁿ), so a function 40
  levels down is ~1e-15 the size of the root. No single coordinate system
  could hold both.
* **Every level is self-similar.** Zooming into a service is
  visually the same experience as looking at the whole system.

### Per-container placement
* `flow` — layered: DFS cycle breaking → longest-path ranks (sources pulled
  down) → virtual nodes for long edges → median ordering sweeps (keep the
  best crossing count) → x placement as an *exact* order-preserving least
  squares problem solved with pool-adjacent-violators. Both `down` and `right`
  are tried and the one that best fits the target frame aspect wins. Routes
  (with spread ports) are stored per container.
* `grid` — declaration order, column count chosen for target aspect with an
  area-waste penalty. Used when there are no internal edges, or when a flow
  would be a long sliver.
* `row`, `column` — explicit.

## 2. The anchored camera

`Camera = { anchor, cx, cy, z }`: the anchor is a node, `(cx, cy)` is the point
of the anchor's interior frame shown at the viewport centre, and `z` is pixels
per interior unit. After every change the camera **re-roots**:

* descend into a child container that covers the centre and is ≥ 0.7× the
  viewport;
* ascend when the anchor becomes < 0.45× the viewport (or drifts far away).

So `cx, cy, z` always stay within a few orders of magnitude of 1. All
transforms are composed in float64 *outward from the anchor*
(`pathXfs`) and downward from there, and only final screen-space coordinates
are handed to the canvas. This avoids the float32 jitter of canvas
transforms entirely.

### Fly-to
The van Wijk–Nuij optimal zoom/pan path, written without cancellation:

```
u(s) − u0 = w0/ρ² · sinh(ρs) / cosh(ρs + r0)
u1 − u(s) = w0·cosh r0/ρ² · sinh(ρ(S − s)) / (cosh(ρS + r0)·cosh(ρs + r0))
w(s)      = w0·cosh r0 / cosh(ρs + r0),   r = −asinh(b)
```

Each frame, the camera is placed relative to whichever endpoint is nearer
in scale, **in that endpoint's own frame**, so a flight from the root to a
node 1e-15 smaller lands exactly.

## 3. Rendering: semantic zoom

Each frame is one walk and five paint passes:

1. **Collect.** A pre-order walk from the root, culling by viewport and size.
   For a container whose interior label size on screen is `px = 14·k`:
   * `px < 0.9`: interior not visited;
   * children are *silhouettes* until legible: paint alpha
     `0.28 + 0.72·smoothstep(4.5, 9.5, px)`;
   * text is drawn only once it can be read: names fade in over 3–5.6 px,
     drawn at 8.5 px or as large as their box allows, all siblings together,
     notes (5/14 of the label size) over 4.6–6.8 px. Nothing is greeked:
     **zooming in is how you read deeper**, and what you cannot read yet is
     not on screen as noise.
   Off-screen siblings are recorded (not descended) so edges can attach to them.
2. **Containers**, back to front.
3. **Edges**, above container fills and below leaf boxes. Each edge folds to
   the deepest *legible* ancestor of both endpoints; parallels merge into one
   stroke with a count badge. Geometry:
   * siblings use the layout's own route between them;
   * otherwise the edge follows the route the layout reserved between the two
     children of the lowest common ancestor (the layout counts every edge at
     that level, so the corridor exists and avoids the other boxes there).
     The layout plans it square: the edge runs straight along the flow and
     turns only in the gaps between ranks, where it has a lane of its own
     (`assignLanes`; a gap grows with its lanes). Inside each container
     `route.ts` finds the way: lanes run down the middle of every gap between
     children and along the margins, and a shortest path over them, with a
     price on every turn, leads from the border to the child that holds the
     endpoint. It repeats one container down until it reaches the endpoint.
     The search tree of each entry point is kept, and a way is in the units of
     its containers, so it is worked out once and holds under any camera.
   * more than three edges between the same two containers are one trunk that
     branches where they part.
   * where edges to different places still share a stretch inside a container,
     `spreadLines` sets them side by side in the room there is.
   Every segment is horizontal or vertical, and corners are rounded, so the
   whole diagram reads as one consistent wiring style at every depth.
   Context decides emphasis: edges touching the hovered or selected node are
   highlighted and the rest recede; when you are zoomed into a container,
   edges that do not touch it recede; during an edge tour step, only that
   flow is lit and it carries moving particles.
4. **Leaves**, over the edges.
5. **Labels and pointers.** Edge labels are placed greedily, highlighted
   first: each tries the lane that belongs to its edge alone, then positions
   along the path, against a uniform grid of every box and every placed
   label. A label that fits nowhere is skipped; the inspector lists every
   connection. Pills for connections that leave the view are drawn only for
   the hovered or selected node.

Text widths are measured once at 100 px per string (private canvas, cached)
and scaled linearly.

## 4. Budgets

| thing                              | number                    |
|------------------------------------|---------------------------|
| library (IIFE, min / gzip)         | ~168 KB / ~59 KB          |
| core (parser + layout, min)        | ~41 KB                    |
| 13,333 nodes, 3,852 edges: parse   | ~45 ms                    |
| same: layout + mount               | ~135 ms                   |
| same: frame time, any zoom         | avg ~1.8 ms, max ~3.5 ms  |
| deepest tested                     | 41 levels, scale 8.5e-16  |

Run `poc/bench.html` to reproduce (`bench()` in the console).
