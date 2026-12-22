---
name: scope
description: Write and maintain Scope documents (.scope), a text format for architecture docs with diagrams you can zoom into, and build them into a searchable docs site. Use when someone asks to document a system, an architecture or a codebase; to draw an architecture, system, service or component diagram; to explain how a repository fits together or onboard someone onto it; to write a design doc, RFC, ADR or technical overview; or to create, edit, check or publish .scope files. Also use when you change code in a repository that already has .scope files, so its docs stay true. Not for diagrams the user wants in another format, such as Mermaid.
---

# Scope

A `.scope` file is prose that reads like Markdown, plus **worlds**: diagrams written as an
indented outline. Indentation is containment, so one world can go from the whole system down
to single functions. The reader zooms, and the zoom level sets the level of detail. Prose can
link to any box (`[[api.auth]]`) and embed live views of the world framed on one part
(`![[shop/api.auth]]`).

```scope
::: Shop {id: shop, dir: right}
actor customer "Customer"
service api "API" {src: "../src/server.ts"}
  > Public HTTP API. Stateless.
  fn placeOrder(cart: Cart): Order
    > Prices the cart and stores the order in one transaction.
store db "Postgres"

customer -> api "HTTPS"
api.placeOrder => db "writes"
:::

Every write goes through [[api.placeOrder]].
```

Open the reference you need before writing:

- [references/format.md](references/format.md): the complete syntax, and the mistakes to avoid
- [references/recipes.md](references/recipes.md): documents to start from (service map, request
  tour, data model, codebase map, design doc, ADR, docs site)
- [references/cli.md](references/cli.md): every command and flag

Run the CLI with `npx @vrnrn/scope <command>` (Node 22 or newer), or `scope <command>` where the
project or the machine has it installed.

## Documenting a repository

1. **Map the code.** `npx @vrnrn/scope gen . -o docs/map.scope` draws packages, folders, files,
   classes and functions with signatures, doc comments, imports, calls and `src` links. It reads
   functions from TypeScript, JavaScript, Python, Go and Rust; other languages stop at files, so
   read that code yourself.
2. **Read before you draw.** The map shows what exists, not why. Open the entry points, the most
   imported files (the map marks them amber) and the config that says what gets deployed. Draw
   only parts and connections you found in the code. If you are inferring, say so in the prose.
3. **Write the document.** A generated map is complete, not readable. Write a second, hand-made
   world with the 5 to 9 parts that matter at the top level and the rest nested inside, and
   sections of prose around it. Mount the map under the part it details (`@ ./map.scope`).
4. **Check, look, hand over.** See below.

## Keeping a document true

When you change code that a `.scope` file describes, update the document in the same change:

1. Find what mentions it: search the `.scope` files for the path, the function and the service name.
2. If there is a generated map, run its `scope gen` command again with the same options. Only the
   text between `// scope:gen:begin` and `// scope:gen:end` is replaced; never edit inside it.
3. Edit the hand-written nodes, notes, edges and prose that are no longer true. Keep ids, because
   links and views point to them. Remove `status: planned` or `new` from what has shipped.
4. Run `scope check`. It reports `src` files that have moved and links to boxes that are gone.

## Check it, then look at it

`npx @vrnrn/scope check docs/` must report **0 errors**. Fix the warnings too: each one is a dead
link, a missing source file or an attribute that does nothing. If one has to stay, say why.

A clean check does not mean a good diagram. If you can open a browser or take screenshots, run
`npx @vrnrn/scope build docs/page.scope -o <temporary folder>/page.html` and look at the whole
diagram, then at one deep part (`page.html#world/path.to.node`). Fix what you see:

| What you see | What to do |
|---|---|
| more than about 9 boxes at the top | group them under a parent |
| a thin strip, or a tall column | change the world's `dir`, or set `{layout: grid}` on a parent |
| long labels cut short | make the label a short noun and move the rest to the note |
| a tangle of arrows | connect the specific child nodes; drop edges that explain nothing |

If you cannot look at it, say that you have not seen it rendered.

## Rules that keep documents good

1. **One world, many views.** Describe a system once. Every other figure is an embedded view
   of that world (`![[shop/payments]]`), so the pictures can never disagree. Use
   `{hidden: true}` on a world that should only appear through its views.
2. **Detail goes in notes.** Labels are short nouns. What a part does and why goes in the `>` line
   under it, which becomes readable as the reader zooms in.
3. **Edges at the right level.** Connect the most specific nodes you know (`checkout.charge
   -> payments.api`); the viewer folds edges onto whatever is visible. Do not draw the same edge
   again between the parents. Label edges with what flows (`"orders"`), and use the arrow that
   says how: `->` call, `~>` event, `=>` data, `--` association.
4. **Say what is real.** Give code-backed nodes `{src: "../src/file.ts:42"}`, relative to the
   document. In design docs mark parts `{status: planned | new | changed | deprecated}`.
5. **Name the mechanism.** A cache, load balancer, circuit breaker, retry, saga or lock has its own
   kind that draws how it behaves (`cache sessions "Sessions"`; the list is in
   `references/format.md`). Add `{state: busy | failing}` only when the document is about that
   situation, such as an incident or a bottleneck.
6. **Tours follow a request.** One request or job from the outside in, four to eight steps, with
   edge steps (`web -> api  caption`) for the hand-offs.
7. **Ids are permanent.** To rename something, change its label (`service api "Public API"`).
   Give every world an explicit `{id: …}`.
8. **Front matter on every page.** `title` and a one-line `description`; `status` for design docs.

## Handing it over

Say which files you wrote, what `scope check` reported, and how to open them:
`npx @vrnrn/scope serve docs/`, then scroll or pinch to zoom, and press `t` for the tour. In
VS Code, the Scope Diagrams extension shows a live preview. `npx @vrnrn/scope build docs/ -o site/`
makes a static site that can be hosted anywhere.
