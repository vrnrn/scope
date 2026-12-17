# Changelog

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
