// TypeScript / JavaScript outline extraction with the TypeScript compiler API (syntax only, no type-check).
import { createRequire } from 'node:module';
import type * as TS from 'typescript';
import { sym, type FileOutline, type Import, type Sym } from './model.ts';
import { abbrevReturn, formatParams, summarize, type Param } from './text.ts';

let tsLib: typeof TS | null = null;
/** Loaded lazily: only `scope gen` needs the compiler. */
export function typescript(): typeof TS {
  return (tsLib ??= createRequire(import.meta.url)('typescript') as typeof TS);
}

export const TS_EXTS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];

export function extractTs(path: string, text: string): FileOutline {
  const ts = typescript();
  const ext = path.slice(path.lastIndexOf('.'));
  const kind =
    ext === '.tsx' ? ts.ScriptKind.TSX
    : ext === '.jsx' ? ts.ScriptKind.JSX
    : ext === '.js' || ext === '.mjs' || ext === '.cjs' ? ts.ScriptKind.JS
    : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, kind);
  const lineOf = (n: TS.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  const textOf = (n: TS.Node) => n.getText(sf);

  const symbols: Sym[] = [];
  const imports: Import[] = [];
  const exportedNames = new Set<string>();
  const isExported = (n: TS.Node) =>
    ts.canHaveModifiers(n) && !!ts.getModifiers(n)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
  const isPrivate = (n: TS.Node) =>
    (ts.canHaveModifiers(n) &&
      !!ts.getModifiers(n)?.some((m) => m.kind === ts.SyntaxKind.PrivateKeyword || m.kind === ts.SyntaxKind.ProtectedKeyword)) ||
    (!!(n as TS.NamedDeclaration).name && ts.isPrivateIdentifier((n as TS.NamedDeclaration).name!));

  const doc = (n: TS.Node) => summarize(leadingDoc(ts, text, n));

  const params = (fn: TS.SignatureDeclaration): Param[] =>
    fn.parameters
      .filter((p) => !(ts.isIdentifier(p.name) && p.name.text === 'this'))
      .map((p) => ({
        name:
          (p.dotDotDotToken ? '...' : '') +
          (ts.isIdentifier(p.name) ? p.name.text : ts.isObjectBindingPattern(p.name) ? '{…}' : '[…]'),
        type: p.type ? textOf(p.type) : null,
        optional: !!p.questionToken || !!p.initializer,
      }));
  const signature = (fn: TS.SignatureDeclaration) =>
    formatParams(params(fn)) + (fn.type ? `: ${abbrevReturn(textOf(fn.type))}` : '');

  const calls = (body: TS.Node | undefined): string[] => {
    if (!body) return [];
    const out = new Set<string>();
    const visit = (n: TS.Node) => {
      if (ts.isCallExpression(n) || ts.isNewExpression(n)) {
        const e = n.expression;
        if (ts.isIdentifier(e)) out.add(e.text);
        else if (ts.isPropertyAccessExpression(e) && e.expression.kind === ts.SyntaxKind.ThisKeyword) out.add('#' + e.name.text);
      }
      ts.forEachChild(n, visit);
    };
    visit(body);
    return [...out];
  };

  const fnSym = (name: string, fn: TS.SignatureDeclaration & { body?: TS.Node }, docNode: TS.Node, exported: boolean) =>
    sym(name, 'fn', lineOf(docNode), { signature: signature(fn), doc: doc(docNode), exported, calls: calls(fn.body) });

  const classSym = (name: string, c: TS.ClassLikeDeclaration, exported: boolean): Sym => {
    const s = sym(name, 'class', lineOf(c), { doc: doc(c), exported });
    const getters = new Set(c.members.filter(ts.isGetAccessorDeclaration).map((m) => m.name.getText(sf)));
    for (const m of c.members) {
      const mname = m.name && (ts.isIdentifier(m.name) || ts.isStringLiteral(m.name) || ts.isPrivateIdentifier(m.name)) ? m.name.text : null;
      const pub = exported && !isPrivate(m);
      if (ts.isConstructorDeclaration(m) && m.body) s.children.push(fnSym('constructor', m, m, pub));
      else if ((ts.isMethodDeclaration(m) && m.body) || ts.isGetAccessorDeclaration(m)) {
        if (mname) s.children.push(fnSym(mname, m, m, pub));
      } else if (ts.isSetAccessorDeclaration(m) && mname && !getters.has(mname)) {
        s.children.push(fnSym(mname, m, m, pub));
      } else if (ts.isPropertyDeclaration(m) && mname && m.initializer && isFnExpr(ts, m.initializer)) {
        s.children.push(fnSym(mname, m.initializer, m, pub));
      }
    }
    return s;
  };

  for (const st of sf.statements) {
    const exp = isExported(st);
    if (ts.isFunctionDeclaration(st) && st.body) {
      const name = st.name?.text ?? 'default';
      symbols.push(fnSym(name, st, st, exp));
    } else if (ts.isClassDeclaration(st)) {
      symbols.push(classSym(st.name?.text ?? 'default', st, exp));
    } else if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        if (!ts.isIdentifier(d.name) || !d.initializer) continue;
        const init = unwrap(ts, d.initializer);
        if (isFnExpr(ts, init)) symbols.push(fnSym(d.name.text, init, st, exp));
        else if (ts.isClassExpression(init)) symbols.push(classSym(d.name.text, init, exp));
      }
    } else if ((ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st) || ts.isEnumDeclaration(st)) && exp) {
      symbols.push(sym(st.name.text, 'type', lineOf(st), { doc: doc(st), exported: true }));
    } else if (ts.isExportDeclaration(st)) {
      if (st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier)) imports.push({ spec: st.moduleSpecifier.text });
      else if (st.exportClause && ts.isNamedExports(st.exportClause))
        for (const e of st.exportClause.elements) exportedNames.add((e.propertyName ?? e.name).text);
    } else if (ts.isExportAssignment(st) && ts.isIdentifier(st.expression)) {
      exportedNames.add(st.expression.text);
    } else if (ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier)) {
      imports.push({ spec: st.moduleSpecifier.text });
    } else if (ts.isImportEqualsDeclaration(st) && ts.isExternalModuleReference(st.moduleReference)) {
      const e = st.moduleReference.expression;
      if (ts.isStringLiteral(e)) imports.push({ spec: e.text });
    } else if (ts.isExpressionStatement(st)) {
      commonJsExports(ts, st.expression, exportedNames, (name, fn) => symbols.push(fnSym(name, fn, st, true)));
    }
  }
  for (const s of symbols) {
    if (!exportedNames.has(s.name)) continue;
    s.exported = true;
    for (const m of s.children) m.exported = m.exported || m.name !== 'constructor';
  }

  // require('x') and import('x') anywhere in the file
  const visit = (n: TS.Node) => {
    if (ts.isCallExpression(n) && n.arguments.length === 1 && ts.isStringLiteralLike(n.arguments[0])) {
      const spec = n.arguments[0].text;
      if (n.expression.kind === ts.SyntaxKind.ImportKeyword) imports.push({ spec, dynamic: true });
      else if (ts.isIdentifier(n.expression) && n.expression.text === 'require') imports.push({ spec });
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);

  return {
    path,
    lang: kind === ts.ScriptKind.JS || kind === ts.ScriptKind.JSX ? 'javascript' : 'typescript',
    doc: fileDoc(ts, text, sf),
    symbols,
    imports,
  };
}

