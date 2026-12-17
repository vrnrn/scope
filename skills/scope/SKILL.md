---
name: scope
description: Write and maintain Scope documents (.scope), a text format for architecture docs with diagrams you can zoom into, and build them into a searchable docs site. Use whenever someone asks you to document a system, an architecture or a codebase; to draw an architecture, system, service or component diagram; to explain how a repository fits together or onboard someone onto it; to write a design doc, RFC, ADR or technical overview; or to create, edit, check or publish .scope files. Also use when a repository already contains .scope files, a `scope` command or a docs folder built with Scope.
---

# Scope

A `.scope` file is prose that reads like Markdown, plus **worlds**: diagrams written as an
indented outline. Indentation is containment, so one world can go from the whole system down
to single functions. The reader zooms, and the zoom level sets the level of detail. Prose can
link to any box (`[[api.auth]]`) and embed live views of the world framed on one part
(`![[shop/api.auth]]`).

Before writing, open the reference you need:

- Syntax, complete and compact: [references/format.md](references/format.md)
- Patterns (service map, request tour, data model, codebase map, design doc, ADR):
  [references/recipes.md](references/recipes.md)
- Every command and flag: [references/cli.md](references/cli.md)

## Get the CLI

Check first whether the project has it (`scope` on the PATH, a `devDependency`, or a checkout).

```bash
npx @vrnrn/scope --help            # run without installing (Node >= 22)
npm install -g @vrnrn/scope        # or install the `scope` command
```

From a checkout of the Scope repository: `npm run build` once at the root, then
`node packages/cli/dist/scope.mjs <command>` (or `npm run scope -- <command>`).

## Workflow

1. **Map the code.** For an existing repository, start from a generated map instead of a blank
   page: `scope gen . -o docs/map.scope`. It draws packages, folders, files, classes and
   functions with their signatures, doc comments, import and call edges, and `src` links.
2. **Curate.** Generated maps are complete, not readable. Write the document readers need as a
   separate, hand-written world: name the 5–9 parts that matter at the top level, nest the
   rest, and keep the generated map as a reference page (or mount parts of it with `@ path`).
   Re-running `gen` only replaces its own `// scope:gen:begin … end` block.
3. **Write the prose.** Explain the system in sections. Refer to boxes with `[[ref]]`, and show
   the part each section is about with an embedded view, `![[world/path|Caption]]`, instead of
   drawing another diagram.
4. **Check.** `scope check docs/` until it reports `0 errors`. Fix warnings too unless there
   is a reason not to (an unused hidden world, a link to a page that is not written yet).
5. **Publish.** `scope serve docs/` while writing (live reload), `scope build docs/ -o site/`
   for a static site with navigation and search, or `scope build page.scope` for one
   self-contained HTML file.

## Rules that keep documents good

1. **One world, many views.** Describe a system once. Every other figure is an embedded view
   of that world (`![[shop/payments]]`), so the pictures can never disagree. Use
   `{hidden: true}` on a world that should only appear through its views.
2. **Detail goes in notes.** A `>` line under a node is drawn small and becomes readable as
   the reader zooms in. Put the "what does this do and why" there, not in the label. Labels
   stay short nouns.
3. **Edges at the right level.** Connect the most specific nodes you know (`checkout.charge
   -> payments.api`); the viewer folds edges onto whatever is visible. Do not also draw the
   same edge between the parents. Label edges with what flows (`"orders"`, `"HTTPS"`), and use
   the arrow that says how: `->` call, `~>` async event, `=>` data, `--` association.
4. **Say what is real.** Mark parts with `{status: planned | new | changed | deprecated}`;
   in design docs this is how readers see the proposal against what exists. Give code-backed
   nodes `{src: "path/file.ts:42"}`.
5. **Tours follow a request.** A tour is a story: one request or job from the outside in,
   one step per hop, edge steps (`web -> api  caption`) for the hand-offs. Four to eight steps.
6. **Keep ids stable.** Links, embedded views, tours and deep links (`page.html#world/path`)
   all use ids. Rename the label (`service api "Public API"`), not the id. Give every world
   an explicit `{id: …}`.
7. **Front matter for every page.** `title`, a one-line `description`, `status` for design
   docs. Pages that only exist to be mounted need no title (they become fragments, not pages).
8. **Run `scope check` until it says 0 errors** before you hand the work back, and say how
   many warnings remain and why.

## What to tell people

- Open a document with `scope serve file.scope` (or the folder) and zoom with the scroll wheel
  or pinch; `t` starts the tour.
- The VS Code extension gives a live preview, outline, completion, diagnostics and
  click-to-source; ```` ```scope ```` fences also render in Markdown previews there.
- A built site is plain static files: host the output folder anywhere.
