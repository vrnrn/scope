# Scope

**Documents with zoomable worlds.** A `.scope` file reads like a clean note, and
its diagrams have unbounded depth: zoom into a system and its services appear;
keep zooming into modules, then files, then individual functions and what they do.

```
::: Payments
service gateway "API Gateway"
  > Terminates TLS, authenticates, routes.
  module auth
    fn verifyToken(jwt: string): Claims
      > Checks the RS256 signature against cached keys.
store ledger "Ledger DB"
gateway.auth.verifyToken => ledger "audit"
:::
```

You write the tree once. The zoom level decides what you see: edges between
deep nodes fold onto whatever is visible, notes become readable as you approach,
and a `[[gateway.auth]]` link in the prose flies the camera there.

## What's here

| Package | What it is |
|---|---|
| [`packages/core`](packages/core) | Parser, nested layout and mount resolver. DOM-free, zero dependencies, ~25 KB. |
| [`packages/view`](packages/view) | The canvas renderer with semantic zoom, the document renderer, and the `<scope-view>` element. ~25 KB gzipped. |
| [`packages/cli`](packages/cli) | `scope build` (offline single-file HTML), `check`, `serve` (live reload), and `gen` (repository → `.scope`). |
| [`packages/vscode`](packages/vscode) | VS Code extension: highlighting, live preview, click-to-source, diagnostics, outline, completion, Markdown fences. |

Read [`docs/SPEC.md`](docs/SPEC.md) for the format and
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for how infinite depth stays fast and precise.

## Quick start

```bash
npm install
npm run build        # library → dist/, then the CLI and the extension
npm test             # 41 tests across all packages
```

```bash
npm run scope -- gen /path/to/repo -o repo.scope   # map a repository
npm run scope -- build repo.scope                  # → repo.html, opens offline in any browser
npm run scope -- serve examples/agent-platform.scope
```

VS Code: `npm run package -w packages/vscode`, then *Extensions: Install from VSIX…*
with `packages/vscode/scope-vscode-0.1.0.vsix`. Open a `.scope` file and press
<kbd>⌘K V</kbd>.

Embed it anywhere:

```html
<script src="scope.iife.js"></script>
<scope-view src="architecture.scope"></scope-view>
<!-- or: Scope.render(element, source) -->
```

## In the viewer

| Do | To |
|---|---|
| click a box | fly to it (it is selected; in VS Code, its source line is revealed) |
| scroll / pinch / drag | zoom toward the cursor / zoom / pan, with inertia |
| `/` | find a node by name, path or note |
| `t`, `←` `→` | play the world's tour |
| `Esc` | step back out one level |
| `0` | home |
| hover | a card with the node's detail when it is too small to read |
| edge pills on the border | where edges leaving the view go; click to follow |

## Demos

Serve the repo root (`python3 -m http.server`) and open:

- `poc/` — the Relay agent-platform example (`?f=deep` dives 41 levels deep)
- `poc/playground.html` — edit on the left, live preview on the right
- `poc/bench.html` — 13k nodes; run `bench()` in the console
