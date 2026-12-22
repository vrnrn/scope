# The Scope format — v0.1

A `.scope` file is a readable text document that carries **zoomable worlds**:
architecture diagrams of unbounded depth. Prose reads like a clean note; a
diagram reads like an outline. Zooming into any box reveals what is inside
it, all the way down to individual functions and what they do.

The design rule: **one tree, infinitely many views.** You never draw a
"level 2 diagram". You write the tree once, and the zoom level decides
what is visible.

---

## 1. Document

```
---
title: Payments Platform
author: Ada Lovelace
date: 2026-12-01
status: draft
theme: auto            # auto | light | dark
---

# Heading

Prose with **strong**, *emphasis*, `code`, [links](https://x.y) and
[[gateway.auth]] — a link that flies the diagram camera to a node.

::: Payments platform
...world...
:::

![[payments/gateway|The gateway, up close]]
```

### 1.1 Front matter
Optional. If the first line is `---`, lines up to the next `---` are
`key: value` pairs. Values may be quoted (`"…"` or `'…'`); an unquoted value
ends at ` #` (a comment). `[a, b]` is read as the list `a, b`.

| key           | meaning                                                         |
|---------------|-----------------------------------------------------------------|
| `title`       | page title; rendered as the heading when the page has no `#` H1 |
| `description` | one-sentence summary, rendered as a lead paragraph under the title |
| `author`      | byline                                                          |
| `date`        | byline; `YYYY-MM-DD` is shown in the reader's locale            |
| `status`      | a badge (`draft`, `review`, `accepted`, `deprecated`, …)        |
| `tags`        | comma-separated labels, rendered as chips                       |
| `toc`         | `false` hides the contents sidebar                              |
| `theme`       | `auto` \| `light` \| `dark`                                     |
| `order`       | a number used to sort pages in a built site                     |

When any of title, description, author, date, status or tags is present, the
renderer draws a document header. If the document *starts* with an H1, that H1
becomes the header's title. An unclosed front matter block is a warning.

### 1.2 Prose blocks
| Syntax                    | Block           |
|---------------------------|-----------------|
| `#` … `######` text       | heading (trailing `#`s are dropped; `{#id}` at the end sets the id, §1.8) |
| text, then `===` or `---` | setext heading, level 1 or 2 (the underline must directly follow the text) |
| `- item` / `* item` / `+ item` | bullet list |
| `1. item` / `1) item`     | numbered list (keeps its start number) |
| `- [ ] item` / `- [x] item` | task item     |
| `Term` then `: definition` | definition list |
| `> text`, `>> text`       | quote; quotes nest |
| `Note: text` / `> Note: text` | callout (§1.3) |
| ```` ```lang caption ```` … ```` ``` ```` | code (§1.5) |
| `---`, `***`, `___`       | rule (`---` directly under text is a setext heading instead) |
| `\| a \| b \|` rows       | table (§1.10)    |
| `+++ Summary` … `+++`     | collapsible section (§1.12) |
| `[id]: url "title"`       | link reference definition, never rendered (§1.4) |
| `[^id]: text`             | footnote definition (§1.11) |
| `![alt](src "title")` alone in a paragraph | figure (§1.6) |
| `![[ref]]` alone in a paragraph | embedded view (§1.7) |
| blank-line separated text | paragraph       |
| `<!-- … -->` (may span lines) | comment, never rendered |

**Lists** nest by indentation: a line indented at least two spaces past its
item's marker belongs to that item. Plain lines directly under an item continue
its text; anything else (a nested list, a code fence, a quote, a paragraph after
a blank line) becomes the item's nested blocks. A blank line between items keeps
the list going when the next line is another item at the same indent.

**Definition lists** are a line of text immediately followed by one or more lines
that start with `: `. Each `: ` line is one definition; an indented line
continues the definition above it. Entries separated only by blank lines form one
list.

**Quotes** are consecutive lines starting with `>`. Their contents are parsed as
blocks, so an empty `>` line separates paragraphs, quotes can hold lists and
code, and `>>` (or `> >`) opens a quote inside the quote.

**Paragraphs** are consecutive lines of text, joined with spaces. A line that ends
with two or more spaces, or with a backslash, ends with a hard line break instead.

