# Contributing

Scope has been built and tested with Node 26. There are no runtime dependencies; the
dev dependencies are TypeScript, esbuild, the VS Code packaging tools and tree-sitter
grammars for `scope gen`.

```bash
npm install
npm run build        # library → dist/, then the CLI and the VS Code extension
npm run typecheck
npm test
```

## Where things live

| Path | What |
|---|---|
| `packages/core` | Parser, layout, mount resolver. No DOM. |
| `packages/view` | Canvas renderer, viewer, document renderer, `<scope-view>`. |
| `packages/cli` | `scope init / build / check / serve / gen / skill`, the site builder. |
| `packages/vscode` | The extension. |
| `skills/scope` | The agent skill. The CLI and the VS Code extension carry a copy made at build time. |
| `site/` | scope.vrnrn.com: the landing page, and docs written in Scope. |
| `examples/` | Example documents; every one must pass `scope check`. |
| `docs/` | The format spec, the architecture notes and the product plan. |

## Look at what you change

Most changes are visual. Serve the repo root and open the pages in `poc/`:

```bash
python3 -m http.server 5179 --bind 127.0.0.1
```

- `poc/?f=guide`: the format guide, every document feature
- `poc/world.html?focus=data`: one world full-window (`&theme=light`)
- `poc/bench.html`: 13k nodes; run `bench()` in the console. A frame should stay under 4 ms.

Check light and dark, a narrow width, and the edges at a few zoom levels.

## Run the site

```bash
npm run site         # build, serve at http://127.0.0.1:4180, rebuild on change
npm run site:build   # → site-dist/
```

## Changing the format

The format is the product. A change to the syntax updates `docs/SPEC.md`, the docs under
`site/docs/`, `examples/guide.scope`, the skill's `references/format.md`, the VS Code
grammar, and has parser tests. The parser never throws: problems are diagnostics with a
line number.
