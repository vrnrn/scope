// Runs before first paint: the theme the reader picked, shared with the docs (same storage key as `scope build`).
try {
  const t = localStorage.getItem('scope-theme');
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
} catch {
  // storage blocked: follow the system
}
