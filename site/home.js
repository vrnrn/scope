// The landing page: a dive through Scope's own source driven by scrolling, the live editor, a rendered document,
// the theme switch and copy buttons. Uses only the public library API (window.Scope), the same build the docs use.
(() => {
  const root = document.documentElement;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const viewers = [];

  // ------------------------------------------------------------ theme: auto → light → dark, shared with the docs

  const themeButton = document.querySelector('.theme');
  const label = { auto: 'follows the system', light: 'light', dark: 'dark' };
  const showTheme = () => {
    const mode = root.dataset.theme === 'light' || root.dataset.theme === 'dark' ? root.dataset.theme : 'auto';
    if (themeButton) {
      themeButton.dataset.mode = mode;
      themeButton.setAttribute('aria-label', `Colour theme: ${label[mode]}`);
    }
    const page = document.getElementById('page');
    if (page) {
      if (mode === 'auto') delete page.dataset.theme;
      else page.dataset.theme = mode;
    }
    for (const v of viewers) v.setTheme('auto');
  };
  themeButton?.addEventListener('click', () => {
    const order = ['auto', 'light', 'dark'];
    const next = order[(order.indexOf(themeButton.dataset.mode || 'auto') + 1) % order.length];
    if (next === 'auto') delete root.dataset.theme;
    else root.dataset.theme = next;
    try {
      if (next === 'auto') localStorage.removeItem('scope-theme');
      else localStorage.setItem('scope-theme', next);
    } catch {
      // private mode: the choice lasts for this page only
    }
    showTheme();
  });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', showTheme);
  showTheme();

  // ------------------------------------------------------------ chrome

  const bar = document.querySelector('.bar');
  const onScroll = () => bar?.classList.toggle('scrolled', scrollY > 8);
  addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  for (const pre of document.querySelectorAll('pre.cmd')) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'text-button copy';
    button.textContent = 'Copy';
    button.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(pre.querySelector('code').textContent);
        button.textContent = 'Copied';
      } catch {
        button.textContent = 'Select and copy';
      }
      setTimeout(() => (button.textContent = 'Copy'), 1600);
    });
    pre.appendChild(button);
  }

  if (!window.Scope) return;
  Scope.injectStyles(document);
  // Map colours: land in greens, built-up areas in yellow and orange, water in blue.
  Object.assign(Scope.HUES, {
    indigo: '#8fb87a', // system
    blue: '#6fae93', // service
    teal: '#6fae93', // module
    cyan: '#8fb87a', // ui
    slate: '#dcb23c', // file, box
    amber: '#e2843f', // class
    violet: '#e2843f', // agent
    neutral: '#7d97a6', // fn
    gray: '#93a5b0', // external
    green: '#4d9ed2', // store
    orange: '#dcb23c', // queue
    pink: '#e2664f', // actor
  });
  Object.assign(Scope.FIGURE_HUES, { request: '#2b7fb8', waiting: '#dda422', done: '#5f9e4a', lost: '#d9503a' });

  // ------------------------------------------------------------ the dive: scroll position is the camera

  const dive = document.getElementById('dive');
  const mapEl = document.getElementById('map');
  const intro = document.getElementById('intro');
  const where = document.getElementById('where');
  const stops = [...where.querySelectorAll('li')];

  fetch('/worlds/scope.scope')
    .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`scope.scope: ${r.status}`))))
    .then((source) => startDive(Scope.parse(source).worlds[0]))
    .catch((error) => {
      root.dataset.nomap = '';
      console.error(error);
    });

  function startDive(world) {
    const viewer = new Scope.WorldViewer(mapEl, world, { theme: 'auto', wheel: 'gentle', controls: false });
    viewers.push(viewer);
    mapEl.tabIndex = -1;
    const nodes = stops.map((li) => world.nodes.findIndex((n) => n.path === li.dataset.path));
    const { space } = viewer;

    /** A camera, in the frame of node n's parent, that fits n into a rectangle of the viewport. */
    const frame = (n, rect, cover = false) => {
      const box = space.layout.nodes[n];
      const kx = rect.w / box.w;
      const z = cover ? kx : Math.min(kx, rect.h / box.h, box.container ? Infinity : 3.4);
      const top = cover ? rect.y : rect.y + (rect.h - box.h * z) / 2;
      const left = rect.x + (rect.w - box.w * z) / 2;
      return {
        anchor: world.nodes[n].parent,
        cx: box.x + (space.vw / 2 - left) / z,
        cy: box.y + (space.vh / 2 - top) / z,
        z,
      };
    };

    let cams = [];
    const measure = () => {
      const { vw, vh } = space;
      const bar = 72;
      const panel = where.getBoundingClientRect();
      const wide = vw > 860;
      const gap = wide ? 40 : 16;
      const rect = wide
        ? { x: panel.width + gap * 2, y: bar + 16, w: vw - panel.width - gap * 3, h: vh - bar - 16 - gap }
        : { x: gap, y: bar, w: vw - gap * 2, h: vh - bar - panel.height - gap * 2 };
      const below = intro.offsetTop + intro.offsetHeight + (wide ? 44 : 28);
      // Before any scrolling the map lies under the headline and runs off the bottom of the screen.
      const first = frame(nodes[0], { x: gap, y: below, w: vw - gap * 2, h: vh }, true);
      cams = [first, ...nodes.map((n) => frame(n, rect))];
    };

    // Between two stops the camera zooms about the one point that is still in both views, so nothing swings.
    const between = (a, b, t) => {
      const top = space.lca(a.anchor, b.anchor);
      const p = space.liftCamera(a, top);
      const q = space.liftCamera(b, top);
      const wp = 1 / p.z;
      const wq = 1 / q.z;
      const w = wp * (wq / wp) ** t;
      const k = Math.abs(wq - wp) < 1e-9 * wp ? t : (w - wp) / (wq - wp);
      return { anchor: top, cx: p.cx + (q.cx - p.cx) * k, cy: p.cy + (q.cy - p.cy) * k, z: 1 / w };
    };

    // The part of each scroll step in which the camera moves. The rest holds still, so there is time to read.
    const HOLD = 0.34;
    const ease = (t) => t * t * (3 - 2 * t);
    let current = -2;
    const place = () => {
      const travel = dive.offsetHeight - innerHeight;
      const at = Math.max(0, Math.min(1, -dive.getBoundingClientRect().top / travel)) * (cams.length - 0.5);
      let i = Math.min(cams.length - 1, Math.floor(at));
      let t = i === cams.length - 1 ? 0 : ease(Math.min(1, (at - i) / (1 - HOLD)));
      if (reduced.matches) {
        i = Math.min(cams.length - 1, i + (t > 0.5 ? 1 : 0));
        t = 0;
      }
      viewer.cam = space.reroot(t ? between(cams[i], cams[i + 1], t) : { ...cams[i] });
      viewer.invalidate();
      const gone = i > 0 ? 1 : Math.min(1, t * 2.2);
      intro.style.opacity = String(1 - gone);
      intro.style.visibility = gone === 1 ? 'hidden' : 'visible';
      const stop = i + (t > 0.55 ? 1 : 0) - 1;
      if (stop !== current) {
        current = stop;
        where.classList.toggle('on', stop >= 0);
        stops.forEach((li, k) => {
          li.classList.toggle('seen', k <= stop);
          li.classList.toggle('here', k === stop);
          li.querySelector('button').toggleAttribute('aria-current', k === stop);
        });
      }
    };

    stops.forEach((li, k) =>
      li.querySelector('button').addEventListener('click', () => {
        const travel = dive.offsetHeight - innerHeight;
        const y = dive.offsetTop + (travel * (k + 0.85)) / (cams.length - 0.5);
        scrollTo({ top: y, behavior: reduced.matches ? 'auto' : 'smooth' });
      }),
    );

    const again = () => {
      measure();
      place();
    };
    addEventListener('scroll', place, { passive: true });
    // The viewer sizes itself first; two frames later its viewport is right.
    new ResizeObserver(() => requestAnimationFrame(() => requestAnimationFrame(again))).observe(mapEl);
    reduced.addEventListener('change', place);
    root.dataset.ready = ''; // gives the dive its full height, which the camera is read from
    again();
  }

  // ------------------------------------------------------------ concepts: one switch for the state of all of them

  const gallery = document.getElementById('gallery');
  const states = [...document.querySelectorAll('#states button')];
  const CONCEPTS = [
    ['queue', 'Jobs'], ['topic', 'Order placed'], ['cache', 'Sessions'], ['balancer', 'Web servers'],
    ['breaker', 'Card payments'], ['retry', 'Webhooks'], ['limiter', 'Per customer'], ['shards', 'Customers'],
    ['pool', 'Connections'], ['saga', 'Book a trip'], ['quorum', 'Cluster state'], ['rollout', 'New checkout'],
  ];
  let shown = null;
  const show = (state) => {
    for (const b of states) b.setAttribute('aria-pressed', String(b.dataset.state === state));
    const lines = CONCEPTS.map(([kind, label]) => `${kind} ${kind}1 "${label}" {state: ${state}}`);
    const world = Scope.parse(`::: Concepts {id: concepts, layout: grid}\n${lines.join('\n')}\n:::`).worlds[0];
    if (shown) shown.setWorld(world);
    else {
      shown = new Scope.WorldViewer(gallery, world, { theme: 'auto', wheel: 'gentle' });
      viewers.push(shown);
    }
  };
  for (const b of states) b.addEventListener('click', () => show(b.dataset.state));
  new IntersectionObserver((entries, io) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    io.disconnect();
    if (!shown) show('calm');
  }, { rootMargin: '400px 0px' }).observe(gallery);

  // ------------------------------------------------------------ a document, as a reader sees it

  const page = document.getElementById('page');
  new IntersectionObserver((entries, io) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    io.disconnect();
    fetch('/worlds/keystroke.scope')
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`keystroke.scope: ${r.status}`))))
      .then((text) => {
        const doc = Scope.render(page, text, { theme: 'auto', deepLinks: false, linkFor: null });
        viewers.push({ setTheme: () => doc.refreshTheme() });
      })
      .catch((error) => {
        page.textContent = 'The example document could not load. Reload the page to try again.';
        console.error(error);
      });
  }, { rootMargin: '600px 0px' }).observe(page);

  // ------------------------------------------------------------ the format, live

  const source = document.getElementById('source');
  const preview = document.getElementById('preview');
  const problems = document.getElementById('problems');
  const original = source.value;
  let editor = null;

  const report = (doc) => {
    const seen = new Set();
    const list = [...doc.diagnostics, ...doc.worlds.flatMap((w) => w.diagnostics)].filter((d) => {
      const k = `${d.line}:${d.message}`;
      return seen.has(k) ? false : (seen.add(k), true);
    });
    if (!doc.worlds.length) list.unshift({ line: 1, message: 'Write a world between ::: fences.', severity: 'error' });
    problems.classList.toggle('bad', list.length > 0);
    problems.textContent = list.length
      ? list.slice(0, 3).map((d) => `line ${d.line}: ${d.message}`).join('\n')
      : 'No problems.';
  };

  const refresh = () => {
    const doc = Scope.parse(source.value);
    report(doc);
    const world = doc.worlds[0];
    if (!world) return;
    if (editor) editor.setWorld(world);
    else {
      editor = new Scope.WorldViewer(preview, world, { theme: 'auto', wheel: 'gentle' });
      viewers.push(editor);
    }
  };

  let typing = 0;
  source.addEventListener('input', () => {
    clearTimeout(typing);
    typing = setTimeout(refresh, 140);
  });
  // Two-space indentation with Tab, since indentation is containment. Shift+Tab outdents; Esc then Tab leaves.
  let escaped = false;
  source.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') escaped = true;
    if (e.key !== 'Tab' || escaped || e.altKey || e.ctrlKey || e.metaKey) {
      if (e.key !== 'Escape') escaped = false;
      return;
    }
    e.preventDefault();
    const { selectionStart: a, value } = source;
    const lineStart = value.lastIndexOf('\n', a - 1) + 1;
    if (e.shiftKey) {
      const n = value.startsWith('  ', lineStart) ? 2 : value.startsWith(' ', lineStart) ? 1 : 0;
      source.setRangeText('', lineStart, lineStart + n, 'end');
      source.setSelectionRange(Math.max(lineStart, a - n), Math.max(lineStart, a - n));
    } else source.setRangeText('  ', a, source.selectionEnd, 'end');
    source.dispatchEvent(new Event('input'));
  });
  document.getElementById('reset-source').addEventListener('click', () => {
    source.value = original;
    refresh();
    editor?.fit();
  });

  // Build the second viewer only when the reader gets near it.
  new IntersectionObserver((entries, io) => {
    if (entries.some((e) => e.isIntersecting)) {
      io.disconnect();
      refresh();
    }
  }, { rootMargin: '400px 0px' }).observe(preview);
})();
