import { FIGURES } from './figures.ts';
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
  queue: { hue: 'orange', shape: 'pipe', figure: 'queue' },
  actor: { hue: 'pink', shape: 'person' },
  external: { hue: 'gray', shape: 'box', border: 'dashed' },
  ui: { hue: 'cyan', shape: 'box' },
  group: { hue: 'neutral', shape: 'box', border: 'none' },
  // drawn by how they behave: see figures.ts
  cache: { hue: 'green', figure: 'cache' },
  replicas: { hue: 'green', figure: 'replicas' },
  shards: { hue: 'green', figure: 'shards' },
  balancer: { hue: 'blue', figure: 'balancer' },
  gateway: { hue: 'blue', figure: 'gateway' },
  cdn: { hue: 'blue', figure: 'cdn' },
  socket: { hue: 'blue', figure: 'socket' },
  breaker: { hue: 'violet', figure: 'breaker' },
  retry: { hue: 'violet', figure: 'retry' },
  limiter: { hue: 'violet', figure: 'limiter' },
  dedupe: { hue: 'violet', figure: 'dedupe' },
  fanout: { hue: 'teal', figure: 'fanout' },
  pool: { hue: 'teal', figure: 'pool' },
  batch: { hue: 'orange', figure: 'batch' },
  pipeline: { hue: 'teal', figure: 'pipeline' },
  saga: { hue: 'teal', figure: 'saga' },
  scheduler: { hue: 'teal', figure: 'scheduler' },
  scaler: { hue: 'teal', figure: 'scaler' },
  lock: { hue: 'violet', figure: 'lock' },
  quorum: { hue: 'violet', figure: 'quorum' },
  rollout: { hue: 'teal', figure: 'rollout' },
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
  lb: 'balancer',
  loadbalancer: 'balancer',
  websocket: 'socket',
  ratelimiter: 'limiter',
  consensus: 'quorum',
  mutex: 'lock',
  cron: 'scheduler',
  autoscaler: 'scaler',
  canary: 'rollout',
};

export const DEFAULT_STYLE: NodeStyle = {
  hue: 'slate',
  shape: 'box',
  figure: null,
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
        if (!patch.figure) s.figure = null; // a shape of your own is drawn in place of the figure
        break;
      case 'figure':
        s.figure = Object.hasOwn(FIGURES, v) ? v : null;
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
