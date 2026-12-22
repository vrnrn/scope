import { FIGURES, FIGURE_STATES, METRICS, layoutWorld, inlineText, type FigureState, type Inline, type Measurer, type ScopeNode, type World, type WorldLayout } from '@scope/core';
import { Renderer, STATUS, TextCache, type FrameResult, type FrameState } from './render.ts';
import { Space, flightPath, scaleBetween, type Camera } from './space.ts';
import { DARK, LIGHT, paintFor, themeFromElement, type Theme } from './theme.ts';
import { renderInline } from './inline-html.ts';

export type ViewerOptions = {
  theme?: 'light' | 'dark' | 'auto';
  /** 'capture': wheel always zooms. 'gentle': wheel zooms only when focused or with ctrl/⌘. */
  wheel?: 'capture' | 'gentle';
  onSelect?: (node: number, world: World) => void;
  controls?: boolean;
  /** Dotted path of the node the home view frames (embedded views of one part of a world). */
  home?: string;
  /** Builds a shareable URL for a node path; enables the "copy link" control. */
  linkFor?: (path: string) => string;
  /** Opens a node's `src` attribute (`path` or `path:line`); enables "Open source" in the inspector. */
  openSource?: (src: string) => void;
};

type Flight = {
  t0: number;
  dur: number;
  at: (t: number) => { w: number; fromStart: [number, number]; toEnd: [number, number] };
  start: Camera;
  end: Camera;
  /** frame units per unit of the start / end anchors */
  ks: number;
  ke: number;
  done?: () => void;
};

/** One interactive zoomable world bound to a container element. */
export class WorldViewer {
  readonly el: HTMLElement;
  world!: World;
  layout!: WorldLayout;
  space!: Space;
  cam: Camera = { anchor: 0, cx: 0, cy: 0, z: 1 };
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private renderer!: Renderer;
  private textCache: TextCache;
  private theme: Theme;
  private opts: ViewerOptions;
  private state: FrameState = { hover: -1, selected: -1, marks: null, moving: false, flow: null, time: 0 };
  private frame: FrameResult | null = null;
  private dirty = true;
  private raf = 0;
  private still = matchMedia('(prefers-reduced-motion: reduce)');
  private flight: Flight | null = null;
  private vel = { x: 0, y: 0 };
  private zoomPending = { log: 0, x: 0, y: 0 };
  private lastMove = 0;
  private ro: ResizeObserver;
  private crumbs: HTMLElement;
  private tourBar: HTMLElement;
  private searchBox: HTMLInputElement;
  private searchWrap: HTMLElement;
  private hint: HTMLElement;
  private card: HTMLElement;
  private cardTimer = 0;
  private inspector: HTMLElement;
  private legend: HTMLElement;
  private menu: HTMLElement;
  private results: HTMLElement;
  private toast: HTMLElement;
  private resultIdx = 0;
  private tour: { idx: number; step: number } | null = null;
  private tourBtn: HTMLButtonElement | null = null;
  focused = false;
  private disposed = false;
  private tall = false;
  private mq: MediaQueryList | null = null;

  constructor(el: HTMLElement, world: World, opts: ViewerOptions = {}) {
    this.el = el;
    this.opts = opts;
    el.classList.add('scope-viewer');
    el.tabIndex = 0;
    el.innerHTML = '';
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'scope-canvas';
    el.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d', { alpha: false })!;
    this.theme = this.resolveTheme();
    this.textCache = new TextCache(this.theme);

    this.crumbs = div('scope-crumbs');
    this.tourBar = div('scope-tour');
    this.searchWrap = div('scope-search');
    this.searchBox = document.createElement('input');
    this.searchBox.placeholder = 'Find a node…';
    this.searchBox.spellcheck = false;
    this.searchWrap.appendChild(this.searchBox);
    this.hint = div('scope-hint');
    this.hint.textContent = matchMedia('(pointer: coarse)').matches ? 'Tap to explore, pinch to zoom' : 'Click to explore, scroll to zoom, drag to pan';
    el.classList.toggle('gentle', this.opts.wheel === 'gentle');
    this.card = div('scope-card');
    this.results = div('scope-results');
    this.searchWrap.appendChild(this.results);
    this.inspector = div('scope-inspector');
    this.legend = div('scope-legend');
    this.menu = div('scope-menu');
    this.toast = div('scope-toast');
    el.append(this.crumbs, this.tourBar, this.searchWrap, this.hint, this.card, this.inspector, this.legend, this.menu, this.toast);
    if (opts.controls !== false) el.appendChild(this.buildControls());

    this.setWorld(world, true);
    if (this.tourBtn) this.tourBtn.style.display = world.tours.length ? '' : 'none';
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(el);
    this.bindInput();
    if (opts.theme === 'auto' || !opts.theme) {
      this.mq = matchMedia('(prefers-color-scheme: dark)');
      this.mq.addEventListener('change', this.onScheme);
    }
  }

  private onScheme = () => {
    this.theme = this.resolveTheme();
    this.renderer.theme = this.theme;
    this.textCache.setTheme(this.theme);
    this.invalidate();
  };

  private resolveTheme(): Theme {
    const forced = (this.el.closest('[data-theme]') as HTMLElement | null)?.dataset.theme;
    const t = this.opts.theme && this.opts.theme !== 'auto' ? this.opts.theme : forced === 'dark' || forced === 'light' ? forced : 'auto';
    const dark =
      t === 'dark' ||
      (t === 'auto' &&
        (document.body.classList.contains('vscode-dark') ||
          document.body.classList.contains('vscode-high-contrast') ||
          (!document.body.classList.contains('vscode-light') && matchMedia('(prefers-color-scheme: dark)').matches)));
    this.el.classList.toggle('scope-dark', dark);
    return themeFromElement(this.el, dark ? DARK : LIGHT);
  }

  setTheme(t: 'light' | 'dark' | 'auto') {
    this.opts.theme = t;
    this.onScheme();
  }

  measurer(): Measurer {
    return (text, size, bold, mono) => this.textCache.layoutWidth(text, size, bold, mono);
  }

