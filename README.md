<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/hero-dark.png">
    <img src="docs/images/hero-light.png" width="900" alt="One Scope diagram at three depths: the whole platform, a service opened up, and the functions inside it with their signatures and notes">
  </picture>
</p>

<h1 align="center">Architecture docs you can zoom into.</h1>

<p align="center">
  <strong>Scope</strong> is a plain-text document format whose diagrams have no bottom.<br>
  Zoom into a system and its services appear. Keep going: modules, files, functions, and what each one does.
</p>

<p align="center">
  <a href="https://scope.vrnrn.com"><strong>Try it live</strong></a> ·
  <a href="https://scope.vrnrn.com/docs/">Docs</a> ·
  <a href="#get-started">Get started</a> ·
  <a href="examples/guide.scope">The format, by example</a> ·
  <a href="skills/scope">Agent skill</a>
</p>

<br>

```bash
npx @vrnrn/scope init && npx @vrnrn/scope serve architecture.scope
```

<p align="center">One command writes a starter document; the next opens it with live reload. No dependencies at runtime.</p>

## Diagrams that don't rot

Architecture diagrams fail the same way. The overview is too vague to be useful, the
detailed one is unreadable spaghetti, and the five diagrams in between drift apart until
nobody trusts any of them.

Scope keeps **one tree** and lets the zoom level decide what you see.

```scope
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

- **Indentation is containment.** Nest as deep as the system goes. The renderer has been
  tested 41 levels down, at a scale of 10⁻¹⁵, still pixel-sharp.
- **Edges fold.** A connection between two functions in different services is drawn
  between the services until you zoom in far enough to see the functions.
- **Detail appears when it can be read.** Notes and signatures fade in as you approach,
  so the overview is never cluttered with text you can't read anyway.
- **Calm at any size.** Edges are routed along the corridors and free lanes the layout
  leaves between boxes, labels go only where they fit, and connections unrelated to what
  you're looking at recede.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/routing-dark.png">
    <img src="docs/images/routing-light.png" width="760" alt="The data layer of a platform: connections from other systems arrive along clean orthogonal lanes and fan out to Postgres, the job queue, the event log and the blob store">
  </picture>
</p>

## A whole document, not just a diagram

A `.scope` file reads like a clean Markdown note. The prose and the diagrams know about
each other:

| Write | Get |
|---|---|
| `[[gateway.auth]]` | a link that flies the diagram camera to that node |
| `![[payments/ledger]]` | a live figure framed on one part of the world, right where the text talks about it |
| `tour checkout` with `user -> gateway  caption` steps | a guided walk through a request, with the flow animated along each edge |
| `{status: planned}` | a badge, a dashed outline and an entry in the legend |
| `{src: "src/auth/jwt.ts:42"}` | "Open source" in the inspector; one click in VS Code |

Plus everything a documentation format needs: callouts, highlighted code with copy
buttons, sortable tables with alignment and captions, footnotes, reference links,
collapsible sections, task and definition lists, images, heading anchors, a contents
sidebar, deep links to any node, and print styles. See
[the guide](examples/guide.scope) and the [format spec](docs/SPEC.md).

## Everything around it

| | |
|---|---|
| **Viewer** | Click a box to fly in and open the inspector: its notes, signature, and every incoming and outgoing connection as a link. Search (`/`), tours (`t`), legend (`l`), copy a link to the current view, export PNG. |
| **`scope gen`** | Point it at a repository and get the map: packages, files, classes and functions with their doc comments, dependency and call edges. TypeScript/JavaScript through the compiler API; Python, Go and Rust through tree-sitter. 8,900 nodes in 1.7 s. |
| **Sites** | `scope build docs/` turns a folder into a site with navigation, search across every page and every diagram node, and rewritten cross-page links. The [Scope docs](https://scope.vrnrn.com/docs/) are built this way. |
| **VS Code** | Highlighting, a live side preview, click a box to jump to its line, diagnostics, outline, completion, go to definition, and `scope` blocks in Markdown preview. |
| **Agent skill** | [`skills/scope`](skills/scope) teaches coding agents to map a repo, write the document around it, and check it. |
| **Library** | `Scope.render(element, source)` or `<scope-view src="arch.scope">`. About 30 KB gzipped, no dependencies, a frame in ~1 ms on 13,000 nodes. |

## Get started

```bash
npx @vrnrn/scope init                     # architecture.scope: a starter that teaches the format
npx @vrnrn/scope serve architecture.scope # live preview
npx @vrnrn/scope gen . -o map.scope       # map this repository
npx @vrnrn/scope check docs               # diagnostics with line numbers; exit 1 on errors (CI)
npx @vrnrn/scope build docs -o site       # a static site, or one offline HTML file for a single page
```

Embed it in any page:

```html
<script src="scope.iife.js"></script>
<scope-view src="architecture.scope"></scope-view>
<scope-view src="architecture.scope" world="payments" focus="gateway.auth"></scope-view>
```

VS Code: build the extension with `npm run package -w packages/vscode` and install
`packages/vscode/scope-vscode-*.vsix` with *Extensions: Install from VSIX…*. Open a
`.scope` file and press <kbd>⌘K V</kbd>.

## How it stays fast at any depth

Every container lays out its children in its own local frame, and the camera is anchored
to whichever box you're inside, re-anchoring as you zoom. Nothing is ever expressed in
global coordinates, so precision never runs out. Flights use the van Wijk–Nuij optimal
zoom-pan path, rewritten to land exactly at any depth. Each frame is one culling walk and
five paint passes. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) has the details and the
numbers.

| | |
|---|---|
| 13,333 nodes, 3,852 edges | parse ~45 ms, layout and first view ~135 ms |
| Frame at any zoom | ~1.8 ms average, ~3.5 ms worst |
| Deepest tested | 41 levels, scale 8.5 × 10⁻¹⁶ |

## Repository

| Path | |
|---|---|
| [`packages/core`](packages/core) | Parser, nested layout, mount resolver. No DOM. |
| [`packages/view`](packages/view) | Canvas renderer, viewer, document renderer, `<scope-view>`. |
| [`packages/cli`](packages/cli) | `scope init`, `build`, `check`, `serve`, `gen`, and the site builder. |
| [`packages/vscode`](packages/vscode) | The VS Code extension. |
| [`skills/scope`](skills/scope) | The agent skill. |
| [`site`](site) | [scope.vrnrn.com](https://scope.vrnrn.com): the landing page, and docs written in Scope. |
| [`docs`](docs) | [Spec](docs/SPEC.md), [architecture](docs/ARCHITECTURE.md), [product plan](docs/PRODUCT.md). |

[Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md) · [Security](SECURITY.md) · MIT licensed
