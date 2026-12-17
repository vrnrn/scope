# Scope — product plan for launch (v0.2)

## Who it is for

| Who | What they are doing | What they need from Scope |
|---|---|---|
| **The author** — a staff engineer writing a design doc, RFC or architecture overview | Explaining a system to reviewers and future readers | A doc format that is as pleasant as Markdown, diagrams that never turn into spaghetti, and a review story (plain text, diffs, CI check) |
| **The newcomer** — an engineer onboarding onto a codebase | Finding their way around | A map generated from the repo, search, "what talks to this?", jumping from a box to its source |
| **The docs owner** — whoever keeps the team's docs site alive | Publishing many pages | One command that turns a folder into a site with navigation, search and deep links |
| **The integrator** — a tool builder | Embedding diagrams in their product | A small library with a stable API and no dependencies |

## What they want, and what we ship

Ranked by how often the want comes up and how badly it hurts today.

1. **"My diagram is a mess once it has more than 20 boxes."**
   Semantic zoom already hides depth. v0.2 removes the rest of the noise:
   - edges route along the corridors the layout reserves between containers, so related edges bundle together instead of cutting across unrelated boxes;
   - edge labels are placed without collisions, and dropped rather than overlapped;
   - edges that have nothing to do with what you are looking at recede;
   - the "where does this go" pills only appear for the node you are hovering or have selected;
   - no greeked text — detail appears when it can be read, not before.
2. **"I want to show the part of the system this section is about."**
   Embedded views: `![[data]]` puts a live window framed on that node inline in the prose. One world, many figures.
3. **"What talks to this?"**
   Clicking a node opens an inspector: its detail, its incoming and outgoing connections (each one clickable), and links to its source.
4. **"Walk me through a request."**
   Tour steps can be edges (`gateway -> orchestrator  Plans the request`). The camera frames both ends and the flow animates along the edge.
5. **"It has to be a real document."**
   Callouts, syntax-highlighted code, images, nested and task lists, definition lists, strikethrough, autolinks, heading anchors, an automatic table of contents, and a document header built from front matter (author, date, status).
6. **"I want to send someone a link to *this*."**
   Deep links: `page.html#relay/data.postgres` opens the page and flies to the node. The viewer has a copy-link button.
7. **"We have more than one page."**
   `scope build docs/ -o site/` builds a site: a navigation sidebar, search across every page and every node, and rewritten cross-page links.
8. **"I need it in a slide / on paper."**
   PNG export of the current view, and print styles that keep the figures.
9. **"What do the colours mean?"**
   A legend generated from the kinds and edge styles the world actually uses.
10. **"Which parts are new, planned or going away?"**
    `{status: planned|new|changed|deprecated}` on any node gives it a badge and a matching look.
11. **"Take me to the code."**
    `{src: path:line}` and `{link: url}` attributes. `scope gen` emits `src` for every file and function. The VS Code preview opens the file.
12. **"Getting started has to take a minute."**
    `scope init` writes a starter document that teaches the format by example.

## Not now

Math, footnotes, collaborative editing, SVG export, a hosted service.

## v0.2 syntax decisions (binding for all packages)

### Document

- **Front matter keys:** `title`, `description`, `author`, `date`, `status`, `tags` (comma-separated), `toc` (`false` hides the contents sidebar), `theme`, `order` (a number used for sorting site pages).
- **Callouts:** a paragraph, or a `>` quote, whose text begins with one of `Note:`, `Tip:`, `Important:`, `Warning:`, `Danger:` or `Decision:`. In the quote form an empty `>` line separates paragraphs. The label is removed from the body.
- **Lists:** nest by indentation of at least two spaces past the parent marker. Task items are written `- [ ] text` and `- [x] text`.
- **Definition lists:** a line of text immediately followed by one or more lines that start with `: ` (term, then definitions).
- **Images:** `![alt](src "title")`. A paragraph that holds only an image becomes a figure whose caption is the title, or the alt text when there is no title.
- **Embedded view:** a paragraph that is only `![[ref]]`, `![[world/ref]]` or `![[world/ref|Caption]]`, optionally followed by `{height: 40}`, becomes a live figure whose home view is that node. An empty ref (`![[relay/]]`) means the whole world.
- **Inline additions:** `~~strike~~`, bare `https://` URLs become links.
- **Code fences:** ```` ```lang title ```` — the word after the language is an optional caption, usually a filename. Highlighting covers ts/js, json, python, go, rust, sh, yaml, sql and scope. Code blocks get a copy button.
- **Headings** get anchor links. A contents sidebar appears when the page has at least 3 `##`/`###` headings and the container is wide enough.
- **Deep links:** `#heading-id` scrolls to a heading. `#world/path` scrolls to that world and flies its camera to the node; `#world` alone frames the whole world.

### Worlds

- **Node attributes:**
  - `status`: `planned` | `new` | `changed` | `deprecated`
  - `link`: a URL
  - `src`: `path` or `path:line`, relative to the document
- **Tour steps** may be edges: `a -> b caption`.