  /** Replace the world (e.g. after an edit) while keeping the view on the same node where possible. */
  setWorld(world: World, initial = false) {
    const prevPath = !initial && this.world ? this.world.nodes[this.cam.anchor]?.path : null;
    const prevCam = { ...this.cam };
    this.world = world;
    if (initial) this.tall = this.isTall(this.el.getBoundingClientRect());
    const space = this.arrange();
    if (initial) {
      this.resize();
      this.cam = this.homeCam();
    } else {
      const same = prevPath !== null ? world.nodes.findIndex((n) => n.path === prevPath) : -1;
      if (same >= 0) this.cam = space.reroot({ ...prevCam, anchor: same });
      else this.cam = this.homeCam();
    }
    this.state.live?.clear();
    this.state.states?.clear();
    this.state.selected = -1;
    this.state.hover = -1;
    this.state.flow = null;
    this.tour = null;
    this.closeInspector();
    if (this.legend.classList.contains('on')) this.renderLegend();
    this.renderTour();
    if (this.tourBtn) this.tourBtn.style.display = world.tours.length ? '' : 'none';
    this.invalidate();
  }

  /** Lay the world out for the shape of the view. */
  private arrange(): Space {
    this.layout = layoutWorld(this.world, this.measurer(), { tall: this.tall });
    const space = new Space(this.world, this.layout);
    if (this.space) {
      space.vw = this.space.vw;
      space.vh = this.space.vh;
    }
    this.space = space;
    if (this.renderer) this.renderer.setSpace(space);
    else this.renderer = new Renderer(this.ctx, space, this.theme, this.textCache);
    return space;
  }

  private isTall = (r: { width: number; height: number }) => r.width > 1 && r.width < 560 && r.height > r.width * 0.9;

  private resize() {
    const r = this.el.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const w = Math.max(1, Math.round(r.width));
    const h = Math.max(1, Math.round(r.height));
    const fresh = this.space.vw <= 1;
    // an untouched overview stays fitted when the window changes; a view you moved to is left alone
    const at = fresh ? null : this.homeCam();
    const home = !!at && !this.flight && at.anchor === this.cam.anchor && Math.abs(at.z / this.cam.z - 1) < 1e-6 && Math.abs(at.cx - this.cam.cx) + Math.abs(at.cy - this.cam.cy) < 1e-6 * (Math.abs(at.cx) + 1);
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.space.vw = w;
    this.space.vh = h;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (w > 1 && this.isTall(r) !== this.tall) {
      // turning a phone: the same place, in the arrangement that suits the new shape
      const at = this.frame?.focus ?? 0;
      this.tall = !this.tall;
      this.flight = null;
      this.arrange();
      this.cam = home || !at ? this.homeCam() : this.space.fitCamera(at);
    }
    if ((fresh || home) && w > 1) this.cam = this.homeCam();
    this.invalidate();
  }

  /** The node the home view frames: the `home` option, else the world (or its single top-level container). */
  homeNode(): number {
    if (this.opts.home) {
      const i = this.world.nodes.findIndex((n) => n.path === this.opts.home);
      if (i >= 0) return i;
    }
    return this.space.home();
  }

  /** The view a world opens with. A tall one reaches the ends of the view, so it keeps clear of the breadcrumbs and buttons there. */
  private homeCam(): Camera {
    const { space } = this;
    const { vh } = space;
    const [top, bottom] = this.tall && vh > 320 ? [38, 46] : [0, 0];
    space.vh = vh - top - bottom;
    const cam = space.fitCamera(this.homeNode());
    space.vh = vh;
    return space.reroot({ ...cam, cy: cam.cy + (bottom - top) / 2 / cam.z });
  }

  /** Width over height of what the home view frames. */
  homeAspect(): number {
    const L = this.layout.nodes[this.homeNode()];
    return this.homeNode() === 0 ? L.cw / L.ch : L.w / L.h;
  }

  invalidate() {
    this.dirty = true;
    if (!this.raf && !this.disposed) this.raf = requestAnimationFrame(this.tick);
  }

  private tick = (now: number) => {
    this.raf = 0;
    let animating = false;
    let wake = false;

    if (this.flight) {
      const f = this.flight;
      const t = Math.min(1, (now - f.t0) / f.dur);
      const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      if (t >= 1) {
        this.cam = this.space.reroot({ ...f.end });
        this.flight = null;
        f.done?.();
      } else {
        const p = f.at(e);
        // place the camera relative to whichever endpoint is nearer in scale: exact at any depth
        const nearEnd = Math.abs(Math.log(p.w / ((this.space.vw / f.end.z) * f.ke))) < Math.abs(Math.log(p.w / ((this.space.vw / f.start.z) * f.ks)));
        const c: Camera = nearEnd
          ? { anchor: f.end.anchor, cx: f.end.cx + p.toEnd[0] / f.ke, cy: f.end.cy + p.toEnd[1] / f.ke, z: (this.space.vw / p.w) * f.ke }
          : { anchor: f.start.anchor, cx: f.start.cx + p.fromStart[0] / f.ks, cy: f.start.cy + p.fromStart[1] / f.ks, z: (this.space.vw / p.w) * f.ks };
        this.cam = this.space.reroot(c);
        animating = true;
      }
      this.dirty = true;
    }

    if (Math.abs(this.zoomPending.log) > 1e-4) {
      const step = this.zoomPending.log * 0.35;
      this.zoomPending.log -= step;
      this.zoomAt(this.zoomPending.x, this.zoomPending.y, Math.exp(step));
      animating = true;
    }

    if (!this.dragging && (Math.abs(this.vel.x) > 0.05 || Math.abs(this.vel.y) > 0.05)) {
      this.panBy(this.vel.x * 16, this.vel.y * 16);
      this.vel.x *= 0.9;
      this.vel.y *= 0.9;
      animating = true;
    }

    if (this.state.flow) {
      this.dirty = true;
      animating = true;
    }

    if (this.liveFigures(now)) {
      this.dirty = true;
      wake = true;
    }

    if (this.dirty) {
      this.dirty = false;
      this.state.time = now;
      this.state.moving = animating;
      this.frame = this.renderer.draw(this.cam, this.state);
      this.updateCrumbs();
      if (this.frame.settling) animating = true;
    }
    if (animating || wake) this.invalidate();
  };

