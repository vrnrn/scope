import { parse } from '@scope/core';
import { ScopeDocumentView } from './document.ts';
import { WorldViewer } from './viewer.ts';
import { injectStyles } from './styles.ts';

/**
 * <scope-view src="arch.scope"></scope-view>
 * <scope-view world="platform"><script type="text/scope"> ... </script></scope-view>
 *
 * Attributes: src, theme (light|dark|auto), world (render only that world, full-bleed),
 * focus (with world: the dotted path of the node the home view frames).
 */
export class ScopeViewElement extends HTMLElement {
  static observedAttributes = ['src', 'theme', 'world', 'focus'];
  private shadow: ShadowRoot;
  private docView: ScopeDocumentView | null = null;
  private worldView: WorldViewer | null = null;
  private _source = '';
  private mount: HTMLElement;

  constructor() {
    super();
    this.shadow = this.attachShadow({ mode: 'open' });
    injectStyles(this.shadow);
    const style = document.createElement('style');
    style.textContent = ':host{display:block;position:relative} .scope-solo{width:100%;height:100%;min-height:inherit}';
    this.shadow.appendChild(style);
    this.mount = document.createElement('div');
    this.mount.style.height = '100%';
    this.shadow.appendChild(this.mount);
  }

  get source() {
    return this._source;
  }
  set source(v: string) {
    this._source = v;
    this.render();
  }

  connectedCallback() {
    if (!this._source) {
      const script = this.querySelector('script[type="text/scope"]');
      const text = script ? script.textContent ?? '' : this.getAttribute('src') ? '' : this.textContent ?? '';
      if (text.trim()) this._source = dedent(text);
    }
    if (this.getAttribute('src') && !this._source) this.load(this.getAttribute('src')!);
    else this.render();
  }

  attributeChangedCallback(name: string, old: string | null, v: string | null) {
    if (old === v || !this.isConnected) return;
    if (name === 'src' && v) this.load(v);
    else this.render(true);
  }

  private async load(url: string) {
    try {
      const r = await fetch(url);
      this._source = await r.text();
      this.render(true);
    } catch (e) {
      this.mount.textContent = `Could not load ${url}: ${e}`;
    }
  }

  private render(rebuild = false) {
    const theme = (this.getAttribute('theme') as 'light' | 'dark' | 'auto' | null) ?? 'auto';
    const worldId = this.getAttribute('world');
    if (theme !== 'auto') this.mount.dataset.theme = theme;
    else delete this.mount.dataset.theme;
    if (worldId !== null) {
      const doc = parse(this._source);
      const w = doc.worlds.find((x) => x.id === worldId) ?? doc.worlds[0];
      if (!w) return;
      const focus = this.getAttribute('focus') ?? undefined;
      if (this.worldView && !rebuild) {
        this.worldView.setWorld(w);
        return;
      }
      this.docView?.destroy();
      this.docView = null;
      this.worldView?.destroy();
      const host = document.createElement('div');
      host.className = 'scope-solo';
      this.mount.replaceChildren(host);
      this.worldView = new WorldViewer(host, w, { theme, wheel: 'capture', home: focus });
      return;
    }
    if (this.docView && !rebuild) {
      this.docView.update(this._source);
      return;
    }
    this.worldView?.destroy();
    this.worldView = null;
    this.docView?.destroy();
    this.mount.replaceChildren();
    this.docView = new ScopeDocumentView(this.mount, this._source, { theme });
  }
}

function dedent(s: string): string {
  const lines = s.replace(/^\n+/, '').replace(/\s+$/, '').split('\n');
  const ind = Math.min(...lines.filter((l) => l.trim()).map((l) => /^\s*/.exec(l)![0].length));
  return lines.map((l) => l.slice(ind)).join('\n');
}

export function defineElement(name = 'scope-view') {
  if (!customElements.get(name)) customElements.define(name, class extends ScopeViewElement {});
}
