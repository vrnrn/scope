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
  <a href="https://marketplace.visualstudio.com/items?itemName=vrnrn.scope-vscode">VS Code</a> ·
  <a href="https://www.npmjs.com/package/@vrnrn/scope">npm</a>
</p>

<br>

```bash
npx @vrnrn/scope gen . -o map.scope   # draw the repository you are in
npx @vrnrn/scope serve map.scope      # and open it
```

<p align="center">Or get <a href="https://marketplace.visualstudio.com/items?itemName=vrnrn.scope-vscode"><strong>Scope Diagrams for VS Code</strong></a>.</p>

## One tree, every level

Most systems end up with five diagrams: an overview too vague to use, a detailed one nobody can
read, and three in between that disagree. Scope keeps one tree and lets the zoom level decide
what you see.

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

- **Indentation is containment.** Nest as deep as the system goes. It stays sharp 41 levels down.
- **Concepts draw themselves.** Write `queue`, `cache` or `breaker` and the box shows how it works.
- **Edges fold.** A call between two functions is drawn between their services until you are close
  enough to see the functions.
- **Detail waits until it can be read.** Notes and signatures fade in as you approach.
- **Edges keep out of the way.** They run in the gaps between boxes, never through one they don't
  belong to.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/routing-dark.png">
    <img src="docs/images/routing-light.png" width="760" alt="The data layer of a platform: connections from other systems arrive along clean orthogonal lanes and fan out to Postgres, the job queue, the event log and the blob store">
  </picture>
</p>

## Boxes that show how they work

There are 24 of them. `{state: busy}` and `{state: failing}` show a bad day, and each one moves when
you point at it.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/concepts-dark.png">
    <img src="docs/images/concepts-light.png" width="860" alt="Twelve boxes that each draw a concept: a queue filling up, a cache in front of a store, an open circuit breaker, retries with growing waits, and more">
  </picture>
</p>

## In VS Code

Put the cursor on a line and the preview flies to that box. Click a box and the editor jumps to
its line. You also get highlighting, diagnostics, an outline, completion, go to definition, and
live `scope` blocks in the Markdown preview.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/vscode-dark.png">
    <img src="docs/images/vscode-light.png" width="900" alt="VS Code with a .scope file on the left and its live preview on the right, zoomed in on the function the cursor is on">
  </picture>
</p>

Install [Scope Diagrams](https://marketplace.visualstudio.com/items?itemName=vrnrn.scope-vscode)
from the Marketplace, open a `.scope` file and press <kbd>⌘K V</kbd> (<kbd>Ctrl+K V</kbd>).

## A document, not just a diagram

A `.scope` file reads like a Markdown note, and its prose and diagrams know about each other:

| Write | Get |
|---|---|
| `[[gateway.auth]]` | a link that flies the diagram to that box |
| `![[payments/ledger]]` | a live figure framed on one part of the diagram |
| `tour checkout` with `user -> gateway  caption` steps | a guided walk through a request |
| `cache`, `balancer`, `breaker` and [21 more](https://scope.vrnrn.com/docs/concepts.html) | a box that draws how it works: calm, busy or failing |
| `{status: planned}` | a badge, a dashed outline and an entry in the legend |
| `{src: "src/auth/jwt.ts:42"}` | a box that opens its source in VS Code |

[The guide](examples/guide.scope) shows the whole format, and [the spec](docs/SPEC.md) defines it.

## Get started

```bash
npx @vrnrn/scope init                     # architecture.scope: a starter that teaches the format
npx @vrnrn/scope serve architecture.scope # live preview
npx @vrnrn/scope gen . -o map.scope       # map this repository
npx @vrnrn/scope check docs               # diagnostics with line numbers; exit 1 on errors (CI)
npx @vrnrn/scope build docs -o site       # a static site, or one offline HTML file for a single page
```

You need Node 22 or newer. `gen` reads TypeScript, JavaScript, Python, Go and Rust.

**In your own page.** The viewer is one script, about 70 KB gzipped, with no dependencies:

```html
<script src="scope.iife.js"></script>
<scope-view src="architecture.scope"></scope-view>
<scope-view src="architecture.scope" world="payments" focus="gateway.auth"></scope-view>
```

**With a coding agent.** `npx @vrnrn/scope skill` installs a [skill](skills/scope) that teaches it to map
a repository, write the document around the map, check it, and keep it true as the code changes.

## How it stays fast at any depth

Every container lays out its children in its own local frame, and the camera is anchored
to whichever box you're inside, re-anchoring as you zoom. Nothing is ever expressed in
global coordinates, so precision never runs out. Flights use the van Wijk–Nuij optimal
zoom-pan path, rewritten to land exactly at any depth. Each frame is one culling walk and
five paint passes. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) has the details and the
numbers, and [A diagram with no bottom](https://vrnrn.com/writing/a-diagram-with-no-bottom/) tells
the story with a live one.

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
| [`packages/cli`](packages/cli) | `scope init`, `build`, `check`, `serve`, `gen`, `skill`, and the site builder. |
| [`packages/vscode`](packages/vscode) | The VS Code extension. |
| [`skills/scope`](skills/scope) | The agent skill. |
| [`site`](site) | [scope.vrnrn.com](https://scope.vrnrn.com): the landing page, and docs written in Scope. |
| [`docs`](docs) | [Spec](docs/SPEC.md), [architecture](docs/ARCHITECTURE.md), [product plan](docs/PRODUCT.md). |

[Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md) · [Security](SECURITY.md) · MIT licensed