**Escapes.** A backslash before any ASCII punctuation character makes it literal,
at block level too: `\# not a heading`, `\- not a list`, `1\. not a list`,
`\+++`, `\[^1]`. A backslash before anything else (as in `C:\Users`) is kept.

### 1.3 Callouts
A paragraph — or a `>` quote — whose text begins with one of these labels is a
callout. The label is removed from the body.

| label         | use for                                       |
|---------------|-----------------------------------------------|
| `Note:`       | background the reader may skip                |
| `Tip:`        | a shortcut or a better way                    |
| `Important:`  | something the reader must not miss            |
| `Warning:`    | consequences that are easy to overlook        |
| `Danger:`     | data loss, outages, security                  |
| `Decision:`   | a decision and its reasoning                  |

Labels are case-sensitive and may be bold (`**Note:**`). The quote form allows
several paragraphs:

```
> Decision: We store events, not state.
>
> Replaying the log rebuilds any view we need later.
```

GitHub's `> [!NOTE]` form is also accepted (`[!CAUTION]` maps to danger).

### 1.4 Inline
| Syntax | Result |
|---|---|
| `**strong**` / `__strong__` | strong |
| `*em*` / `_em_` | emphasis (`_` only at word boundaries, so `snake_case` is plain) |
| `***both***` / `___both___` | strong emphasis |
| `~~strike~~` | strikethrough |
| `==mark==` | highlight |
| `` `code` `` | code; a run of *n* backticks is closed by the next run of exactly *n* |
| `[text](url)`, `[text](url "title")`, `[text](<url with spaces>)` | link |
| `[text][id]`, `[text][]`, `[id]` | reference link, resolved against `[id]: url "title"` definitions |
| `![alt](src "title")`, `![alt][id]` | image |
| `<https://…>`, `<mailto:…>`, `<name@host.tld>` | autolink |
| bare `http://` / `https://` URL | autolink; trailing punctuation is excluded and a closing parenthesis is kept only when balanced |
| `[^id]` | footnote reference (§1.11) |
| `[[ref]]`, `[[ref\|text]]`, `[[world/ref]]` | a link that flies a diagram's camera to a node |
| `\*` | a literal `*` (any ASCII punctuation) |

**Reference definitions** — `[id]: url`, optionally followed by `"title"`,
`'title'` or `(title)` — may appear anywhere in the document outside code and
worlds, before or after their uses. Labels match case-insensitively. The first
definition of a label wins; definitions are never rendered. A `[text][id]` whose
label is not defined is left as written.

A `[[ref]]` without a world id resolves against the nearest preceding
world in the document (or the first world if none precedes it).

Links whose scheme is not `http`, `https`, `mailto` or `tel` are neutralised.
Image sources additionally allow `data:image/{png,jpeg,gif,webp,avif};base64`.

### 1.5 Code
```` ```lang caption ```` — the word after the language is an optional caption,
usually a file name (quote it if it has spaces). Code inside a list item may be
indented with the item. An unclosed fence is a warning; the rest of the file
becomes code.

Highlighted languages: `ts`/`tsx`/`js`/`jsx`, `json`, `python`/`py`, `go`,
`rust`/`rs`, `sh`/`bash`/`shell`/`zsh`/`console`, `yaml`/`yml`, `sql`, and
`scope` (kinds, arrows, notes, strings, `#tags`, `{attributes}`, `//`
comments, `[[refs]]`). Other languages render unhighlighted. Every code block
has a copy button.

### 1.6 Images and figures
`![alt](src "title")` is an inline image. A paragraph that holds only an image
becomes a figure whose caption is the title, or the alt text when there is no
title.

### 1.7 Embedded views
A paragraph that is only

```
![[ref]]
![[world/ref]]
![[world/ref|Caption]]
![[world/ref|Caption]] {height: 40}
```

becomes a live figure of a world whose home view frames that node. The world is
resolved like a `[[ref]]`: by id, else the nearest preceding world, else the
first. An empty ref (`![[relay/]]`) shows the whole world. The caption defaults to
the node's label (or the world's title). `height` is in `vh`, default 42.
An unknown world or node is an error diagnostic on the view's line.