  /** Figures move while you point at them, select them or a tour is on them, and only in view. True while any does. */
  private liveFigures(now: number): boolean {
    const live = (this.state.live ??= new Map());
    const { hover, selected, flow } = this.state;
    const want = this.still.matches ? [] : [hover, selected, flow?.from ?? -1, flow?.to ?? -1].filter((i) => i > 0 && this.layout.nodes[i]?.figH > 0);
    for (const i of live.keys()) if (!want.includes(i)) live.delete(i);
    for (const i of want) if (!live.has(i)) live.set(i, now);
    return want.some((i) => {
      const v = this.frame?.byNode.get(i);
      return !v || (!v.off && v.x < this.space.vw && v.y < this.space.vh && v.x + v.w > 0 && v.y + v.h > 0 && METRICS.figW * v.k > 26);
    });
  }

  // ---------------------------------------------------------------- camera ops

  zoomAt(sx: number, sy: number, factor: number) {
    const c = this.cam;
    const wx = c.cx + (sx - this.space.vw / 2) / c.z;
    const wy = c.cy + (sy - this.space.vh / 2) / c.z;
    let z = c.z * factor;
    // limits
    if (c.anchor === 0) {
      const fit = this.space.fitCamera(0).z;
      z = Math.max(z, fit * 0.3);
    }
    z = Math.min(z, 14);
    c.z = z;
    c.cx = wx - (sx - this.space.vw / 2) / z;
    c.cy = wy - (sy - this.space.vh / 2) / z;
    this.space.reroot(c);
    this.invalidate();
  }

  panBy(dx: number, dy: number) {
    this.cam.cx -= dx / this.cam.z;
    this.cam.cy -= dy / this.cam.z;
    this.space.reroot(this.cam);
    this.invalidate();
  }

  /** Fly to frame a node, along the optimal zoom-pan path. */
  flyTo(node: number, done?: () => void) {
    const home = this.tall && !this.tour && !this.inspector.classList.contains('on') && node === this.homeNode();
    this.flyCam(home ? this.homeCam() : this.inFreeSpace(() => this.space.fitCamera(node)), done);
  }

  /** A camera from `fit`, framed in the part of the view that no open panel covers. */
  private inFreeSpace(fit: () => Camera): Camera {
    const { space } = this;
    const { vw, vh } = space;
    let right = 0;
    let bottom = this.tour ? this.tourBar.offsetHeight + 44 : 0;
    if (this.inspector.classList.contains('on')) {
      // on a narrow view the panel is a sheet at the bottom
      if (vw > 560) right = this.inspector.offsetWidth + 10;
      else bottom = Math.max(bottom, this.inspector.offsetHeight + 52);
    }
    if (vw - right < 200) right = 0;
    if (vh - bottom < 110) bottom = 0;
    space.vw = vw - right;
    space.vh = vh - bottom;
    const cam = fit();
    space.vw = vw;
    space.vh = vh;
    return space.reroot({ ...cam, cx: cam.cx + right / 2 / cam.z, cy: cam.cy + bottom / 2 / cam.z });
  }

  /** Fly to an arbitrary camera along the optimal zoom-pan path. */
  flyCam(end: Camera, done?: () => void) {
    // whatever the pointer happens to rest on after the flight was not pointed at
    this.state.hover = -1;
    this.hideCard();
    const frame = this.space.lca(this.cam.anchor, end.anchor);
    const a = this.space.liftCamera(this.cam, frame);
    const b = this.space.liftCamera(end, frame);
    const W = this.space.vw;
    const path = flightPath([a.cx, a.cy], W / a.z, [b.cx, b.cy], W / b.z);
    const dur = Math.max(380, Math.min(1600, Math.abs(path.S) * 420));
    this.vel = { x: 0, y: 0 };
    this.zoomPending.log = 0;
    this.flight = {
      t0: performance.now(),
      dur,
      at: path.at,
      start: { ...this.cam },
      end,
      ks: scaleBetween(this.space, frame, this.cam.anchor),
      ke: scaleBetween(this.space, frame, end.anchor),
    };
    if (done) this.flight.done = done;
    this.invalidate();
  }

  fit() {
    this.flyTo(this.homeNode());
  }

  /** Highlight a node and open its details; `inspect: false` only highlights it. */
  select(node: number, opts: { inspect?: boolean } = {}) {
    this.state.selected = node;
    if (node > 0) this.hint.classList.add('gone');
    if (node > 0 && opts.inspect !== false) this.openInspector(node);
    else this.closeInspector();
    this.invalidate();
  }

  focusPath(path: string): boolean {
    const idx = this.world.nodes.findIndex((n) => n.path === path);
    if (idx < 0) return false;
    this.select(idx);
    this.flyTo(idx);
    return true;
  }

  // ---------------------------------------------------------------- tours

  startTour(i = 0) {
    if (!this.world.tours[i]?.steps.length) return;
    this.tour = { idx: i, step: 0 };
    this.goStep();
  }

  stepTour(d: number) {
    if (!this.tour) return this.startTour(0);
    const t = this.world.tours[this.tour.idx];
    this.tour.step = Math.max(0, Math.min(t.steps.length - 1, this.tour.step + d));
    this.goStep();
  }

  endTour() {
    this.tour = null;
    this.state.selected = -1;
    this.state.flow = null;
    this.renderTour();
    this.invalidate();
  }

  private goStep() {
    if (!this.tour) return;
    const s = this.world.tours[this.tour.idx].steps[this.tour.step];
    this.closeInspector();
    this.renderTour();
    if (s.to >= 0) {
      this.state.selected = -1;
      this.state.flow = { from: s.node, to: s.to };
      this.flyCam(this.inFreeSpace(() => this.space.fitPair(s.node, s.to)));
    } else {
      this.state.flow = null;
      this.state.selected = s.node;
      this.flyTo(s.node);
    }
  }

  private renderTour() {
    const bar = this.tourBar;
    bar.innerHTML = '';
    bar.classList.toggle('on', !!this.tour);
    if (!this.tour) return;
    const t = this.world.tours[this.tour.idx];
    const s = t.steps[this.tour.step];
    const prev = btn('‹', 'Previous step (←)', () => this.stepTour(-1));
    const next = btn('›', 'Next step (→)', () => this.stepTour(1));
    const close = btn('×', 'End tour (Esc)', () => this.endTour());
    const body = div('scope-tour-body');
    const head = div('scope-tour-head');
    head.textContent = `${t.title} · ${this.tour.step + 1}/${t.steps.length}`;
    const cap = div('scope-tour-cap');
    cap.appendChild(renderInline(s.caption, () => {}));
    body.append(head, cap);
    bar.append(prev, body, next, close);
  }

