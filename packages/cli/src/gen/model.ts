// What the language extractors produce: a language-neutral outline of one source file.

export type Lang = 'typescript' | 'javascript' | 'python' | 'go' | 'rust' | (string & {});

export type SymKind = 'fn' | 'class' | 'type';

export type Sym = {
  name: string;
  kind: SymKind;
  /** `(a: T, b: U): R` — functions only. */
  signature: string | null;
  /** First sentence or two of the doc comment. */
  doc: string | null;
  /** Exported / public: kept first when a file has more symbols than the cap. */
  exported: boolean;
  line: number;
  /** Methods of a class / type. */
  children: Sym[];
  /** Names this function calls: `foo` = a top-level function, `#foo` = a method of the same class. */
  calls: string[];
};

export type Import = {
  /** Module specifier as written: `./a`, `@scope/core`, `..pkg.mod`, `crate::a::b`, `example.com/x/y`. */
  spec: string;
  /** Imported names, for languages where they may be submodules (`from pkg import mod`). */
  names?: string[];
  dynamic?: boolean;
};

export type FileOutline = {
  /** Repo-relative path with forward slashes. */
  path: string;
  lang: Lang;
  doc: string | null;
  symbols: Sym[];
  imports: Import[];
};

export function sym(name: string, kind: SymKind, line: number, init: Partial<Sym> = {}): Sym {
  return { name, kind, signature: null, doc: null, exported: false, line, children: [], calls: [], ...init };
}