The same world may be shown by any number of views; editing the world updates
all of them. A world marked `{hidden: true}` (§2) is shown *only* through its views.

### 1.8 Headings, contents and deep links
Headings get ids (slug of the text, de-duplicated with `-2`, `-3`, …). End a
heading with `{#custom-id}` to choose the id yourself (`## Getting started {#start}`);
a custom id that is already taken is a warning and gets a suffix. Headings from
level 2 down have an anchor link that appears when the heading is hovered or the
link is focused; its `#` is drawn by the stylesheet, so it is never part of copied
text. A contents sidebar listing the `##` and `###` headings appears
when the page has at least three of them, the container is at least 1120px wide,
and `toc` is not `false`. It highlights the section being read.

Deep links:

| fragment          | effect                                              |
|-------------------|-----------------------------------------------------|
| `#heading-id`     | scrolls to the heading                              |
| `#world`          | scrolls to the world and frames all of it           |
| `#world/path`     | scrolls to the world and flies its camera to the node |

A heading id wins over a world id when both match. Each viewer's "copy link"
control produces a `#world/path` link.

### 1.9 Printing
Printing hides the viewer chrome, the contents sidebar and copy buttons, keeps
figures, code blocks, tables and callouts on one page where possible, opens
collapsed sections, and replaces each live diagram with a picture of what it
currently shows.

### 1.10 Tables
```
| Service | Owner    | Requests/s |
|:--------|:--------:|-----------:|
| Gateway | Platform |     12,400 |

Table: Peak load last quarter.
```

A table is a header row followed by a delimiter row with the same number of
cells. The leading and trailing pipes are optional, but the header or delimiter
row must contain a pipe. In the delimiter row, `:---` aligns a column left,
`:---:` centres it and `---:` aligns it right. Body rows continue until a blank
line or a line without a pipe; missing cells are empty and extra cells are
dropped. A table may have no body rows. `\|` is a literal pipe inside a cell, and
cells hold any inline markup, including `[[refs]]`.

A paragraph starting with `Table: ` directly after the table (one blank line
allowed) is its caption.

Readers can sort a table with two or more rows by clicking (or pressing Enter or
Space on) a column header: ascending, then descending. Numbers — with signs,
currency symbols, thousands separators, units or `%` — sort numerically and before
text; text sorts case-insensitively and numeric-aware (`node9` before `node10`);
empty cells sort last. Headers that contain a link are not sort buttons. Wide
tables scroll horizontally inside their frame instead of widening the page.

### 1.11 Footnotes
```
Replay rebuilds any view.[^replay]

[^replay]: As long as the log is kept forever.
    Indented lines continue the footnote, and may hold more paragraphs.
```

A footnote reference `[^id]` becomes a superscript number. Footnotes are numbered
in the order they are first referenced and listed in a "Footnotes" section at the
end of the document, each with links back to its references. Definitions may
appear anywhere. A reference to an undefined footnote is left as written; a
definition that is never referenced is a warning, and so is a second definition of
the same id.

### 1.12 Collapsible sections
```
+++ Why not YAML?
Any blocks: paragraphs, lists, code, callouts, embedded views.
+++
```

A line starting with three or more `+` opens a collapsed section; the rest of the
line is its summary (default "Details"). A line holding exactly the same run of
`+` closes it, so a longer run (`++++`) can contain a shorter one. `+` lines inside
code fences do not count. An unclosed section is a warning and runs to the end of
the document.

---

## 2. Worlds

A world is opened by a line starting with `:::` followed by a title and
optional attributes, and closed by a line that is exactly `:::`.

```
::: Payments platform {id: pay, dir: right, height: 70}
```

World attributes: `id` (default: slug of title), `dir` (`down`|`right`,
default direction for the top level), `height` (inline viewport height in
`vh`; by default as tall as the diagram needs, up to 62), `hidden` (`true`: see below).

A **hidden** world (`{hidden: true}`) is not drawn where it is written. It exists
to be shown through embedded views (§1.7): `![[world/path]]`, or `![[path]]` after
it, since it is still the nearest preceding world. `[[world/ref]]` links and
`#world/path` deep links to a hidden world fly the camera of its first embedded
view; with no view they do nothing. A hidden world that no view shows is a warning.