  // ---------------------------------------------------------------- breadcrumbs

  private lastFocus = -1;
  private updateCrumbs() {
    const f = this.frame?.focus ?? 0;
    if (f === this.lastFocus) return;
    this.lastFocus = f;
    const chain: number[] = [];
    for (let n = f; n >= 0; n = this.world.nodes[n].parent) chain.unshift(n);
    // a world that is one box of the same name needs that name once
    if (chain.length > 1 && this.world.nodes[chain[1]].label === this.world.title && this.space.home() === chain[1]) chain.shift();
    const crumb = (n: number, text: string, title?: string) => {
      const b = document.createElement('button');
      b.textContent = text;
      if (title) b.title = title;
      b.onclick = (e) => {
        e.stopPropagation();
        this.flyTo(n);
      };
      return b;
    };
    const items: HTMLElement[] = [];
    // long chains collapse to: first › … › last three
    const hidden = chain.length > 5 ? chain.splice(1, chain.length - 4) : [];
    chain.forEach((n, i) => {
      items.push(crumb(n, n === 0 ? this.world.title : this.world.nodes[n].label));
      if (i === 0 && hidden.length) {
        const names = hidden.map((h) => this.world.nodes[h].label).join(' › ');
        items.push(crumb(hidden[hidden.length - 1], '…', names));
      }
    });
    this.crumbs.replaceChildren(...items.flatMap((el, i) => (i ? [span('›', 'sep'), el] : [el])));
    const { offsetWidth: w, offsetHeight: h } = this.crumbs;
    this.state.veil = w ? { w: w + 10, h: h + 10 } : undefined;
    this.invalidate();
  }

  // ---------------------------------------------------------------- search

  openSearch() {
    this.closeInspector();
    this.closeMenu();
    this.searchWrap.classList.add('on');
    this.searchBox.value = '';
    this.searchBox.focus();
  }

  private runSearch(q: string): number[] {
    q = q.trim().toLowerCase();
    if (!q) return [];
    const scored: [number, number][] = [];
    for (const n of this.world.nodes) {
      if (!n.idx) continue;
      const label = n.label.toLowerCase();
      const id = n.id.toLowerCase();
      let s = -1;
      if (label === q || id === q) s = 100;
      else if (label.startsWith(q) || id.startsWith(q)) s = 80;
      else if (label.includes(q) || n.path.toLowerCase().includes(q)) s = 60;
      else if (n.noteText.toLowerCase().includes(q)) s = 30;
      if (s >= 0) scored.push([n.idx, s - n.depth * 0.5]);
    }
    scored.sort((a, b) => b[1] - a[1]);
    return scored.map((s) => s[0]);
  }

  // ---------------------------------------------------------------- input

  private dragging = false;
  private pointers = new Map<number, { x: number; y: number }>();
  private downAt: { x: number; y: number; t: number } | null = null;
  private pinchDist = 0;

