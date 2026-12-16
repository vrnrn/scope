import type { NodeStyle } from './types.ts';

export type KindDef = Partial<NodeStyle>;

export const KINDS: Record<string, KindDef> = {
  box: { hue: 'slate', shape: 'box' },
  system: { hue: 'indigo', shape: 'box' },
  service: { hue: 'blue', shape: 'box' },
  agent: { hue: 'violet', shape: 'hex' },
  module: { hue: 'teal', shape: 'box' },
  file: { hue: 'slate', shape: 'note' },
  class: { hue: 'amber', shape: 'box' },
  fn: { hue: 'neutral', shape: 'round', mono: true },
  store: { hue: 'green', shape: 'cylinder' },
  queue: { hue: 'orange', shape: 'pipe' },
  actor: { hue: 'pink', shape: 'person' },
  external: { hue: 'gray', shape: 'box', border: 'dashed' },
  ui: { hue: 'cyan', shape: 'box' },
  group: { hue: 'neutral', shape: 'box', border: 'none' },
};

export const KIND_ALIASES: Record<string, string> = {
  svc: 'service',
  server: 'service',
  mod: 'module',
  package: 'module',
  pkg: 'module',
  type: 'class',
  struct: 'class',
  function: 'fn',
  method: 'fn',
  func: 'fn',
  db: 'store',
  database: 'store',
  topic: 'queue',
  stream: 'queue',
  person: 'actor',
  ext: 'external',
  app: 'ui',
  client: 'ui',
};

export const DEFAULT_STYLE: NodeStyle = {
  hue: 'slate',
  shape: 'box',
  layout: null,
  dir: null,
  open: false,
  mono: false,
  border: 'solid',
};

export function applyStyle(base: NodeStyle, patch: Record<string, string | boolean | undefined> | KindDef): NodeStyle {
  const s = { ...base };
  for (const [k, raw] of Object.entries(patch)) {
    if (raw === undefined) continue;
    const v = String(raw);
    switch (k) {
      case 'hue':
      case 'color':
        s.hue = v;
        break;
      case 'shape':
        s.shape = v;
        break;
      case 'layout':
        s.layout = v;
        break;
      case 'dir':
        s.dir = v === 'right' || v === 'down' ? v : s.dir;
        break;
      case 'open':
        s.open = v === 'true';
        break;
      case 'mono':
        s.mono = v === 'true';
        break;
      case 'border':
        s.border = v === 'dashed' || v === 'none' ? v : 'solid';
        break;
    }
  }
  return s;
}
