// Python, Go and Rust outline extraction with tree-sitter (prebuilt wasm grammars, works offline).
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { Language, Node, Parser } from '@vscode/tree-sitter-wasm';
import { sym, type FileOutline, type Import, type Sym } from './model.ts';
import { abbrevReturn, abbrevType, formatParams, summarize, type Param } from './text.ts';

type TreeSitter = typeof import('@vscode/tree-sitter-wasm');
export type TsLang = 'python' | 'go' | 'rust';
export const TREE_SITTER_EXTS: Record<string, TsLang> = { '.py': 'python', '.pyi': 'python', '.go': 'go', '.rs': 'rust' };

const parsers = new Map<TsLang, Promise<Parser>>();

function parserFor(lang: TsLang): Promise<Parser> {
  let p = parsers.get(lang);
  if (!p) {
    p = (async () => {
      const require = createRequire(import.meta.url);
      const entry = require.resolve('@vscode/tree-sitter-wasm');
      const lib = require(entry) as TreeSitter;
      const wasmDir = dirname(entry);
      await lib.Parser.init({ locateFile: (f: string) => join(wasmDir, f) });
      const language: Language = await lib.Language.load(join(wasmDir, `tree-sitter-${lang}.wasm`));
      return new lib.Parser().setLanguage(language);
    })();
    parsers.set(lang, p);
  }
  return p;
}

export async function extractTreeSitter(path: string, text: string, lang: TsLang): Promise<FileOutline> {
  const parser = await parserFor(lang);
  const tree = parser.parse(text);
  if (!tree) return { path, lang, doc: null, symbols: [], imports: [] };
  try {
    const out: FileOutline = { path, lang, doc: null, symbols: [], imports: [] };
    if (lang === 'python') python(tree.rootNode, out);
    else if (lang === 'go') go(tree.rootNode, out);
    else rust(tree.rootNode, out);
    return out;
  } finally {
    tree.delete();
  }
}

const kids = (n: Node | null | undefined): Node[] => (n ? (n.namedChildren.filter(Boolean) as Node[]) : []);
const field = (n: Node, f: string) => n.childForFieldName(f);
const line = (n: Node) => n.startPosition.row + 1;

/** Comment lines directly above `n` (contiguous rows), skipping attribute/decorator siblings. */
function commentsAbove(n: Node, isComment: (c: Node) => boolean, skip: (c: Node) => boolean = () => false): string[] {
  const out: string[] = [];
  let row = n.startPosition.row;
  for (let p = n.previousSibling; p; p = p.previousSibling) {
    if (p.endPosition.row < row - 1) break;
    if (skip(p)) {
      row = p.startPosition.row;
      continue;
    }
    if (!isComment(p)) break;
    out.unshift(p.text);
    row = p.startPosition.row;
  }
  return out;
}

function callNames(body: Node | null, self: (fn: Node) => string | null): string[] {
  if (!body) return [];
  const out = new Set<string>();
  for (const c of body.descendantsOfType(['call', 'call_expression'])) {
    const fn = c && field(c, 'function');
    if (!fn) continue;
    if (fn.type === 'identifier') out.add(fn.text);
    else {
      const m = self(fn);
      if (m) out.add('#' + m);
    }
  }
  return [...out];
}

// ---------------------------------------------------------------- Python

function pyString(n: Node): string | null {
  if (n.type !== 'expression_statement') return null;
  const s = n.firstNamedChild;
  if (!s || s.type !== 'string') return null;
  return kids(s)
    .filter((c) => c.type === 'string_content')
    .map((c) => c.text)
    .join('');
}

function pyDocstring(body: Node | null): string | null {
  const first = kids(body)[0];
  return first ? summarize(dedent(pyString(first) ?? '')) : null;
}

function dedent(s: string): string {
  const lines = s.split('\n');
  const rest = lines.slice(1).filter((l) => l.trim());
  const min = Math.min(...rest.map((l) => /^\s*/.exec(l)![0].length));
  return [lines[0], ...lines.slice(1).map((l) => l.slice(Number.isFinite(min) ? min : 0))].join('\n');
}