  private local(e: { clientX: number; clientY: number }) {
    const r = this.el.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private hit(x: number, y: number): number {
    const vis = this.frame?.vis ?? [];
    for (let i = vis.length - 1; i >= 0; i--) {
      const v = vis[i];
      if (v.off || v.alpha < 0.35) continue;
      if (x >= v.x && x <= v.x + v.w && y >= v.y && y <= v.y + v.h) return v.node;
    }
    return -1;
  }

  private hitOffscreen(x: number, y: number): number {
    for (const o of this.frame?.offscreenTargets ?? []) {
      const w = (o as { w?: number }).w ?? 0;
      if (x >= o.x && x <= o.x + w && y >= o.y && y <= o.y + 20) return o.node;
    }
    return -1;
  }

  private bindInput() {
    const el = this.el;
    el.addEventListener(
      'wheel',
      (e) => {
        const gentle = this.opts.wheel === 'gentle';
        if (gentle && !this.focused && !e.ctrlKey && !e.metaKey) return; // let the page scroll
        e.preventDefault();
        const p = this.local(e);
        const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.space.vh : 1;
        const dx = e.deltaX * unit;
        const dy = e.deltaY * unit;
        this.flight = null;
        this.hideHint();
        this.hideCard();
        if (e.ctrlKey || e.metaKey) {
          // trackpad pinch (or ⌘+wheel)
          this.zoomAt(p.x, p.y, Math.exp(-dy * 0.0105));
        } else if (e.deltaMode !== 0 || (Math.abs(dy) >= 40 && dx === 0 && Number.isInteger(dy))) {
          // mouse wheel: smooth zoom toward the cursor
          this.zoomPending.log += -dy * 0.0021;
          this.zoomPending.x = p.x;
          this.zoomPending.y = p.y;
          this.invalidate();
        } else if (e.shiftKey) {
          this.panBy(-dy, -dx);
        } else {
          // two-finger trackpad scroll pans
          this.panBy(-dx, -dy);
        }
      },
      { passive: false },
    );

    // Safari on a Mac reports a trackpad pinch with events of its own
    let pinched = 1;
    const pinch = (e: Event) => {
      if (this.pointers.size) return e.preventDefault(); // fingers on a screen, handled below
      const g = e as Event & { scale: number; clientX: number; clientY: number };
      e.preventDefault();
      if (e.type === 'gesturestart') {
        pinched = 1;
        this.flight = null;
        this.hideHint();
        this.hideCard();
      } else if (e.type === 'gesturechange') {
        const p = this.local(g);
        this.zoomAt(p.x, p.y, g.scale / pinched);
        pinched = g.scale;
      }
    };
    for (const t of ['gesturestart', 'gesturechange', 'gestureend']) el.addEventListener(t, pinch, { passive: false });

    el.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('button,input,a,.scope-tour')) return;
      el.setPointerCapture(e.pointerId);
      const p = this.local(e);
      this.pointers.set(e.pointerId, p);
      this.flight = null;
      this.vel = { x: 0, y: 0 };
      this.dragging = true;
      this.downAt = { ...p, t: performance.now() };
      this.lastMove = performance.now();
      if (this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()];
        this.pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
        this.downAt = null; // two fingers are never a tap
      }
      // a finger on a diagram inside a page may be about to scroll the page: a tap is what focuses it
      if (e.pointerType !== 'touch' || this.opts.wheel !== 'gentle') this.setFocused(true);
      this.hideCard();
    });
    el.addEventListener('pointermove', (e) => {
      const p = this.local(e);
      if (!this.dragging) {
        const h = this.hit(p.x, p.y);
        const off = this.hitOffscreen(p.x, p.y);
        el.style.cursor = h >= 0 || off >= 0 ? 'pointer' : 'grab';
        if (h !== this.state.hover) {
          this.state.hover = h;
          this.invalidate();
          this.hideCard();
          if (h >= 0) this.cardTimer = window.setTimeout(() => this.showCard(h, p.x, p.y), 380);
        }
        return;
      }
      const prev = this.pointers.get(e.pointerId);
      if (!prev) return;
      this.pointers.set(e.pointerId, p);
      if (this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (this.pinchDist > 0) this.zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, d / this.pinchDist);
        this.pinchDist = d;
        this.panBy((p.x - prev.x) / 2, (p.y - prev.y) / 2);
        return;
      }
      // a finger is never quite still: until it has clearly moved, it may still be a tap
      if (this.downAt) {
        if (Math.hypot(p.x - this.downAt.x, p.y - this.downAt.y) < slop(e)) {
          this.pointers.set(e.pointerId, prev);
          return;
        }
        this.downAt = null;
      }
      const dx = p.x - prev.x;
      const dy = p.y - prev.y;
      const now = performance.now();
      const dt = Math.max(1, now - this.lastMove);
      this.lastMove = now;
      this.vel = { x: (0.6 * dx) / (dt / 16) + 0.4 * this.vel.x, y: (0.6 * dy) / (dt / 16) + 0.4 * this.vel.y };
      el.style.cursor = 'grabbing';
      this.hideHint();
      this.panBy(dx, dy);
    });
    const end = (e: PointerEvent) => {
      const p = this.local(e);
      this.pointers.delete(e.pointerId);
      this.pinchDist = 0;
      if (this.pointers.size > 0) return;
      this.dragging = false;
      el.style.cursor = 'grab';
      if (performance.now() - this.lastMove > 60) this.vel = { x: 0, y: 0 };
      const d = this.downAt;
      this.downAt = null;
      if (e.type === 'pointerup' && d && Math.hypot(p.x - d.x, p.y - d.y) < slop(e) && performance.now() - d.t < 500) {
        this.vel = { x: 0, y: 0 };
        this.setFocused(true);
        this.onClick(p.x, p.y);
      }
      this.invalidate();
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('pointerleave', () => {
      this.hideCard();
      if (this.state.hover !== -1 && !this.dragging) {
        this.state.hover = -1;
        this.invalidate();
      }
    });
    el.addEventListener('dblclick', (e) => {
      const p = this.local(e);
      const h = this.hit(p.x, p.y);
      if (h < 0) this.flyTo(this.world.nodes[this.frame?.focus ?? 0].parent >= 0 ? this.world.nodes[this.frame!.focus].parent : 0);
    });
    el.addEventListener('keydown', (e) => this.onKey(e));
    el.addEventListener('focus', () => this.setFocused(true));
    el.addEventListener('blur', (e) => {
      if (!el.contains(e.relatedTarget as Node)) this.setFocused(false);
    });

    this.searchBox.addEventListener('input', () => {
      const hits = this.runSearch(this.searchBox.value);
      this.state.marks = this.searchBox.value.trim() ? new Set(hits.slice(0, 200)) : null;
      this.resultIdx = 0;
      this.renderResults(hits);
      this.invalidate();
    });
    this.searchBox.addEventListener('keydown', (e) => {
      e.stopPropagation();
      const items = [...this.results.children] as HTMLElement[];
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!items.length) return;
        this.resultIdx = (this.resultIdx + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items.forEach((x, i) => x.classList.toggle('on', i === this.resultIdx));
        items[this.resultIdx].scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter') {
        const pick = Number(items[this.resultIdx]?.dataset.node ?? -1);
        this.closeSearch();
        if (pick > 0) {
          this.select(pick);
          this.flyTo(pick);
        }
      } else if (e.key === 'Escape') this.closeSearch();
    });
  }

  private renderResults(hits: number[]) {
    const ns = this.world.nodes;
    const rows = hits.slice(0, 8).map((h, i) => {
      const n = ns[h];
      const r = document.createElement('button');
      r.className = 'scope-result' + (i === 0 ? ' on' : '');
      r.dataset.node = String(h);
      const where = [];
      for (let p = n.parent; p > 0; p = ns[p].parent) where.unshift(ns[p].label);
      r.append(span(n.label, 'scope-result-label'), span(n.kind, 'scope-result-kind'), span(where.join(' › ') || this.world.title, 'scope-result-path'));
      r.addEventListener('mousedown', (e) => e.preventDefault());
      r.addEventListener('click', (e) => {
        e.stopPropagation();
        this.closeSearch();
        this.select(h);
        this.flyTo(h);
      });
      return r;
    });
    if (!rows.length && this.searchBox.value.trim()) rows.push(Object.assign(div('scope-result-none'), { textContent: 'Nothing matches' }) as unknown as HTMLButtonElement);
    this.results.replaceChildren(...rows);
  }

  private closeSearch() {
    this.results.replaceChildren();
    this.searchWrap.classList.remove('on');
    this.state.marks = null;
    this.el.focus();
    this.invalidate();
  }

  private setFocused(f: boolean) {
    if (this.focused === f) return;
    this.focused = f;
    this.el.classList.toggle('focused', f);
  }

  /** Hover card: the node's detail when it is still too small to read on the canvas. */
  private showCard(node: number, x: number, y: number) {
    const v = this.frame?.byNode.get(node);
    const n = this.world.nodes[node];
    if (!v || this.dragging || this.flight || node === this.state.selected) return;
    const L = this.layout.nodes[node];
    const notePx = 5 * v.k;
    const labelPx = 14 * v.k;
    const unreadable = (n.note && notePx < 7) || labelPx < 9 || (L.sig && 9 * v.k < 7) || (L.container && labelPx < 11 && n.children.length);
    if (!unreadable) return;
    const head = div('scope-card-head');
    const kind = span(n.kind, 'scope-card-kind');
    const title = span(n.label, 'scope-card-title');
    head.append(title, kind);
    const parts: HTMLElement[] = [head];
    if (n.signature) {
      const sig = div('scope-card-sig');
      sig.textContent = n.signature;
      parts.push(sig);
    }
    for (const para of n.note ?? []) {
      const p = div('scope-card-note');
      p.appendChild(renderInline(para, () => {}));
      parts.push(p);
    }
    const meta = div('scope-card-meta');
    const kids = n.children.length;
    meta.textContent = `${n.path}${kids ? ` · ${kids} inside` : ''}`;
    parts.push(meta);
    this.card.replaceChildren(...parts);
    const W = this.space.vw;
    const H = this.space.vh;
    this.card.classList.add('on');
    const cw = this.card.offsetWidth;
    const ch = this.card.offsetHeight;
    this.card.style.left = `${Math.min(W - cw - 8, x + 14)}px`;
    this.card.style.top = `${y + 18 + ch > H ? Math.max(8, y - ch - 10) : y + 18}px`;
  }

  private hideCard() {
    clearTimeout(this.cardTimer);
    this.card.classList.remove('on');
  }

  private hideHint() {
    this.hint.classList.add('gone');
  }

  private onClick(x: number, y: number) {
    const off = this.hitOffscreen(x, y);
    if (off >= 0) {
      this.select(off);
      this.flyTo(off);
      return;
    }
    const h = this.hit(x, y);
    if (h < 0) {
      this.state.selected = -1;
      this.closeInspector();
      this.closeMenu();
      this.invalidate();
      return;
    }
    this.select(h);
    this.flyTo(h);
    this.opts.onSelect?.(h, this.world);
    this.el.dispatchEvent(
      new CustomEvent('scope-select', {
        bubbles: true,
        composed: true,
        detail: { world: this.world.id, path: this.world.nodes[h].path, line: this.world.nodes[h].line },
      }),
    );
  }

  private onKey(e: KeyboardEvent) {
    const k = e.key;
    const step = 80;
    if (k === '/' || (k === 'f' && (e.metaKey || e.ctrlKey))) {
      e.preventDefault();
      this.openSearch();
    } else if (k === 'ArrowRight' && this.world.tours.length && !e.shiftKey) {
      e.preventDefault();
      this.stepTour(this.tour ? 1 : 0);
    } else if (k === 'ArrowLeft' && this.tour && !e.shiftKey) {
      e.preventDefault();
      this.stepTour(-1);
    } else if (k.startsWith('Arrow')) {
      e.preventDefault();
      this.panBy(k === 'ArrowLeft' ? step : k === 'ArrowRight' ? -step : 0, k === 'ArrowUp' ? step : k === 'ArrowDown' ? -step : 0);
    } else if (k === '+' || k === '=') {
      this.zoomPending = { log: this.zoomPending.log + 0.5, x: this.space.vw / 2, y: this.space.vh / 2 };
      this.invalidate();
    } else if (k === '-' || k === '_') {
      this.zoomPending = { log: this.zoomPending.log - 0.5, x: this.space.vw / 2, y: this.space.vh / 2 };
      this.invalidate();
    } else if (k === '0' || k === 'Home') {
      this.fit();
    } else if (k === 'Escape') {
      if (this.tour) return this.endTour();
      if (this.menu.classList.contains('on')) return this.closeMenu();
      const f = this.state.selected >= 0 ? this.state.selected : this.frame?.focus ?? 0;
      const p = f > 0 ? this.world.nodes[f].parent : 0;
      if (this.inspector.classList.contains('on')) this.select(p > 0 ? p : -1);
      else this.state.selected = p > 0 ? p : -1;
      this.flyTo(p);
      if (f === 0) this.el.blur();
    } else if (k === 'Enter' && this.state.hover >= 0) {
      this.flyTo(this.state.hover);
    } else if (k === 't' && this.world.tours.length) {
      this.startTour(0);
    } else if (k === 'l') {
      this.toggleLegend();
    } else if (k === '?') {
      this.toggleKeys();
    } else return;
    this.hideHint();
  }

  private buildControls() {
    const c = div('scope-controls');
    c.append(
      btn('−', 'Zoom out (-)', () => {
        this.zoomPending = { log: this.zoomPending.log - 0.6, x: this.space.vw / 2, y: this.space.vh / 2 };
        this.invalidate();
      }),
      btn('+', 'Zoom in (+)', () => {
        this.zoomPending = { log: this.zoomPending.log + 0.6, x: this.space.vw / 2, y: this.space.vh / 2 };
        this.invalidate();
      }),
      btn('⤢', 'Fit (0)', () => this.fit()),
      btn('⌕', 'Find (/)', () => this.openSearch()),
    );
    this.tourBtn = btn('▶', 'Play tour (t)', () => this.startTour(0));
    this.tourBtn.classList.add('scope-tour-btn');
    c.append(this.tourBtn, btn('⋯', 'More', () => this.toggleMenu()));
    return c;
  }

  // ---------------------------------------------------------------- menu

  private toggleMenu() {
    if (this.menu.classList.contains('on')) return this.closeMenu();
    const item = (label: string, key: string, f: () => void) => {
      const b = document.createElement('button');
      b.append(span(label, 'scope-menu-label'), span(key, 'scope-menu-key'));
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        this.closeMenu();
        f();
      });
      return b;
    };
    const items = [item('Legend', 'L', () => this.toggleLegend()), item('Keyboard shortcuts', '?', () => this.toggleKeys())];
    if (this.opts.linkFor) items.push(item('Copy link to this view', '', () => this.copyLink()));
    items.push(item('Export view as PNG', '', () => this.exportPng()));
    if (this.el.requestFullscreen)
      items.push(
        item(document.fullscreenElement ? 'Exit full screen' : 'Full screen', '', () => {
          if (document.fullscreenElement) document.exitFullscreen();
          else this.el.requestFullscreen();
        }),
      );
    this.menu.replaceChildren(...items);
    this.menu.classList.add('on');
  }

  private closeMenu() {
    this.menu.classList.remove('on');
  }

  private say(text: string) {
    this.toast.textContent = text;
    this.toast.classList.add('on');
    window.setTimeout(() => this.toast.classList.remove('on'), 1600);
  }

  /** Path of what the view is about: the selection, else the focused container. */
  private viewPath(): string {
    const n = this.state.selected > 0 ? this.state.selected : this.frame?.focus ?? 0;
    return this.world.nodes[n].path;
  }

  copyLink() {
    if (!this.opts.linkFor) return;
    const url = this.opts.linkFor(this.viewPath());
    navigator.clipboard?.writeText(url).then(
      () => this.say('Link copied'),
      () => this.say(url),
    ) ?? this.say(url);
  }

  /** The current view as a PNG data URL, optionally drawn in another theme (e.g. light for print). */
  snapshot(theme?: 'light' | 'dark'): string {
    const prev = this.theme;
    if (theme) {
      // the base palette, not the page's CSS colours (those belong to the screen theme)
      this.theme = { ...(theme === 'dark' ? DARK : LIGHT), font: prev.font, mono: prev.mono };
      this.renderer.theme = this.theme;
    }
    this.frame = this.renderer.draw(this.cam, this.state);
    const url = this.canvas.toDataURL('image/png');
    if (theme) {
      this.theme = prev;
      this.renderer.theme = prev;
      this.invalidate();
    }
    return url;
  }

  /** Download what is on screen as a PNG at device resolution. */
  exportPng() {
    this.dirty = true;
    this.tick(performance.now());
    this.canvas.toBlob((b) => {
      if (!b) return this.say('Export failed');
      const a = document.createElement('a');
      const name = (this.viewPath() || this.world.id).replace(/[^\w.-]+/g, '-');
      a.download = `${this.world.id}${name && name !== this.world.id ? '-' + name : ''}.png`;
      a.href = URL.createObjectURL(b);
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      this.say('Saved PNG');
    }, 'image/png');
  }

  // ---------------------------------------------------------------- legend

  toggleLegend() {
    const on = !this.legend.classList.contains('on') || this.legend.dataset.mode !== 'legend';
    this.legend.classList.toggle('on', on);
    if (on) this.renderLegend();
  }

  /** The legend panel doubles as the keyboard reference. */
  toggleKeys() {
    const showing = this.legend.classList.contains('on') && this.legend.dataset.mode === 'keys';
    if (showing) return void this.legend.classList.remove('on');
    const head = div('scope-legend-head');
    head.append(span('Keyboard', ''), btn('×', 'Close (?)', () => this.legend.classList.remove('on')));
    const keys: [string, string][] = [
      ['Click', 'zoom into a box, show its detail'],
      ['Scroll / pinch', 'zoom'],
      ['Drag / arrows', 'pan'],
      ['Esc', 'step back out'],
      ['0', 'fit everything'],
      ['/', 'find a node'],
      ['T  ← →', 'guided tour'],
      ['L', 'legend'],
    ];
    const rows = keys.map(([k, d]) => {
      const r = div('scope-legend-row scope-key-row');
      r.append(span(k, 'scope-kbd'), span(d, ''));
      return r;
    });
    this.legend.replaceChildren(head, ...rows);
    this.legend.dataset.mode = 'keys';
    this.legend.classList.add('on');
  }

  private renderLegend() {
    this.legend.dataset.mode = 'legend';
    const kinds = new Map<string, ScopeNode>();
    const statuses = new Set<string>();
    for (const n of this.world.nodes) {
      if (!n.idx) continue;
      if (!kinds.has(n.kind)) kinds.set(n.kind, n);
      if (n.attrs.status && STATUS[n.attrs.status]) statuses.add(n.attrs.status);
    }
    const arrows = new Set(this.world.edges.map((e) => e.arrow));
    const rows: HTMLElement[] = [];
    const head = div('scope-legend-head');
    head.append(span('Legend', ''), btn('×', 'Close legend (L)', () => this.toggleLegend()));
    rows.push(head);
    for (const [kind, n] of kinds) {
      const p = paintFor(n.style.hue, this.theme);
      const sw = span('', `scope-swatch shape-${n.style.shape}`);
      sw.style.background = p.fill;
      sw.style.borderColor = p.stroke;
      if (n.style.border === 'dashed') sw.style.borderStyle = 'dashed';
      const r = div('scope-legend-row');
      r.append(sw, span(kind, ''));
      rows.push(r);
    }
    const ARROWS: Record<string, string> = { '->': 'calls', '~>': 'async / event', '=>': 'data flow', '--': 'related', '<->': 'two-way' };
    for (const a of ['->', '~>', '=>', '--', '<->']) {
      if (!arrows.has(a as never)) continue;
      const r = div('scope-legend-row');
      r.append(edgeSample(a, this.theme.edge), span(ARROWS[a], ''));
      rows.push(r);
    }
    for (const st of statuses) {
      const r = div('scope-legend-row');
      const b = span(STATUS[st].text, 'scope-badge');
      const p = paintFor(STATUS[st].hue, this.theme);
      b.style.color = p.accent;
      b.style.borderColor = p.accent;
      b.style.background = p.inner;
      r.append(b);
      rows.push(r);
    }
    this.legend.replaceChildren(...rows);
  }

  // ---------------------------------------------------------------- inspector

  /** The selected node's full detail and its connections, each one a link. */
  openInspector(node: number) {
    const ns = this.world.nodes;
    const n = ns[node];
    const parts: HTMLElement[] = [];
    const head = div('scope-insp-head');
    const kind = span(n.kind, 'scope-insp-kind');
    const close = btn('×', 'Close', () => {
      this.state.selected = -1;
      this.closeInspector();
      this.invalidate();
    });
    head.append(kind);
    const status = n.attrs.status && STATUS[n.attrs.status] ? n.attrs.status : null;
    if (status) {
      const p = paintFor(STATUS[status].hue, this.theme);
      const b = span(STATUS[status].text, 'scope-badge');
      b.style.color = p.accent;
      b.style.borderColor = p.accent;
      b.style.background = p.inner;
      head.append(b);
    }
    head.append(close);
    const title = div('scope-insp-title');
    title.textContent = n.label;
    parts.push(head, title);
    const where: number[] = [];
    for (let p = n.parent; p > 0; p = ns[p].parent) where.unshift(p);
    if (where.length) {
      const crumbs = div('scope-insp-where');
      where.forEach((p, i) => {
        if (i) crumbs.append(span('›', 'sep'));
        crumbs.append(this.nodeLink(p));
      });
      parts.push(crumbs);
    }
    if (n.signature) {
      const sig = div('scope-insp-sig');
      sig.textContent = n.signature;
      parts.push(sig);
    }
    for (const para of n.note ?? []) {
      const p = div('scope-insp-note');
      p.appendChild(renderInline(para, () => {}));
      parts.push(p);
    }
    if (this.layout.nodes[node].figH && n.style.figure) parts.push(this.figureStates(node, n.style.figure));
    const actions = div('scope-insp-actions');
    if (n.attrs.src) {
      if (this.opts.openSource) actions.append(btn(`Open ${n.attrs.src}`, 'Open source', () => this.opts.openSource!(n.attrs.src)));
      else actions.append(span(n.attrs.src, 'scope-insp-src'));
    }
    if (n.attrs.link && /^https?:/i.test(n.attrs.link)) {
      const a = document.createElement('a');
      a.href = n.attrs.link;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = 'Open link ↗';
      actions.append(a);
    }
    if (n.children.length && this.layout.nodes[node].container) actions.append(btn(`Look inside · ${n.children.length}`, 'Zoom in', () => this.flyTo(node)));
    if (actions.childElementCount) parts.push(actions);

    // connections across this node's boundary, merged by the other end
    const outs = new Map<number, string[]>();
    const ins = new Map<number, string[]>();
    for (const e of this.world.edges) {
      const fi = this.space.isAncestor(node, e.from);
      const ti = this.space.isAncestor(node, e.to);
      if (fi === ti) continue;
      const m = fi ? outs : ins;
      const other = fi ? e.to : e.from;
      const l = m.get(other) ?? [];
      if (e.label) l.push(e.label);
      m.set(other, l);
    }
    const list = (title: string, m: Map<number, string[]>, arrow: string) => {
      if (!m.size) return;
      const sec = div('scope-insp-sec');
      sec.textContent = `${title} · ${m.size}`;
      parts.push(sec);
      const ul = div('scope-insp-list');
      for (const [other, labels] of [...m].slice(0, 14)) {
        const row = div('scope-insp-conn');
        row.append(span(arrow, 'scope-insp-arrow'), this.nodeLink(other));
        const par = this.world.nodes[other].parent;
        if (par > 0 && !this.space.isAncestor(par, node)) row.append(span(`in ${this.world.nodes[par].label}`, 'scope-insp-in'));
        if (labels.length) row.append(span([...new Set(labels)].join(', '), 'scope-insp-elabel'));
        ul.append(row);
      }
      if (m.size > 14) ul.append(span(`+${m.size - 14} more`, 'scope-insp-more'));
      parts.push(ul);
    };
    list('Outgoing', outs, '→');
    list('Incoming', ins, '←');
    this.inspector.replaceChildren(...parts);
    this.inspector.scrollTop = 0;
    this.inspector.classList.add('on');
    this.hideCard();
  }

  /** What the figure shows, and buttons to see it in its other states. */
  private figureStates(node: number, figure: string): HTMLElement {
    const box = div('scope-insp-fig');
    const about = div('scope-insp-about');
    about.textContent = FIGURES[figure].about;
    const row = div('scope-insp-states');
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', 'Show it');
    const says = div('scope-insp-says');
    says.setAttribute('aria-live', 'polite');
    const states = (this.state.states ??= new Map());
    const own = this.world.nodes[node].attrs.state;
    const show = (s: FigureState) => {
      says.textContent = FIGURES[figure][s];
      for (const b of row.children) b.setAttribute('aria-pressed', String((b as HTMLElement).dataset.state === s));
    };
    for (const s of FIGURE_STATES) {
      const b = btn(s[0].toUpperCase() + s.slice(1), `Show it ${s}`, () => {
        states.set(node, s);
        this.state.live?.delete(node);
        show(s);
        this.invalidate();
      });
      b.dataset.state = s;
      row.append(b);
    }
    const now = states.get(node) ?? own;
    show(FIGURE_STATES.includes(now as FigureState) ? (now as FigureState) : 'calm');
    box.append(about, row, says);
    return box;
  }

  closeInspector() {
    this.inspector.classList.remove('on');
  }

  private nodeLink(n: number): HTMLElement {
    const b = document.createElement('button');
    b.className = 'scope-insp-link';
    b.textContent = this.world.nodes[n].label;
    b.title = this.world.nodes[n].path;
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      this.select(n);
      this.flyTo(n);
    });
    return b;
  }

  /** Text summary of what is selected, for hosts. */
  describe(node: number): string {
    const n = this.world.nodes[node];
    return `${n.label} (${n.kind}) ${n.note ? '— ' + n.note.map((p: Inline[]) => inlineText(p)).join(' ') : ''}`;
  }

  /** Stats for benchmarking. */
  stats() {
    return { drawn: this.frame?.drawn ?? 0, edges: this.frame?.edgesDrawn ?? 0, anchor: this.world.nodes[this.cam.anchor].path, z: this.cam.z };
  }

  destroy() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.mq?.removeEventListener('change', this.onScheme);
    this.el.innerHTML = '';
  }
}

