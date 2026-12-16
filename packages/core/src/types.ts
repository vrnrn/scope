// Scope core data model. Pure data: no DOM, no functions on objects.

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'strong'; c: Inline[] }
  | { t: 'em'; c: Inline[] }
  | { t: 'code'; v: string }
  | { t: 'link'; href: string; c: Inline[] }
  | { t: 'ref'; world: string | null; path: string; text: string | null };

export type Block =
  | { t: 'heading'; level: number; c: Inline[]; line: number; id: string }
  | { t: 'para'; c: Inline[]; line: number }
  | { t: 'list'; ordered: boolean; items: Inline[][]; line: number }
  | { t: 'quote'; c: Inline[]; line: number }
  | { t: 'code'; lang: string; v: string; line: number }
  | { t: 'rule'; line: number }
  | { t: 'table'; head: Inline[][]; rows: Inline[][][]; line: number }
  | { t: 'world'; world: World; line: number };

export type Diagnostic = { line: number; message: string; severity: 'error' | 'warning' };

export type Attrs = Record<string, string>;

export type ScopeNode = {
  /** Index into World.nodes. Root is 0. */
  idx: number;
  id: string;
  /** Dotted path from world root, e.g. "platform.gateway.auth". Root is "". */
  path: string;
  kind: string;
  label: string;
  signature: string | null;
  note: Inline[][] | null; // paragraphs
  noteText: string; // plain text of note, for measuring & search
  tags: string[];
  attrs: Attrs;
  /** Resolved style after kind/style/tag/attr cascade. */
  style: NodeStyle;
  parent: number; // -1 for root
  children: number[];
  depth: number;
  line: number;
  mount: string | null;
};

export type NodeStyle = {
  hue: string; // color token or hex
  shape: string;
  layout: string | null; // null = auto
  dir: 'down' | 'right' | null;
  open: boolean;
  mono: boolean;
  border: 'solid' | 'dashed' | 'none';
};

export type EdgeArrow = '->' | '~>' | '=>' | '--' | '<->';

export type Edge = {
  idx: number;
  from: number;
  to: number;
  arrow: EdgeArrow;
  label: string | null;
  attrs: Attrs;
  line: number;
};

export type TourStep = { node: number; caption: Inline[]; line: number };
export type Tour = { id: string; title: string; steps: TourStep[]; line: number };

export type World = {
  id: string;
  title: string;
  attrs: Attrs;
  nodes: ScopeNode[]; // nodes[0] is the root
  edges: Edge[];
  tours: Tour[];
  /** kinds declared in this world with `kind name {...}` */
  kinds: string[];
  diagnostics: Diagnostic[];
  /** Source line range (1-based, inclusive) */
  start: number;
  end: number;
};

export type ScopeDoc = {
  meta: Record<string, string>;
  blocks: Block[];
  worlds: World[];
  diagnostics: Diagnostic[];
};
