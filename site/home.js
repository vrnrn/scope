// The landing page: the hero world with its depth gauge and gentle dive, the live format editor, the theme switch
// and copy buttons. Uses only the public library API (window.Scope), the same build the docs use.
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
    button.className = 'chip small copy';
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

  // ------------------------------------------------------------ hero

  const heroEl = document.getElementById('hero-world');
  const gauge = document.querySelector('.gauge');
  const mag = document.querySelector('.gauge-mag');
  const where = document.querySelector('.gauge-where');
  const mark = document.querySelector('.gauge-mark');
  const diveButton = document.getElementById('dive');
  const tourButton = document.getElementById('tour');
  const hint = document.getElementById('hero-hint');

  // The dive: deeper into the sync service, back out, then into the gateway. Paths are in hero.scope.
  const DIVE = [
    ['cloud.collab', 1800],
    ['cloud.collab.sync', 1800],
    ['cloud.collab.sync.merge', 2000],
    ['cloud.collab.sync.merge.integrate', 3800],
    ['', 1600],
    ['cloud.edge.gateway.auth', 2000],
    ['cloud.edge.gateway.auth.verifySession', 3800],
    ['', 3000],
  ];

  fetch('/worlds/hero.scope')
    .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`hero.scope: ${r.status}`))))
    .then((source) => {
      const world = Scope.parse(source).worlds[0];
      const viewer = new Scope.WorldViewer(heroEl, world, { theme: 'auto', wheel: 'gentle' });
      viewers.push(viewer);
      heroEl.appendChild(gauge);
      startGauge(viewer);
      startDive(viewer);
      tourButton.hidden = false;
      tourButton.addEventListener('click', () => {
        stopDive();
        viewer.startTour(0);
        heroEl.focus({ preventScroll: true });
      });
      root.dataset.ready = '';
    })
    .catch((error) => {
      heroEl.textContent = 'The live diagram could not load. ';
      console.error(error);
    });

  function startGauge(viewer) {
    const { world } = viewer;
    // Product of interior scales from the root down to a node: how much smaller it is drawn.
    const scaleOf = (n) => {
      let k = 1;
      for (; n > 0; n = world.nodes[n].parent) k *= viewer.layout.nodes[n].s;
      return k;
    };
    const deepest = Math.min(...world.nodes.map((_, i) => scaleOf(i)));
    const maxLog = Math.log(1 / deepest) + Math.log(40);
    let last = '';
    let visible = true;
    new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      if (visible) requestAnimationFrame(frame);
    }).observe(heroEl);

    function frame() {
      if (!visible) return;
      const cam = viewer.cam;
      const base = viewer.space.fitCamera(0).z;
      // cam.z is pixels per unit of the anchor's frame; one root unit holds 1/scale of those.
      const m = cam.z / scaleOf(cam.anchor) / base;
      const path = world.nodes[cam.anchor]?.path ?? '';
      const text = m < 10 ? `${m.toFixed(1)}×` : `${Math.round(m).toLocaleString('en')}×`;
      const key = `${text}|${path}`;
      if (key !== last) {
        last = key;
        mag.textContent = text;
        const depth = path ? path.split('.').length : 0;
        where.textContent = depth === 0 ? 'the whole platform' : depth === 1 ? 'one level down' : `${depth} levels down`;
        const f = Math.max(0, Math.min(1, Math.log(Math.max(m, 1)) / maxLog));
        mark.style.setProperty('--at', `${(f * (gauge.clientHeight - 144)).toFixed(1)}px`);
      }
      requestAnimationFrame(frame);
    }
  }

  let diveTimer = 0;
  let diving = false;
  function stopDive() {
    if (!diving) return;
    diving = false;
    clearTimeout(diveTimer);
    diveButton.textContent = 'Replay the dive';
  }

  function startDive(viewer) {
    const byPath = (p) => (p ? viewer.world.nodes.findIndex((n) => n.path === p) : viewer.homeNode());
    let step = 0;
    let onScreen = true;
    const next = () => {
      if (!diving) return;
      if (!onScreen || document.hidden) {
        diveTimer = setTimeout(next, 600);
        return;
      }
      const [path, dwell] = DIVE[step % DIVE.length];
      step++;
      const idx = byPath(path);
      if (idx < 0) return stopDive();
      viewer.flyTo(idx, () => {
        if (diving) diveTimer = setTimeout(next, dwell);
      });
    };
    const begin = () => {
      stopDive();
      diving = true;
      step = 0;
      diveButton.textContent = 'Stop the dive';
      diveTimer = setTimeout(next, 900);
    };
    new IntersectionObserver(([e]) => (onScreen = e.intersectionRatio > 0.35), { threshold: [0, 0.35, 1] }).observe(heroEl);
    // Any input from the reader takes over the camera for good.
    const takeOver = () => {
      stopDive();
      hint?.classList.add('gone');
    };
    for (const type of ['pointerdown', 'wheel', 'keydown', 'touchstart']) heroEl.addEventListener(type, takeOver, { passive: true });
    diveButton.hidden = false;
    diveButton.addEventListener('click', () => {
      if (diving) return stopDive();
      viewer.endTour();
      begin();
    });
    if (!reduced.matches) begin();
    else diveButton.textContent = 'Play the dive';
  }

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
      : 'No problems. Click a box, or press t in the preview for the tour.';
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
