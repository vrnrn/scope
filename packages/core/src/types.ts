// Scope core data model. Pure data: no DOM, no functions on objects.

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'strong'; c: Inline[] }
  | { t: 'em'; c: Inline[] }
  | { t: 'code'; v: string }
  | { t: 'link'; href: string; c: Inline[]; title?: string | null }
  | { t: 'ref'; world: string | null; path: string; text: string | null }
  | { t: 'strike'; c: Inline[] }
  | { t: 'image'; src: string; alt: string; title: string | null }
  /** ==highlighted== text. */
  | { t: 'mark'; c: Inline[] }
  /** A hard line break (two trailing spaces or a trailing backslash). */
  | { t: 'br' }
  /** A footnote reference `[^id]`; `n` is its 1-based number in order of first reference. */
  | { t: 'fnref'; id: string; n: number };

export type TableAlign = 'left' | 'center' | 'right' | null;

/** One footnote: its id, number and body. */
export type Footnote = { id: string; n: number; blocks: Block[]; line: number };

export type CalloutKind = 'note' | 'tip' | 'important' | 'warning' | 'danger' | 'decision';

/** One list item: its text, task state (`- [ ]` false, `- [x]` true, otherwise null) and nested blocks (sub-lists, paragraphs). */
export type ListItem = { c: Inline[]; task: boolean | null; sub: Block[] };

/** One definition-list entry: a term and its definitions. */
export type DefItem = { term: Inline[]; defs: Inline[][] };

export type Block =
  | { t: 'heading'; level: number; c: Inline[]; line: number; id: string }
  | { t: 'para'; c: Inline[]; line: number }
  | { t: 'list'; ordered: boolean; start: number; items: ListItem[]; line: number }
  | { t: 'deflist'; items: DefItem[]; line: number }
  | { t: 'quote'; blocks: Block[]; line: number }
  | { t: 'callout'; kind: CalloutKind; blocks: Block[]; line: number }
  | { t: 'code'; lang: string; title: string | null; v: string; line: number }
  | { t: 'rule'; line: number }
  /** Rows always have `head.length` cells. `align` comes from the delimiter row; `caption` from a following `Table: …` line. */
  | { t: 'table'; head: Inline[][]; rows: Inline[][][]; align: TableAlign[]; caption: Inline[] | null; line: number }
  /** A collapsible section: `+++ Summary` … `+++`. */
  | { t: 'details'; summary: Inline[]; blocks: Block[]; line: number }
  /** The document's footnotes, appended as the last block when any are referenced. */
  | { t: 'footnotes'; items: Footnote[]; line: number }
  /** A paragraph holding only an image; caption is the title, else the alt text. */
  | { t: 'figure'; src: string; alt: string; caption: Inline[]; line: number }
  /** An embedded live view of a world framed on `path` (`''` = whole world). `world` is as written; null = nearest preceding world. */
  | { t: 'view'; world: string | null; path: string; caption: string | null; attrs: Attrs; line: number }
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
  /** the concept drawn inside the box (see figures.ts); null for a plain one */
  figure: string | null;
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

/** A tour stop: a node, or an edge when `to >= 0` (the camera frames both ends and the flow is animated). */
export type TourStep = { node: number; to: number; caption: Inline[]; line: number };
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
