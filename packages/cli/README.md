# @scope/cli

The `scope` command: turn `.scope` documents into standalone pages, check them, preview them live,
and generate a zoomable architecture document from any repository.

```sh
npm run build                       # at the repo root: builds dist/scope.iife.js (the viewer)
npm run build -w packages/cli       # bundles the CLI into packages/cli/dist/scope.mjs
node packages/cli/dist/scope.mjs --help
```

From source (Node ≥ 22.6 runs TypeScript directly): `node packages/cli/src/main.ts <command>`.

## Commands

### `scope build <file.scope> [-o out.html]`

Writes one self-contained HTML file (default: next to the input, `.html`) that opens offline in any
browser: the viewer is inlined, the source is embedded as a JSON string with every `<` escaped, and the
page title and description come from the front matter (falling back to the first `#` heading).
`@ path` mounts are resolved first (see below). Diagnostics are printed but do not stop the build;
use `scope check` to fail a CI job.

### `scope check <files...>`

Prints every diagnostic as `file:line: severity: message` — including problems in mounted files,
reported at their own file and line — and a summary on stderr. Exit code 1 if there is any error.

### `scope serve <file.scope> [--port 5180] [--host 127.0.0.1]`

Development server with live reload. It watches the document and every file it mounts; on a change it
pushes the new source over server-sent events and the page calls `view.update(src)`, so every diagram
keeps its camera. Mount problems are shown in a banner on the page and in the terminal. If the port is
busy the next free one is used.

### `scope gen <repoDir> [-o arch.scope] [options]`

Generates an architecture document from source. Zoom in and the repository opens into packages,
directories, files, classes and functions; at the bottom every function shows its signature and the
first sentence or two of its doc comment.

| Option | Default | |
|---|---|---|
| `-o, --out <file>` | `arch.scope` | `-` writes to stdout |
| `--name <name>` | root manifest name, else the directory name | system name and title |
| `--depth <n>` | unlimited | deepest level drawn (system = 1, packages = 2, …); edges fold up |
| `--include-tests` | off | also draw tests and fixtures |
| `--max-symbols <n>` | 40 | classes + functions + methods per file; exported/public ones are kept first |
| `--max-edges <n>` | 1500 | import edges kept (those crossing the largest boundaries first); call edges have their own budget of the same size |

How it reads a repository:

- **Files**: `git ls-files -co --exclude-standard` (falls back to walking the tree), skipping
  `node_modules`, `dist`, `build`, `vendor`, `venv`, `target`, `__pycache__` and similar; tests,
  fixtures, declaration files, generated files (`DO NOT EDIT` banners, `*.pb.go`, `*_pb2.py`, …) and
  minified files are skipped.
- **Packages** come from `package.json` (npm/pnpm/yarn workspaces), `go.mod`, `Cargo.toml`,
  `pyproject.toml` / `setup.cfg` / `setup.py`, and top-level Python packages with `__init__.py`. They
  become `service`s when they look runnable (a `bin`, a start script, `main.go`, `src/main.rs`,
  `__main__.py`…) and `module`s otherwise. A root manifest names the system. Without manifests, the
  top-level directories are the groups.
- **Directories** become `module`s; chains of single-child directories collapse (`a/b/c`), and a package
  whose only content is `src/` shows the contents of `src/` directly.
- **Symbols**: TypeScript/JavaScript through the TypeScript compiler API (functions, arrow-function
  constants, classes and their methods/accessors, exported interfaces/types/enums, CommonJS exports);
  Python, Go and Rust through tree-sitter (decorators, `async def`, multi-line signatures, docstrings;
  Go methods grouped under their receiver type; Rust `impl` blocks and traits; `#[cfg(test)]` skipped).
  Other languages are drawn at file level, described by their header comment.
- **Edges**: imports resolved to files — relative paths, `tsconfig`/`jsconfig` `paths` and `baseUrl`,
  workspace package names (via `exports`/`source`/`main`, mapped back to sources); Python absolute and
  relative imports; Go module paths (to the package directory); Rust `crate::`, `self::`, `super::` and
  workspace crates. Edges are emitted file to file; the viewer folds them onto whatever is visible.
  Calls between functions of the same file (and `this.x()` / `self.x()` between methods of a class) are
  drawn too.
- **Tour**: one stop per package at its likely entry point (`main`, `cli`, `server`, `app`, `index`…).

Re-running onto an existing file replaces only the block between `// scope:gen:begin` and
`// scope:gen:end` and the generated summary lines (`This map was generated…`, `Entry points:`); prose
you wrote around them, and anything you add inside the world after the end marker (styles, extra edges,
tours), is kept.

## Mounting other files

```
::: Platform
service billing @ ./billing.scope
:::
```

`@ path` (relative to the including file) mounts the first world of another file as the node's children
(SPEC §2.8). Hosts resolve it by textual inclusion before parsing: the mounted world's body is
re-indented under the node, after the node's own notes and children. Its `style` and `kind` lines are
hoisted into the host world, and its tours are hoisted with their steps prefixed by the node's path.
Mounts nest; cycles and missing files are reported as errors at the mounting line.

## Development

```sh
npm test -w packages/cli          # node --test, fixture repos are created in a temp dir
npx tsc --noEmit -p packages/cli/tsconfig.json
```

Runtime dependencies: `typescript` (6.x — the last release line with the in-process compiler API) and
`@vscode/tree-sitter-wasm` (prebuilt tree-sitter runtime and grammars as `.wasm`; no network, no native
build). Both are loaded lazily, only by `scope gen`.
