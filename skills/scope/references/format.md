# The .scope format

A document is prose (Markdown-like) with **worlds**: diagrams written as an indented outline.
Every example in a ```` ```scope ```` fence below parses with zero errors.

## A whole document

````scope
---
title: Payments platform
description: How a payment moves from checkout to the ledger.
author: Ada Lovelace
date: 2026-12-01
status: review
tags: payments, architecture
---

# Payments platform

Checkout calls the [[pay/gateway|gateway]], which hands work to the ledger.

::: Payments {id: pay, dir: right, height: 60}
actor shopper "Shopper"
service gateway "Gateway"
  > Terminates TLS and authenticates every request.
  fn authorize(req: Request): Session
    > Checks the token against cached keys.
store ledger "Ledger"
  > Append-only, Postgres.

shopper -> gateway "HTTPS"
gateway.authorize => ledger "writes"
:::

![[pay/gateway|The gateway, up close]]
````

## Front matter

Optional. Starts at line 1 with `---`, ends at the next `---`. `key: value`; quote values with
`"…"`; ` #` starts a comment; `[a, b]` is a list.

| key | meaning |
|---|---|
| `title` | page title (else the first `#` heading) |
| `description` | one sentence, shown under the title and in search |
| `author`, `date` | byline (`YYYY-MM-DD`) |
| `status` | badge: `draft`, `review`, `proposed`, `accepted`, `deprecated`, … |
| `tags` | comma-separated chips |
| `toc` | `false` hides the contents sidebar |
| `theme` | `auto` \| `light` \| `dark` |
| `order` | number; sorts pages in a built site |
| `nav` | `false`: built, but not in the site sidebar |
| `search` | `false`: not in site search |

## Prose

| Syntax | Result |
|---|---|
| `# …` to `###### …` | heading; `## Title {#custom-id}` sets its id |
| text, then `===` / `---` underline | setext heading (h1 / h2) |
| blank-line separated text | paragraph; end a line with two spaces or `\` for a line break |
| `- item`, `* item`, `+ item` | bullet list; nest by indenting 2+ spaces |
| `1. item`, `1) item` | numbered list (keeps its start number) |
| `- [ ] todo`, `- [x] done` | task list |
| `Term` then `: definition` | definition list |
| `> text` | quote (holds any blocks) |
| `Note:` `Tip:` `Important:` `Warning:` `Danger:` `Decision:` | callout (paragraph or `>` quote); `> [!NOTE]` also works |
| ```` ```lang caption ```` … ```` ``` ```` | code block; the word after the language is a caption (file name) |
| `\| a \| b \|` + `\|---\|:--:\|` | table; `:--` left, `:-:` center, `--:` right; `\|` escapes a pipe |
| `Table: caption` right after a table | table caption |
| `+++ Summary` … `+++` | collapsible section (closed by default); `++++` nests around `+++` |
| `---`, `***` | horizontal rule |
| `![alt](src "title")` alone | figure; caption is the title, else the alt |
| `![[world/path\|Caption]] {height: 40}` alone | embedded live view (see below) |
| `[^1]` and `[^1]: text` | footnote reference and definition (listed at the end) |
| `[id]: https://… "title"` | link definition, used by `[text][id]`, `[text][]`, `[id]` |
| `<!-- … -->` | comment, never rendered |