function pyParams(n: Node | null, isMethod: boolean): Param[] {
  const out: Param[] = [];
  for (const p of kids(n)) {
    let name: string | null = null;
    let type: string | null = null;
    let optional = false;
    switch (p.type) {
      case 'identifier':
        name = p.text;
        break;
      case 'typed_parameter': {
        const id = kids(p).find((c) => c.type !== 'type');
        name = id?.text ?? null;
        type = field(p, 'type')?.text ?? null;
        break;
      }
      case 'default_parameter':
      case 'typed_default_parameter':
        name = field(p, 'name')?.text ?? null;
        type = field(p, 'type')?.text ?? null;
        optional = true;
        break;
      case 'list_splat_pattern':
      case 'dictionary_splat_pattern':
        name = p.text;
        break;
      case 'keyword_separator':
        name = '*';
        break;
      default:
        continue;
    }
    if (name) out.push({ name, type, optional });
  }
  if (isMethod && out.length && (out[0].name === 'self' || out[0].name === 'cls')) out.shift();
  return out;
}

function python(root: Node, out: FileOutline) {
  const top = kids(root);
  if (top[0]) out.doc = summarize(dedent(pyString(top[0]) ?? '')) || null;
  let all: Set<string> | null = null;
  const selfCall = (fn: Node) => {
    if (fn.type !== 'attribute') return null;
    const obj = field(fn, 'object')?.text;
    return obj === 'self' || obj === 'cls' ? (field(fn, 'attribute')?.text ?? null) : null;
  };
  const def = (n: Node, isMethod: boolean, publicCtx: boolean): Sym | null => {
    const name = field(n, 'name')?.text;
    if (!name) return null;
    const ret = field(n, 'return_type');
    const body = field(n, 'body');
    return sym(name, 'fn', line(n), {
      signature: formatParams(pyParams(field(n, 'parameters'), isMethod)) + (ret ? `: ${abbrevReturn(ret.text)}` : ''),
      doc: pyDocstring(body),
      exported: publicCtx && (!name.startsWith('_') || name === '__init__' || name === '__call__'),
      calls: callNames(body, selfCall),
    });
  };
  const unwrapDecorated = (n: Node) => (n.type === 'decorated_definition' ? field(n, 'definition') : n);

  for (const raw of top) {
    if (raw.type === 'expression_statement') {
      const a = raw.firstNamedChild;
      if (a?.type === 'assignment' && field(a, 'left')?.text === '__all__') {
        all = new Set(kids(field(a, 'right')).filter((c) => c.type === 'string').map((c) => c.text.slice(1, -1)));
      }
      continue;
    }
    if (raw.type === 'import_statement') {
      for (const c of kids(raw)) {
        const name = c.type === 'aliased_import' ? field(c, 'name')?.text : c.type === 'dotted_name' ? c.text : null;
        if (name) out.imports.push({ spec: name });
      }
      continue;
    }
    if (raw.type === 'import_from_statement') {
      const mod = field(raw, 'module_name')?.text;
      if (!mod) continue;
      const names = raw
        .childrenForFieldName('name')
        .map((c) => (c?.type === 'aliased_import' ? field(c, 'name')?.text : c?.text))
        .filter((s): s is string => !!s);
      out.imports.push({ spec: mod, names });
      continue;
    }
    const n = unwrapDecorated(raw);
    if (!n) continue;
    if (n.type === 'function_definition') {
      const s = def(n, false, true);
      if (s) out.symbols.push(s);
    } else if (n.type === 'class_definition') {
      const name = field(n, 'name')?.text;
      if (!name) continue;
      const body = field(n, 'body');
      const pub = !name.startsWith('_');
      const c = sym(name, 'class', line(n), { doc: pyDocstring(body), exported: pub });
      for (const m of kids(body)) {
        const f = unwrapDecorated(m);
        if (f?.type !== 'function_definition') continue;
        const s = def(f, true, pub);
        if (s) c.children.push(s);
      }
      out.symbols.push(c);
    }
  }
  if (all) for (const s of out.symbols) s.exported = all.has(s.name);
}

// ---------------------------------------------------------------- Go

const goDoc = (n: Node) =>
  summarize(
    commentsAbove(n, (c) => c.type === 'comment')
      .map((t) => t.replace(/^\/\/\s?/, '').replace(/^\/\*|\*\/$/g, ''))
      .join('\n'),
  );

function goParams(list: Node | null): Param[] {
  const out: Param[] = [];
  for (const p of kids(list)) {
    if (p.type !== 'parameter_declaration' && p.type !== 'variadic_parameter_declaration') continue;
    const type = field(p, 'type')?.text ?? null;
    const names = p.childrenForFieldName('name').filter(Boolean) as Node[];
    const variadic = p.type === 'variadic_parameter_declaration' ? '...' : '';
    if (!names.length) out.push({ name: variadic + abbrevType(type ?? '_', 24), type: null });
    names.forEach((nm, i) => out.push({ name: nm.text, type: i === names.length - 1 && type ? variadic + type : null }));
  }
  return out;
}

