# @vrnrn/scope — the `scope` CLI

The `scope` command: start a document, turn `.scope` documents into standalone pages or a whole
documentation site, check them, preview them live, and generate a zoomable architecture document from any
repository.

```sh
npx @vrnrn/scope init               # no install: run any command through npx
npm install -g @vrnrn/scope         # or install the `scope` command (Node >= 22)
```

```sh
scope init                          # architecture.scope: a starter that shows every feature once
scope serve architecture.scope      # live preview; every save reloads
scope build docs/ -o site/          # a folder becomes a site with navigation and search
scope check docs/                   # CI: exit 1 on errors
scope gen . -o docs/map.scope       # draw this repository
```

```sh
npm run build                       # at the repo root: builds dist/scope.iife.js (the viewer)
npm run build -w packages/cli       # bundles the CLI into packages/cli/dist/scope.mjs
node packages/cli/dist/scope.mjs --help
```

From source (Node ≥ 22.6 runs TypeScript directly): `node packages/cli/src/main.ts <command>`.

## Commands

### `scope init [file.scope] [--force]`

Writes a starter document (default `architecture.scope`; a directory argument gets `architecture.scope`
inside it) that teaches the format by example: front matter, callouts, a world four levels deep with function
signatures and notes, every edge kind, a `{status: planned}` node, a `src` link, a tour with an edge step, an
embedded view, a definition list, a task list and a code block. It never overwrites a file unless `--force` is
given, and prints the commands to try next.

### `scope build <file.scope> [-o out.html]`

Writes one self-contained HTML file (default: next to the input, `.html`) that opens offline in any
browser: the viewer is inlined, the source is embedded as a JSON string with every `<` escaped, and the
page title and description come from the front matter (falling back to the first `#` heading).
`@ path` mounts are resolved first (see below). Diagnostics are printed but do not stop the build;
use `scope check` to fail a CI job.

### `scope build <dir> [-o site/] [--title "Docs"]`

Builds a static site from every `.scope` file under `<dir>` (recursively; dot-folders, `node_modules` and
earlier build output are skipped). The default output folder is `site/`.

- **Pages**: `guides/setup.scope` → `site/guides/setup.html`. Mounts are expanded per page. The viewer is
  written once as `scope.js` and shared, so pages stay small.
- **Home**: `index.scope` or `README.scope` at the top becomes `index.html`; without one, a landing page is
  generated: the site title, a count of pages, diagrams and nodes, and a card per page (title, front matter
  `description`, a `status` badge, its diagram and node counts and its path), grouped by folder, in light and
  dark.
- **Navigation**: a sidebar with every page, grouped by folder (a folder's `index.scope` names the group
  and leads it), sorted by front matter `order`, then title. The title is front matter `title`, else the first
  `#` heading, else the first world's title, else the file name. Previous/next links close each page. On narrow
  screens the sidebar becomes a drawer.
- **Unlisted pages**: front matter `nav: false` builds the page (links to it work, and it is still searchable)
  but leaves it out of the sidebar, the previous/next links and the landing page. `search: false` leaves a page
  out of search.
- **Fragments**: a file that another page of the site mounts with `@ path` and that has **no front matter
  `title`** is treated as a piece of that page, not a page of its own. It is still built, but it is left out of
  the navigation and of search (its nodes are already searchable through the page that mounts it, with deep
  links into that page). Give it a `title`, or say `nav: true` / `search: true`, to make it a normal page.
- **Search**: the box at the top of the sidebar (<kbd>/</kbd> or <kbd>⌘K</kbd>) searches page titles,
  headings, diagram titles and every node's label, path and note across the whole site, with arrow-key
  navigation. Results deep-link to `page.html#heading` or `page.html#world/node.path`, which opens the page and
  flies the diagram to the node. The index (`search-index.js`) is built at build time and loaded on first use;
  it works from `file://` too.
- **Cross-page links**: `[setup](guides/setup.scope#install)`, `../a/b.scope` and `/a/b.scope` (site root) are
  rewritten to the matching `.html` page. Links to `.scope` files that do not exist are reported as warnings.
- **Assets**: images, PDFs and videos under `<dir>` are copied, so relative `![](img.png)` keeps working.
- **Caching**: pages refer to the shared scripts as `scope.js?v=<hash>`, `site.js?v=<hash>` and
  `search-index.js?v=<hash>` (the first 8 hex digits of each file's SHA-256), so a browser or CDN never keeps a
  stale copy after a rebuild, while unchanged scripts stay cached across pages.
- **Theme**: follows the system; the switch at the bottom of the sidebar picks light or dark for the whole
  site and remembers it. A page with `theme:` in its front matter keeps it until the reader overrides it.

Errors are printed per file as `file:line: error: …`, then one summary line. The build never fails on
document problems; use `scope check <dir>` in CI.

### `scope check <files or dirs...>`

Prints every diagnostic as `file:line: severity: message` — including problems in mounted files,
reported at their own file and line — and a summary on stderr. Exit code 1 if there is any error. Warnings cover `[[links]]` to nodes that do
not exist, `src` files that are gone, links to missing pages and attributes that have no effect.

### `scope skill [--global] [--dir <folder>] [--force]`

Installs the [skill for coding agents](https://scope.vrnrn.com/docs/agents) into `.claude/skills/scope` of
the current folder, of your home folder (`--global`), or into another agent's skills folder (`--dir`). A copy
that is already there and differs is only replaced with `--force`.

### `scope serve <file.scope|dir> [--port 5180] [--host 127.0.0.1] [--title T]`

Development server with live reload. It watches the document and every file it mounts; on a change it
pushes the new source over server-sent events and the page calls `view.update(src)`, so every diagram
keeps its camera. Mount problems are shown in a banner on the page and in the terminal. If the port is
busy the next free one is used.

Given a directory, it serves the same site `scope build <dir>` writes, rendered on request. The shared scripts are
sent with `Cache-Control: no-cache`, pages with `no-store`. Editing a page
updates it in place; adding, removing or renaming a page (or changing a title or `order`) reloads open
pages so the navigation is current.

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
| `--no-src` | off | leave out the `src` attributes |

Every file, class and function gets `{src: "path/to/file.ts:42"}`, relative to the folder the document is
written to, so the document keeps pointing at the code when it is committed next to it. The viewer's node
inspector shows it, and the VS Code preview opens the file at that line.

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
- **Tour**: one stop per package at its likely entry point (`main`, `cli`, `server`, `app`, `index`…),
  then the most used files.
- **Most used files**: the files most others import are drawn in amber and listed above the diagram.

Re-running onto an existing file replaces only the block between `// scope:gen:begin` and
`// scope:gen:end` and the generated summary lines (`This map was generated…`, `Entry points:`,
`Most used files:`); prose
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