function isFnExpr(ts: typeof TS, n: TS.Node): n is TS.ArrowFunction | TS.FunctionExpression {
  return ts.isArrowFunction(n) || ts.isFunctionExpression(n);
}

/** `x as T`, `(x)`, `x satisfies T` → x */
function unwrap(ts: typeof TS, n: TS.Expression): TS.Expression {
  while (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isSatisfiesExpression(n)) n = n.expression;
  return n;
}

/** `module.exports = { a, b }`, `exports.x = function () {}`, `module.exports.x = …` */
function commonJsExports(ts: typeof TS, e: TS.Expression, names: Set<string>, addFn: (name: string, fn: TS.ArrowFunction | TS.FunctionExpression) => void) {
  if (!ts.isBinaryExpression(e) || e.operatorToken.kind !== ts.SyntaxKind.EqualsToken) return;
  const target = e.left.getText();
  const right = unwrap(ts, e.right);
  if (target === 'module.exports') {
    if (ts.isObjectLiteralExpression(right))
      for (const p of right.properties) {
        if (ts.isShorthandPropertyAssignment(p)) names.add(p.name.text);
        else if (ts.isPropertyAssignment(p) && ts.isIdentifier(p.initializer)) names.add(p.initializer.text);
      }
    else if (ts.isIdentifier(right)) names.add(right.text);
    return;
  }
  const m = /^(?:module\.)?exports\.([A-Za-z_$][\w$]*)$/.exec(target);
  if (!m) return;
  if (isFnExpr(ts, right)) addFn(m[1], right);
  else if (ts.isIdentifier(right)) names.add(right.text);
}