Inside a world, **indentation is containment** (any consistent indent; tabs
count as 4 spaces). Lines beginning with `//` are comments.

### 2.1 Nodes

```
[kind] id [signature] ["Label"] [#tag ...] [{attr: value, ...}]
```

* `kind` — optional. One of the built-in kinds below, or any name declared
  with `kind` (§2.6). If the first word is not a known kind, it is the id
  and the kind is `box`.
* `id` — `[A-Za-z_$][A-Za-z0-9_$-]*`. Unique among siblings.
* `signature` — only meaningful after `fn`: a balanced `(...)` group plus an
  optional `: ReturnType` (or `-> ReturnType`). Brackets in the return type are
  balanced, so `: { ok: boolean }` and `: Map<K, V>` work; a trailing `{...}`
  that ends the line is the attribute block. Rendered monospace.
* `"Label"` — display text (default: the id). `\"` and `\\` escape a quote and a backslash.
* `#tag` — style classes (§2.6).
* `{...}` — attributes (§2.5).

Built-in kinds:

| kind       | aliases             | meaning / default look              |
|------------|---------------------|-------------------------------------|
| `system`   |                     | a whole system — indigo             |
| `service`  | `svc`, `server`     | deployable process — blue           |
| `agent`    |                     | autonomous worker/agent — violet    |
| `module`   | `mod`, `package`, `pkg` | code module / package — teal    |
| `file`     |                     | source file — slate                 |
| `class`    | `type`, `struct`    | type — amber                        |
| `fn`       | `function`, `method`, `func` | function — neutral, mono   |
| `store`    | `db`, `database`    | persistence — green, cylinder       |
| `queue`    | `topic`, `stream`   | messaging — orange, with a figure   |
| `actor`    | `person`            | human / client — pink, rounded      |
| `external` | `ext`               | third party — gray, dashed          |
| `ui`       | `app`, `client`     | user interface — cyan               |
| `group`    |                     | soft region, no border              |
| `box`      |                     | plain                               |

### 2.1.1 Concepts — kinds drawn by what they do

These kinds draw a small figure of how they behave above their label. `queue`,
`topic` and `stream` are the same kind (`queue`) with different figures.

| kind | aliases | shows |
|---|---|---|
| `queue` |  | Holds work until a worker is free. |
| `topic` |  | Copies every message to each subscriber. |
| `stream` |  | Keeps messages in order. Each reader remembers its own place. |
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

`{state: calm | busy | failing}` picks what the figure shows; the default is
`calm`. `{figure: <name>}` gives any box a figure and `{figure: none}` takes it
away. Figure names are the kind names, except `pubsub` (`topic`) and `log`
(`stream`). An explicit `shape` replaces the figure unless `figure` is set too.
A container shows its children and never a figure.

A figure stands still until its box is pointed at, selected, or part of the
current tour step, and never moves for readers who ask for reduced motion.

A document that declares a kind with one of these names (other than `queue` and
its aliases) uses its own declaration, without the figure.

### 2.2 Notes — detail that appears as you zoom

Lines starting with `>` directly under a node are its **note**, inline
markdown allowed. Consecutive `>` lines join; an empty `>` breaks a paragraph.

Notes are drawn at a fraction of the label size, so they are unreadable
at overview and become readable as you approach. That is the point:
**the zoom level is the level of detail.**

```
fn verifyToken(jwt: string): Claims
  > Validates the RS256 signature against the cached JWKS.
  > Rejects tokens older than `maxAge`.
```

### 2.3 Edges

```
a -> b "label"            sync call
a ~> b "label"            async / event (dashed)
a => b "label"            data flow (heavy)
a -- b "label"            association (no arrowhead)
a <-> b "label"           two-way
a -> b -> c               chain
```

Under a node, an edge line may omit its source: `-> billing.charge`
means "from the enclosing node".

Edges may be written at any depth and may connect any two nodes in the
world, at any depth. When an endpoint is not visible at the current zoom,
the edge **folds** onto its nearest visible ancestor; parallel folded edges
merge into one bundle with a count.

