# The `scope` command

Run it as `scope` when installed, `npx @vrnrn/scope` without installing, or
`node packages/cli/dist/scope.mjs` from a checkout of the Scope repository (after
`npm run build`). Node 22 or newer. `scope <command> --help` and `scope --version` work
everywhere.

## `scope init [file.scope] [--force]`

Writes a starter document (default `architecture.scope`; a folder gets `architecture.scope`
inside it) that uses every feature once: front matter, callouts, a world four levels deep with
signatures and notes, every edge kind, a planned node, a `src` link, a tour with an edge step,
an embedded view, a definition list, a task list and a code block. Refuses to overwrite unless
`--force`. Good for learning the format; for a real repository start with `scope gen`.

## `scope check <files or folders...>`

Prints every problem as `file:line: severity: message` (problems inside mounted files are
reported at their own file and line), then a summary on stderr. It covers syntax, references,
`[[links]]`, links to other pages, attribute values and `src` files that no longer exist. Folders are searched
recursively for `.scope` files (skipping dot-folders, `node_modules` and earlier build output).
**Exit code 1 if there is any error**, so it fits CI:

```bash
scope check docs/
```

## `scope serve <file.scope | folder> [--port 5180] [--host 127.0.0.1] [--title T]`

Live preview. Every save is pushed to the open page, and diagrams keep their camera. With a
folder it serves the same site `scope build` would write, rendered on request; adding, removing
or retitling a page reloads open pages so the navigation stays current. A busy port moves to
the next free one. Problems show in a banner on the page and in the terminal. Ctrl+C stops it.

## `scope build <file.scope> [-o out.html]`

One self-contained HTML file (default: next to the input) that opens offline in any browser:
the viewer and the source are inlined, `@ path` mounts are resolved first, and the page title
and description come from the front matter. Problems are printed but never stop the build.

## `scope build <folder> [-o site/] [--title "Docs"]`

A static documentation site (default output `site/`):

- one page per `.scope` file, same relative path, `.scope` → `.html`;
- `index.scope` or `README.scope` at the top is the home page; without one, a landing page of
  cards (title, description, status, diagram and node counts) grouped by folder is generated;
- a sidebar grouped by folder (a folder's `index.scope` names and leads its group), sorted by
  front matter `order`, then title; previous/next links; a drawer on narrow screens;
- search (<kbd>/</kbd> or <kbd>⌘K</kbd>) over page titles, headings, diagram titles and every
  node's label, path and note, with deep links that fly the diagram to the node;
- links to `other.scope#section` rewritten to `.html` (missing targets are warnings);
- images, PDFs and videos copied; light/dark switch that remembers the reader's choice;
- shared scripts referenced as `scope.js?v=<hash>`, so rebuilt sites never show stale code.

Page front matter that shapes the site: `title`, `description`, `status`, `order`,
`nav: false` (built and searchable, not listed), `search: false` (not in search).
A file that another page mounts with `@ path` and that has no `title` is a **fragment**: built,
but not listed and not searched on its own (`nav: true` / `search: true` override).

## `scope gen <repo> [-o arch.scope] [options]`

Draws a repository as a world: system → packages → folders → files → classes and functions,
with signatures, the first sentences of doc comments, import edges between files, call edges
inside files, a tour of the entry points, and `{src: "path:line"}` on every file and symbol.
TypeScript/JavaScript (compiler API), Python, Go and Rust (tree-sitter); other files appear at
file level. Packages come from `package.json` workspaces, `go.mod`, `Cargo.toml`,
`pyproject.toml`/`setup.py`.

| Option | Default | |
|---|---|---|
| `-o, --out <file>` | `arch.scope` | `-` writes to stdout |
| `--name <name>` | root manifest name, else the folder name | system name and title |
| `--depth <n>` | unlimited | deepest level drawn (system = 1, packages = 2, …); edges fold up |
| `--include-tests` | off | also draw tests and fixtures |
| `--max-symbols <n>` | 40 | symbols per file; exported ones are kept first |
| `--max-edges <n>` | 1500 | import edges kept; call edges have their own budget of the same size |
| `--no-src` | off | leave out `src` attributes |

Re-running onto an existing file replaces only the block between `// scope:gen:begin` and
`// scope:gen:end` (and the generated summary lines). Prose around it, and styles, edges or
tours added after the end marker, are kept. `src` paths are relative to the output file's
folder, so keep the document next to the code it describes.

It marks the files that most others import in amber, lists them above the diagram and visits them in
the tour. TypeScript, JavaScript, Python, Go and Rust are read down to functions; a file in any other
language is one box.

## `scope skill [--global] [--dir <folder>] [--force]`

Installs this skill into `.claude/skills/scope` of the current folder, or of your home folder with
`--global`. For an agent that looks elsewhere, `--dir` names its skills folder. A copy that differs
is only replaced with `--force`.

## Typical sessions

```bash
# Document an existing repository
scope gen . -o docs/map.scope
scope serve docs/                 # write docs/index.scope around the map; watch it live
scope check docs/                 # until 0 errors
scope build docs/ -o site/        # publish site/ anywhere static

# One design doc
scope init rfc-outbox.scope       # or write it from a recipe
scope serve rfc-outbox.scope
scope build rfc-outbox.scope      # rfc-outbox.html, attach or host it
```

## In CI

```yaml
- run: npx @vrnrn/scope check docs/
- run: npx @vrnrn/scope build docs/ -o site/
```