Inline: `**strong**`, `*em*` / `_em_`, `~~strike~~`, `==highlight==`, `` `code` ``,
`[text](url "title")`, `<https://…>`, bare `https://` URLs, `![alt](src)`, `\` escapes.
Highlighted code languages: ts/tsx/js/jsx, json, python, go, rust, sh/bash/console, yaml,
sql and scope.

````scope
Setext title
============

## Ports {#ports}

| Service | Protocol | Port |
|:--------|:--------:|-----:|
| api     | HTTPS    |  443 |
| worker  | gRPC     | 9090 |

Table: Ports by service. Tables with two or more rows sort by clicking a header.

Warning: Port 9090 is ==internal only==.[^fw]

[^fw]: The firewall drops it at the edge.

+++ Why gRPC for the worker?
Streaming, and generated clients for every [language][langs].
+++

[langs]: https://grpc.io/docs/languages/
````

### Linking into worlds

| Syntax | Meaning |
|---|---|
| `[[gateway.auth]]` | link that scrolls to the nearest preceding world and flies to the node |
| `[[gateway.auth\|the auth step]]` | same, with link text |
| `[[pay/gateway.auth]]` | node in the world with id `pay` |
| `![[pay/gateway]]` | embedded view framed on the node; `![[pay/]]` frames the whole world |
| `![[pay/gateway\|Caption]] {height: 40}` | with a caption; height in `vh` (default 42) |
| `[text](other.scope#section)` | link to another page; becomes `.html` in a built site |

Deep links: `page.html#heading-id`, `page.html#world`, `page.html#world/path.to.node`.

## Worlds

```text
::: Title {id: shop, dir: right, height: 70, hidden: true}
  …indented outline…
:::
```

World attributes: `id` (default: slug of the title; always set one), `dir` (`down` | `right`),
`height` (`vh`; default: as tall as needed, up to 62), `hidden` (`true`: not drawn in place, only through
`![[id/…]]` views; a hidden world with no view is a warning). Inside, **indentation is
containment**; `//` starts a comment line.

### Nodes

```text
[kind] id [signature] ["Label"] [#tag …] [{attr: value, …}] [@ ./other.scope]
```

- `id`: `[A-Za-z_$][A-Za-z0-9_$-]*`, unique among siblings. Without a known kind first, the
  first word is the id and the kind is `box`.
- `signature` after `fn`: `(a: T, b?: U): Result` or `-> Result`.
- `"Label"`: display text (default: the id).
- `> text` lines directly under a node: its **note** (inline markdown; `>` alone breaks a
  paragraph). Drawn small, readable as you zoom in.

| kind | aliases | look |
|---|---|---|
| `system` | | indigo |
| `service` | `svc`, `server` | blue |
| `agent` | | violet hexagon |
| `module` | `mod`, `package`, `pkg` | teal |
| `file` | | slate page |
| `class` | `type`, `struct` | amber |
| `fn` | `function`, `method`, `func` | monospace, rounded |
| `store` | `db`, `database` | green cylinder |
| `queue` | `topic`, `stream` | orange, drawn with its contents |
| `actor` | `person` | pink person |
| `external` | `ext` | gray, dashed |
| `ui` | `app`, `client` | cyan |
| `group` | | soft region, no border |
| `box` | | plain |

Concepts are kinds that draw how they behave. Use one when the box *is* that thing; a plain
`service` or `store` is right for everything else.

| kind | aliases | use it for |
|---|---|---|
| `batch` |  | Collects items and sends them together. |
| `scheduler` | `cron` | Starts work at set times. |
| `cache` |  | Keeps answers close, so the store is asked less often. |
| `replicas` |  | Copies one leader’s data to followers. |
| `shards` |  | Splits data by key, so no one store holds it all. |
| `quorum` | `consensus` | A write counts once most nodes agree. |
| `lock` | `mutex` | Lets one holder in at a time. |
| `balancer` | `lb`, `loadbalancer` | Spreads requests over equal copies. |
| `gateway` |  | The one way in: checks each request and sends it to the right service. |
| `cdn` |  | Serves copies from places near the user. |
| `socket` | `websocket` | A connection that stays open in both directions. |
| `rollout` | `canary` | Moves traffic to a new version a little at a time. |
| `breaker` |  | Stops calling a service that keeps failing. |
| `retry` |  | Tries again, waiting longer each time. |
| `limiter` | `ratelimiter` | Lets a request through only if there is a token for it. |
| `dedupe` |  | Remembers what it has seen, so a repeat does nothing. |
| `fanout` |  | Splits one request into parts and joins the answers. |
| `pipeline` |  | Passes work through stages, one after the other. |
| `pool` |  | A fixed number of workers or connections, used again and again. |
| `saga` |  | A change in several steps that can each be undone. |
| `scaler` | `autoscaler` | Adds copies as load rises and removes them as it falls. |

`queue`, `topic` (copies to subscribers) and `stream` (an ordered log) draw themselves too.
`{state: busy}` or `{state: failing}` shows a concept under load or broken (default `calm`).
A concept with boxes inside shows the boxes instead of its picture.

Node attributes:

| attr | values |
|---|---|
| `status` | `planned` (dashed) · `new` · `changed` · `deprecated` (struck through); badge + legend |
| `state` | `calm` `busy` `failing`: how a concept is drawn |
| `figure` | a concept's name (`pubsub` for `topic`, `log` for `stream`), or `none` |
| `src` | `"path"` or `"path:line"`, relative to the document; "Open source" in VS Code |
| `link` | a URL, offered in the inspector |
| `color` | `indigo` `blue` `sky` `violet` `purple` `teal` `emerald` `green` `lime` `slate` `gray` `neutral` `amber` `yellow` `orange` `red` `rose` `pink` `cyan`, or `#rrggbb` |
| `shape` | `box` `round` `cylinder` `pipe` `person` `hex` `note` |
| `layout` | `flow` (layered by edges) `grid` `row` `column` |
| `dir` | `down` `right` (children's flow) |
| `open` | `true`: always show the interior |

### Edges

```text
a -> b "label"      call (sync)
a ~> b "label"      event / async (dashed)
a => b "label"      data flow (heavy)
a -- b "label"      association (no arrowhead)
a <-> b "label"     two-way
a -> b -> c         chain
  -> b              under a node: from the enclosing node
a -> b {style: dotted, color: red, weight: 2}   style: solid | dashed | dotted
```

Edges may connect any two nodes at any depth; when an end is not visible, the edge folds onto
its nearest visible ancestor and parallel edges merge with a count.

### References

`a.b.c`: the first segment is looked up among the children of the current scope, then each
enclosing scope up to the root; failing that, any node in the world with that unique id. Later
segments are children (or a unique descendant). Unresolved references are errors.

### Styles, kinds, tours, mounts

````scope
::: Shop {id: shop}
style #critical { color: red }
style service   { shape: round }
kind lambda     { color: orange, shape: hex }

actor user "Customer"
ui web "Storefront"
service api "API" #critical
  lambda thumbs "Thumbnailer"
  store db "Orders DB"

user -> web -> api
api ~> thumbs "image.uploaded"
api => db

tour checkout "Place an order"
  user          A customer presses *Buy*.
  web -> api    The storefront posts the cart.
  api.db        The order is stored before we answer.
:::
````

- `style <kind | #tag> { attrs }` and `kind <name> { attrs }` live at indent 0 inside the
  world. Precedence: built-in kind < `style <kind>` < `style #tag` < the node's own `{}`.
- `tour <id> "Title"`, then indented steps: `ref caption` or `a -> b caption` (frames both
  ends and animates the flow; the edge need not exist). Viewers step with ← / →, `t` starts.
- `service billing @ ./billing.scope` mounts the first world of another file as the node's
  children (CLI, site builder and VS Code resolve it). Its styles, kinds and tours are hoisted.
  A mounted file without a `title` is a fragment: built, but not listed in a site's navigation.

## Mistakes to avoid

| Written | Problem | Write |
|---|---|---|
| `service my.api`, `service 3scale`, `service Order API` | ids have no dots or spaces and do not start with a digit | `service my_api "my.api"` |
| `lambda resize "Resize"` | unknown kind | declare it first (`kind lambda { color: orange }`), or use a built-in kind |
| `fn map<T>(xs: T[]): T[]` | no type parameters after the name | `fn map(xs: T[]): T[]` |
| `service api // the API` | a comment needs its own line | `// the API` on the line above |
| `a --> b`, `a -->\|x\| b` | Mermaid arrows | `a -> b "x"` |
| `api -> db` with two nodes called `db` | the short name is ambiguous | `api -> orders.db` |
| `{tech: "Go"}` | unknown attributes do nothing | put it in the note |
| `> note` at the left edge | a note belongs to the node above it | indent it under the node |

## What `scope check` reports

**Errors** (exit code 1): a line it cannot read, an edge or tour step to an unknown node, an
embedded view of an unknown world or node, an edge without a source outside a node, an unclosed
world, a mount that is missing, has no world or includes itself.

**Warnings:** a `[[link]]` to an unknown world or node; a `src` file that does not exist; a link to a
missing `.scope` page; an unknown attribute, status, color, shape or layout; a duplicate id among
siblings; a note not under a node; a hidden world with no view; an unclosed code block, `+++` section
or front matter; a heading id used twice; a footnote defined twice or never used.