/** The comment block directly above a node (no blank line in between), stripped of comment syntax. */
function leadingDoc(ts: typeof TS, text: string, node: TS.Node): string | null {
  const ranges = ts.getLeadingCommentRanges(text, node.getFullStart());
  if (!ranges?.length) return null;
  const start = node.getStart();
  const block: string[] = [];
  let end = start;
  for (let i = ranges.length - 1; i >= 0; i--) {
    const r = ranges[i];
    if (/\n[ \t]*\n/.test(text.slice(r.end, end))) break;
    const raw = text.slice(r.pos, r.end);
    if (r.kind === ts.SyntaxKind.MultiLineCommentTrivia) {
      block.unshift(stripBlockComment(raw));
      if (raw.startsWith('/**')) break; // a JSDoc block is the whole doc
    } else block.unshift(raw.replace(/^\/\/\/?\s?/, ''));
    end = r.pos;
  }
  return block.join('\n') || null;
}

function stripBlockComment(raw: string): string {
  return raw
    .replace(/^\/\*+!?/, '')
    .replace(/\*+\/$/, '')
    .split('\n')
    .map((l) => l.replace(/^\s*\*\s?/, ''))
    .join('\n');
}

/** The file's own description: the first comment block of the file when it is not the doc of the first declaration. */
function fileDoc(ts: typeof TS, text: string, sf: TS.SourceFile): string | null {
  const first = sf.statements[0];
  const ranges = ts.getLeadingCommentRanges(text, first ? first.getFullStart() : 0) ?? [];
  if (!ranges.length) return null;
  const attachedToFirst = first && !ts.isImportDeclaration(first) && !/\n[ \t]*\n/.test(text.slice(ranges[ranges.length - 1].end, first.getStart()));
  // Collect the first run of comments (contiguous lines) that is not license boilerplate.
  let i = 0;
  while (i < ranges.length) {
    const run: string[] = [];
    let j = i;
    for (; j < ranges.length; j++) {
      if (j > i && /\n[ \t]*\n/.test(text.slice(ranges[j - 1].end, ranges[j].pos))) break;
      const raw = text.slice(ranges[j].pos, ranges[j].end);
      run.push(ranges[j].kind === ts.SyntaxKind.MultiLineCommentTrivia ? stripBlockComment(raw) : raw.replace(/^\/\/\/?\s?/, ''));
    }
    const isLast = j === ranges.length;
    if (isLast && attachedToFirst) return null;
    const s = summarize(run.join('\n'));
    if (s) return s;
    i = j;
  }
  return null;
}
