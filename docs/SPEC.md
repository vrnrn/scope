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
theme: auto            # auto | light | dark
---

# Heading

Prose with **strong**, *emphasis*, `code`, [links](https://x.y) and
[[gateway.auth]] — a link that flies the diagram camera to a node.

::: Payments platform
...world...
:::
```

### 1.1 Front matter
Optional. If the first line is `---`, lines up to the next `---` are
`key: value` pairs. Known keys: `title`, `theme`, `description`.

### 1.2 Prose blocks
| Syntax                    | Block           |
|---------------------------|-----------------|
| `#` … `######` text       | heading         |
| `- item` / `* item`       | bullet list     |
| `1. item`                 | numbered list   |
| `> text`                  | quote           |
| ```` ``` ```` lang … ```` ``` ```` | code     |
| `---`                     | rule            |
| `\| a \| b \|` rows       | table           |
| blank-line separated text | paragraph       |
| `<!-- … -->` (may span lines) | comment, never rendered |

Inline: `**strong**`, `*em*`, `` `code` ``, `[text](url)`, `[[ref]]`,
`[[ref|text]]`, `[[world/ref]]` (target a specific world by id).

A `[[ref]]` without a world id resolves against the nearest preceding
world in the document (or the first world if none precedes it).

---

## 2. Worlds

A world is opened by a line starting with `:::` followed by a title and
optional attributes, and closed by a line that is exactly `:::`.

```
::: Payments platform {id: pay, dir: right, height: 70}
```

World attributes: `id` (default: slug of title), `dir` (`down`|`right`,
default direction for the top level), `height` (inline viewport height in
`vh`, default 62).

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
| `queue`    | `topic`, `stream`   | messaging — orange, pipe            |
| `actor`    | `person`            | human / client — pink, rounded      |
| `external` | `ext`               | third party — gray, dashed          |
| `ui`       | `app`, `client`     | user interface — cyan               |
| `group`    |                     | soft region, no border              |
| `box`      |                     | plain                               |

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
* Layout is deterministic: same text → same picture.