function div(cls: string) {
  const d = document.createElement('div');
  d.className = cls;
  return d;
}
function span(t: string, cls: string) {
  const s = document.createElement('span');
  s.className = cls;
  s.textContent = t;
  return s;
}
function btn(t: string, title: string, f: () => void) {
  const b = document.createElement('button');
  b.textContent = t;
  b.title = title;
  b.setAttribute('aria-label', title);
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    f();
  });
  return b;
}

function edgeSample(arrow: string, color: string): SVGSVGElement {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('width', '34');
  svg.setAttribute('height', '12');
  svg.classList.add('scope-edge-sample');
  const line = document.createElementNS(NS, 'path');
  line.setAttribute('d', 'M2 6 H28');
  line.setAttribute('stroke', color);
  line.setAttribute('stroke-width', arrow === '=>' ? '3' : '1.6');
  line.setAttribute('fill', 'none');
  if (arrow === '~>') line.setAttribute('stroke-dasharray', '4 3');
  svg.append(line);
  const head = (x: number, dir: number) => {
    const h = document.createElementNS(NS, 'path');
    h.setAttribute('d', `M${x} 6 L${x - 6 * dir} 2.5 L${x - 4.4 * dir} 6 L${x - 6 * dir} 9.5 Z`);
    h.setAttribute('fill', color);
    svg.append(h);
  };
  if (arrow !== '--') head(32, 1);
  if (arrow === '<->') head(2, -1);
  return svg;
}

/** How far a pointer may move and still be a click or a tap. */
const slop = (e: PointerEvent) => (e.pointerType === 'touch' ? 9 : 4);
