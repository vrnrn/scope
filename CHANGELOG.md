# Changelog

## Unreleased

**Connectors**
- Edges no longer run along the borders of boxes. An edge leaves a box straight, turns in the gap
  between rows and arrives straight, however far to the side its other end is.
- Edges that turn in the same gap each get a lane, ordered to cross as little as possible, and the
  gap grows to hold them. Edges that share a lane inside a box are drawn side by side.
- Edges aim at each other's ends, so many of them are now a single straight line.
- Labels stay off the borders of the boxes they pass, and an edge that enters a box from above breaks
  around the words in its header.

**Boxes**
- Contents keep the same margin from the header, the sides and the bottom of their box, and a box
  closes in on contents that do not fill it.

**Viewer**
- Selecting a box frames it beside the detail panel instead of underneath it; tours leave room for
  their caption.
- On a phone, swiping over a diagram scrolls the page. Tap it, or use two fingers, to move inside.
- A diagram without a `height` is as tall as it needs to be, and the overview stays fitted when the
  window changes size.
- What you select stays highlighted wherever the pointer rests. Search opens in front of the panel,
  Escape updates the panel, and the breadcrumbs name the box you selected.

**Text and theme**
- Notes and labels stay inside their boxes in fonts with optical sizes. Apple's system font is
  wider per unit when it is small, and boxes were sized for its large cut.
- A long signature widens its box, then ends in an ellipsis. It used to run past the edge.
- `--scope-tint` makes boxes take more of their kind's colour.
- A new website, which dives through a map of Scope's own source.

## 0.2.1

- Edges hold still while you pan. Routes no longer trade sides around a box with free lanes on
  both sides, or open and close hairline lanes against a container's header.
- Dimming of edges outside the focus fades instead of popping as the focus changes.
- An edge whose two ends are both just off screen is still drawn when its line crosses the view.
- The VS Code extension is published as `vrnrn.scope-vscode` on the Marketplace and Open VSX.

## 0.2.0

**Diagrams that stay calm as they grow**
- Edges are orthogonal with rounded corners at every depth. Between containers they follow
  the corridor the layout reserves, then descend level by level along free lanes, so they
  bundle instead of crossing unrelated boxes.
- Edge labels are placed where they fit and dropped where they don't; folded bundles show a count.
- Text appears once it can be read. Nothing is greeked.
- Edges unrelated to what you are looking at recede; pointers to off-screen connections
  appear only for the node you hover or select.

**Exploring**
- Inspector: a node's detail, its incoming and outgoing connections, `src` and `link`.
- Tours can follow an edge (`a -> b caption`), animating the flow.
- Search with a result list, a legend, a keyboard reference, copy link, PNG export.
- Node statuses: `planned`, `new`, `changed`, `deprecated`.

**Documents**
- Embedded views (`![[world/path]]`) and hidden worlds that only appear through them.
- Callouts, footnotes, reference links, setext headings, `==mark==`, collapsible sections,
  definition and task lists, images, highlighted code with copy, sortable aligned tables
  with captions, heading anchors, a contents sidebar, deep links, print styles.

**Tools**
- `scope init`, folder builds into a site with navigation and search, `scope serve <dir>`,
  `scope gen` adds `src` links.
- VS Code: the new syntax, open source from the inspector.
- An agent skill in `skills/scope`.

## 0.1.0

First release: the format, the parser and nested layout, the infinite-depth canvas viewer,
the CLI (`build`, `check`, `serve`, `gen`) and the VS Code extension.
