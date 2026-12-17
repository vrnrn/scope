// Markdown preview script (bundled as an IIFE into dist/md-preview.js).
// Renders every ```scope fence that the markdown-it plugin turned into a `.scope-fence` placeholder.
import { ScopeDocumentView } from '@scope/view';
import { effectiveTheme, wrapFence } from './logic.ts';
import type { ThemeKind } from './protocol.ts';

type Entry = { host: HTMLElement; view: ScopeDocumentView; source: string };

let entries: Entry[] = [];

function editorTheme(): ThemeKind {
  const c = document.body.classList;
  return c.contains('vscode-light') || c.contains('vscode-high-contrast-light') ? 'light' : 'dark';
}

function applyTheme(e: Entry) {
  e.host.dataset.theme = effectiveTheme(e.view.doc.meta, editorTheme());
  e.view.refreshTheme();
}

/**
 * The preview replaces changed DOM on every edit. Fences are matched to the previous render by
 * position, and their viewers are moved over and updated, so cameras survive typing.
 */
function render() {
  const fences = [...document.querySelectorAll<HTMLElement>('.scope-fence')];
  const used = new Set<Entry>();
  const next = fences.map((fence, i): Entry => {
    const source = wrapFence(fence.querySelector(':scope > pre')?.textContent ?? '');
    const old = entries[i];
    const prev =
      entries.find((e) => fence.contains(e.host)) ?? (old && !old.host.isConnected && !used.has(old) ? old : undefined);
    fence.dataset.rendered = '';
    if (prev) {
      used.add(prev);
      if (!fence.contains(prev.host)) fence.append(prev.host);
      if (prev.source !== source) {
        prev.view.update(source);
        prev.source = source;
      }
      applyTheme(prev);
      return prev;
    }
    const host = document.createElement('div');
    host.dataset.theme = editorTheme();
    fence.append(host);
    const entry = { host, source, view: new ScopeDocumentView(host, source, { className: 'scope-vscode', deepLinks: false }) };
    applyTheme(entry);
    return entry;
  });
  for (const e of entries) if (!used.has(e)) e.view.destroy();
  entries = next;
}

window.addEventListener('vscode.markdown.updateContent', render);
new MutationObserver(() => entries.forEach(applyTheme)).observe(document.body, { attributes: true, attributeFilter: ['class'] });
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', render);
else render();