function goResult(n: Node | null): string {
  if (!n) return '';
  if (n.type !== 'parameter_list') return `: ${abbrevReturn(n.text)}`;
  const parts = goParams(n).map((p) => (p.type ? `${p.name} ${abbrevType(p.type, 20)}` : p.name));
  return `: (${parts.join(', ')})`.replace(/[{}#@"]/g, '');
}

const goSignature = (n: Node) =>
  formatParams(goParams(field(n, 'parameters')).map((p) => ({ name: p.type ? `${p.name} ${abbrevType(p.type, 24)}` : p.name, type: null }))) +
  goResult(field(n, 'result'));

const goExported = (name: string) => /^\p{Lu}/u.test(name);

function goReceiver(n: Node): { type: string; name: string | null } | null {
  const p = kids(field(n, 'receiver')).find((c) => c.type === 'parameter_declaration');
  if (!p) return null;
  let t = field(p, 'type');
  while (t && (t.type === 'pointer_type' || t.type === 'generic_type' || t.type === 'parenthesized_type'))
    t = t.type === 'generic_type' ? field(t, 'type') : kids(t)[0] ?? null;
  return t ? { type: t.text, name: field(p, 'name')?.text ?? null } : null;
}

function go(root: Node, out: FileOutline) {
  const top = kids(root);
  const pkg = top.find((c) => c.type === 'package_clause');
  if (pkg) out.doc = goDoc(pkg);
  const types = new Map<string, Sym>();
  const typeSym = (name: string, at: Node) => {
    let s = types.get(name);
    if (!s) {
      s = sym(name, 'class', line(at), { exported: goExported(name) });
      types.set(name, s);
      out.symbols.push(s);
    }
    return s;
  };
  for (const n of top) {
    if (n.type === 'import_declaration') {
      for (const spec of n.descendantsOfType('import_spec')) {
        const p = spec && field(spec, 'path');
        if (p) out.imports.push({ spec: p.text.replace(/^["`]|["`]$/g, '') });
      }
    } else if (n.type === 'function_declaration') {
      const name = field(n, 'name')?.text;
      if (!name) continue;
      out.symbols.push(
        sym(name, 'fn', line(n), {
          signature: goSignature(n),
          doc: goDoc(n),
          exported: goExported(name),
          calls: callNames(field(n, 'body'), () => null),
        }),
      );
    } else if (n.type === 'method_declaration') {
      const name = field(n, 'name')?.text;
      const recv = goReceiver(n);
      if (!name || !recv) continue;
      const selfCall = (fn: Node) =>
        fn.type === 'selector_expression' && recv.name && field(fn, 'operand')?.text === recv.name ? (field(fn, 'field')?.text ?? null) : null;
      typeSym(recv.type, n).children.push(
        sym(name, 'fn', line(n), {
          signature: goSignature(n),
          doc: goDoc(n),
          exported: goExported(name) && goExported(recv.type),
          calls: callNames(field(n, 'body'), selfCall),
        }),
      );
    } else if (n.type === 'type_declaration') {
      const specs = kids(n).filter((c) => c.type === 'type_spec' || c.type === 'type_alias');
      for (const spec of specs) {
        const name = field(spec, 'name')?.text;
        if (!name) continue;
        const s = typeSym(name, spec);
        s.line = line(spec);
        s.doc = goDoc(specs.length === 1 ? n : spec) ?? goDoc(spec);
        const t = field(spec, 'type')?.type;
        if (t !== 'struct_type' && t !== 'interface_type') s.kind = 'type';
      }
    }
  }
  // A type that only exists here because of its methods is still a class.
  for (const s of types.values()) if (s.children.length) s.kind = 'class';
}

// ---------------------------------------------------------------- Rust

const rustDoc = (n: Node) =>
  summarize(
    commentsAbove(
      n,
      (c) => (c.type === 'line_comment' && c.text.startsWith('///')) || (c.type === 'block_comment' && c.text.startsWith('/**')),
      (c) => c.type === 'attribute_item',
    )
      .map((t) => t.trimEnd().replace(/^\/\/\/\s?/, '').replace(/^\/\*\*|\*\/$/g, ''))
      .join('\n'),
  );

const isTestItem = (n: Node) => {
  for (let p = n.previousNamedSibling; p && p.type === 'attribute_item'; p = p.previousNamedSibling)
    if (/^#\[(cfg\()?test\b/.test(p.text)) return true;
  return false;
};

const rustPub = (n: Node) => kids(n).some((c) => c.type === 'visibility_modifier');

function rustFn(n: Node, inTrait: boolean): Sym | null {
  const name = field(n, 'name')?.text;
  if (!name) return null;
  const params: Param[] = [];
  for (const p of kids(field(n, 'parameters'))) {
    if (p.type === 'parameter') params.push({ name: field(p, 'pattern')?.text ?? '_', type: field(p, 'type')?.text ?? null });
    else if (p.type === 'variadic_parameter') params.push({ name: '...', type: null });
  }
  const ret = field(n, 'return_type');
  const selfCall = (fn: Node) => {
    if (fn.type === 'field_expression' && field(fn, 'value')?.type === 'self') return field(fn, 'field')?.text ?? null;
    if (fn.type === 'scoped_identifier' && field(fn, 'path')?.text === 'Self') return field(fn, 'name')?.text ?? null;
    return null;
  };
  return sym(name, 'fn', line(n), {
    signature: formatParams(params) + (ret ? `: ${abbrevReturn(ret.text)}` : ''),
    doc: rustDoc(n),
    exported: inTrait || rustPub(n),
    calls: callNames(field(n, 'body'), selfCall),
  });
}

/** `crate::a::{b, c}` → spec `crate::a`, names [b, c]; `super::x::Y` → spec `super::x::Y`. */
function rustUse(arg: Node | null, out: Import[]) {
  if (!arg) return;
  if (arg.type === 'scoped_use_list') {
    const path = field(arg, 'path')?.text;
    const names = kids(field(arg, 'list')).map((c) => (c.type === 'use_as_clause' ? field(c, 'path')?.text : c.text)).filter((s): s is string => !!s && !s.includes('{'));
    if (path) out.push({ spec: path, names });
  } else if (arg.type === 'use_as_clause') {
    const p = field(arg, 'path')?.text;
    if (p) out.push({ spec: p });
  } else if (arg.type === 'scoped_identifier' || arg.type === 'identifier') {
    out.push({ spec: arg.text });
  } else if (arg.type === 'use_wildcard') {
    out.push({ spec: arg.text.replace(/::\*$/, '') });
  }
}

function rust(root: Node, out: FileOutline) {
  const top = kids(root);
  const inner = top.filter((c) => c.type === 'line_comment' && c.text.startsWith('//!'));
  if (inner.length) out.doc = summarize(inner.map((c) => c.text.trimEnd().replace(/^\/\/!\s?/, '')).join('\n'));
  const types = new Map<string, Sym>();
  const typeSym = (name: string, at: Node, kind: Sym['kind'], exported: boolean) => {
    let s = types.get(name);
    if (!s) {
      s = sym(name, kind, line(at), { exported });
      types.set(name, s);
      out.symbols.push(s);
    }
    return s;
  };
  for (const n of top) {
    if (isTestItem(n)) continue;
    switch (n.type) {
      case 'use_declaration':
        rustUse(field(n, 'argument'), out.imports);
        break;
      case 'function_item': {
        const s = rustFn(n, false);
        if (s) out.symbols.push(s);
        break;
      }
      case 'struct_item':
      case 'enum_item':
      case 'trait_item':
      case 'union_item':
      case 'type_item': {
        const name = field(n, 'name')?.text;
        if (!name) break;
        const s = typeSym(name, n, n.type === 'type_item' ? 'type' : 'class', rustPub(n));
        s.line = line(n);
        s.exported = rustPub(n);
        s.doc = rustDoc(n);
        if (n.type === 'trait_item')
          for (const m of kids(field(n, 'body')))
            if (m.type === 'function_item' || m.type === 'function_signature_item') {
              const f = rustFn(m, true);
              if (f) s.children.push(f);
            }
        break;
      }
      case 'impl_item': {
        let t = field(n, 'type');
        if (t?.type === 'generic_type') t = field(t, 'type');
        if (!t) break;
        const isTraitImpl = !!field(n, 'trait');
        const s = typeSym(t.text, n, 'class', false);
        for (const m of kids(field(n, 'body')))
          if (m.type === 'function_item') {
            const f = rustFn(m, false);
            if (!f) continue;
            if (isTraitImpl) f.exported = s.exported;
            s.children.push(f);
          }
        break;
      }
    }
  }
}