### 2.4 References

A reference is a dotted path `a.b.c`. Resolution:
1. The first segment is looked up among the children of the current scope,
   then its parent's children, and so on up to the world root.
2. Failing that, a node anywhere in the world whose id is unique matches.
3. Each further segment is looked up in the children of the previous match,
   falling back to a unique descendant with that id.

Unresolved references are reported as diagnostics with line numbers.

### 2.5 Attributes

| attr     | values                                        |
|----------|-----------------------------------------------|
| `color`  | named hue (`blue`, `teal`, …) or `#rrggbb`    |
| `shape`  | `box` `round` `cylinder` `pipe` `person` `hex` `note` |
| `layout` | `flow` (layered by edges) `grid` `row` `column` |
| `dir`    | `down` `right` — flow direction of children   |
| `open`   | `true` — always show interior (no fold)       |
| `status` | `planned` (dashed, translucent) `new` `changed` `deprecated` (label struck through) — shown as a badge and in the legend |
| `state`  | `calm` `busy` `failing` — what the figure of a concept shows (§2.1.1) |
| `figure` | a figure name, or `none` (§2.1.1)             |
| `src`    | `path` or `path:line` of the code this node stands for, relative to the document. Shown in the inspector; hosts that can open files (VS Code) offer "Open source" |
| `link`   | an `https://` URL, offered in the inspector |

Edge attributes: `color`, `style` (`solid` `dashed` `dotted`), `weight`.

### 2.6 Styles and kinds

At indent 0 inside a world:

```
style #critical { color: red }
style service   { shape: round }
kind  lambda    { color: orange, shape: hex }     // declares a new kind
```

Precedence (lowest → highest): built-in kind, `style <kind>`, `style #tag`
(in tag order), the node's own `{}`.

### 2.7 Tours

```
tour checkout "How a checkout flows"
  user                   A customer submits the payment form.
  platform.gateway       TLS ends here; the request is authenticated.
  gateway.auth.verify    The token is checked against cached keys.
```

A tour is an ordered list of camera stops. Each step is a reference
followed by caption text (inline markdown). Viewers step through tours
with ←/→, flying the camera from stop to stop.

A step may also be an edge, written with any arrow:

```
tour request "Follow one request"
  user -> gateway            The request arrives over HTTPS.
  scheduler.enqueue -> jobs  Each step goes onto the job queue.
```

The camera frames both ends, the connection between them is highlighted
with an animated flow, and everything else recedes. The edge does not have
to exist in the world.

### 2.8 Mounting other files (CLI / VS Code)

```
service billing @ ./billing.scope
```

`@ path` mounts the first world of another file as the node's children
(textual inclusion, recursively; cycles and missing files are reported). The
mounted world's `style`/`kind` lines are hoisted to the host world, and its
tours are hoisted with their steps prefixed by the mount node's path.

Resolution lives in `@scope/core` as `expandMounts(file, host)`, where `host`
supplies `read` and `resolve`. The CLI and VS Code use the file system; in
browsers pass `{ mounts: { host, file } }` to `Scope.render` with prefetched
files.

---

## 3. Rendering contract

* A world is laid out **bottom-up**: each container lays out its children
  in its own local coordinate frame; the container's box is sized from
  its kind and complexity, and the interior is scaled to fit. Every level is
  therefore a self-similar copy of the format.
* A container's interior fades in once its children's labels reach a
  legible size on screen. Before that, it shows its label and a summary.
* Edges fold to visible ancestors (§2.3).
* Edges between containers follow the corridor the layout reserves for that
  pair of containers, then run along free lanes inside each container,
  level by level, to their endpoint, so they bundle instead of crossing
  unrelated boxes. All edges are orthogonal with rounded corners.
* Edge labels are placed where they do not overlap boxes or other labels;
  a label that fits nowhere is omitted (the inspector lists every
  connection). Folded bundles show their count as a badge.
* Detail appears when it is legible: labels, signatures and notes fade in
  as they reach a readable size, and are not drawn before.
* Edges that do not touch the part of the world you are zoomed into, or the
  node you are hovering or have selected, recede.
* Layout is deterministic: same text → same picture.
