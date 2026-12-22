export { WorldViewer, type ViewerOptions } from './viewer.ts';
export { ScopeDocumentView, type DocumentOptions } from './document.ts';
export { ScopeViewElement, defineElement } from './element.ts';
export { injectStyles, CSS } from './styles.ts';
export { LIGHT, DARK, HUES, type Theme } from './theme.ts';
export { FIGURE_HUES } from './figures.ts';
export { Space, flightPath, type Camera } from './space.ts';
export * from '@scope/core';

import { ScopeDocumentView, type DocumentOptions } from './document.ts';

/** Render a .scope document into an element. */
export function render(el: HTMLElement, src: string, opts?: DocumentOptions) {
  return new ScopeDocumentView(el, src, opts);
}
