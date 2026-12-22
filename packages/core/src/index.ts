export * from './types.ts';
export { parse, isHidden } from './parse.ts';
export { lint, COLORS } from './lint.ts';
export { parseInline, inlineText } from './inline.ts';
export { parseWorld, resolveRef, slug, indentOf } from './world.ts';
export { layoutWorld, liftPair, METRICS, type NodeLayout, type WorldLayout, type Route } from './layout.ts';
export { approxMeasure, wrap, type Measurer } from './measure.ts';
export { KINDS, KIND_ALIASES } from './kinds.ts';
export { FIGURES, FIGURE_OF_WORD, FIGURE_STATES, type FigureInfo, type FigureState } from './figures.ts';
export { expandMounts, sourceOf, type MountHost, type Expanded, type MountProblem, type MountedLine } from './mount.ts';

import type { World } from './types.ts';

/** Find a node by dotted path (exact) or by resolving a reference from the root. */
export function findNode(world: World, ref: string): number {
  const exact = world.nodes.findIndex((n) => n.path === ref);
  if (exact >= 0) return exact;
  const byId = new Map<string, number>();
  for (const n of world.nodes) if (n.idx) byId.set(n.id, byId.has(n.id) ? -1 : n.idx);
  return resolveRefExport(world, byId, ref);
}

import { resolveRef as _resolve } from './world.ts';
function resolveRefExport(world: World, byId: Map<string, number>, ref: string) {
  return _resolve(world.nodes, byId, 0, ref);
}
