# Scope for VS Code

Scope is a plain-text document format for **infinitely nested, semantically zoomable
architecture diagrams**. You write the tree once — systems, services, modules, files, functions — and the
zoom level decides what you see. This extension makes `.scope` files a first-class citizen in VS Code.

![One Scope diagram at three depths: the whole platform, a service opened up, and the functions inside it with their signatures and notes](https://raw.githubusercontent.com/vrnrn/scope/main/docs/images/hero-light.png)

The format, examples and documentation are at [scope.vrnrn.com](https://scope.vrnrn.com).

## Features

### Live preview

- **Scope: Open Preview to the Side** (<kbd>⌘K V</kbd> / <kbd>Ctrl+K V</kbd>, or the preview icon in the editor
  title bar) opens a live preview next to the editor. **Scope: Open Preview** (<kbd>⇧⌘V</kbd> /
  <kbd>Ctrl+Shift+V</kbd>) opens it in the current column.
- The preview updates as you type, and every diagram keeps its camera across edits.
- It follows your VS Code color theme (light, dark and high contrast), unless the document sets
  `theme: light` or `theme: dark` in its front matter.
- Previews come back after a window reload.

### Click to source, and source to preview

- **Click a node** in the preview to select its line in the editor. Double-click a paragraph, or click a
  diagnostic in the preview, to jump to it and focus the editor.
- **Move the cursor** inside a `:::` world and the preview flies to the node you are editing. Turn this off with
  `scope.preview.followCursor`.
- **Open the code behind a box.** Nodes with `{src: "path/to/file.ts:42"}` (which `scope gen` writes for every
  file, class and function) get an **Open source** action in the preview's node inspector: the file opens beside
  the preview at that line. Paths are relative to the document — or to the mounted file the node comes from.

### Language support

- Syntax highlighting for prose, front matter and world blocks: kinds, ids, function signatures, labels,
  `#tags`, `{attributes}` (with `status`, `src` and `link` called out), arrows (`->` `~>` `=>` `--` `<->`),
  `>` notes, `//` comments and the `style`, `kind` and `tour` directives, including tour steps that are edges
  (`a -> b caption`). In prose: callouts (`Note:`, `Tip:`, `Important:`, `Warning:`, `Danger:`, `Decision:`),
  embedded views (`![[world/node|Caption]]`), images, task lists, definition lists, `~~strikethrough~~`,
  bare URLs and code fence titles.
- **Diagnostics** from the Scope parser as you type: unknown references, unclosed worlds, unreadable lines.
- **Outline and breadcrumbs**: headings, worlds and the full node tree, with kind-specific icons.
- **Go to Definition** and **hover** on `[[references]]` in prose and notes, on edge endpoints and on tour
  steps. Hover shows the node's kind, label, signature and note.
- **Completion**: kinds and directives at the start of a world line, node paths after an arrow, in tour steps
  and inside `[[`; attribute keys inside `{ }` and the values of `status:` (`planned`, `new`, `changed`,
  `deprecated`); front matter keys (`title`, `description`, `author`, `date`, `status`, `tags`, `toc`,
  `theme`, `order`) and the values of `theme:` and `toc:`.
- Folding for front matter, worlds, nested nodes, code fences and heading sections.
- Comment toggling, bracket and quote pairing, and `>` note continuation on Enter.

### Markdown

` ```scope ` fences in Markdown files are highlighted in the editor and rendered as live, zoomable diagrams in
VS Code's built-in Markdown preview. A fence may hold a whole Scope document, or just the lines of one world:

````markdown
```scope
service api "API"
  fn handle(req: Request): Response
  -> db "reads"
store db "Postgres"
```
````

### Export

**Scope: Export to Standalone HTML** writes `<name>.html` next to the file. The page inlines the viewer and the
document, so it opens in any browser — no server, no network.

## Commands

| Command                              | Keybinding                        |
|--------------------------------------|-----------------------------------|
| Scope: Open Preview                  | <kbd>⇧⌘V</kbd> / <kbd>Ctrl+Shift+V</kbd> |
| Scope: Open Preview to the Side      | <kbd>⌘K V</kbd> / <kbd>Ctrl+K V</kbd>     |
| Scope: Export to Standalone HTML     |                                   |

The preview and export commands are also in the Explorer context menu for `.scope` files.

## Settings

| Setting                       | Default | Description |
|-------------------------------|---------|-------------|
| `scope.preview.followCursor`  | `true`  | Fly the preview camera to the node under the editor cursor while editing inside a world block. |

## Developing

From the repository root:

```sh
npm install
npm run build -w packages/vscode     # bundles dist/
npm run test -w packages/vscode      # unit + grammar tests
npm run typecheck -w packages/vscode
npm run package -w packages/vscode   # builds scope-vscode-<version>.vsix
```

To debug, open `packages/vscode` in VS Code and press <kbd>F5</kbd> (**Run Scope Extension**): it builds
`dist/` and starts an Extension Development Host with the repository's `examples/` folder open. To install
the packaged extension, use **Extensions: Install from VSIX…** or `code --install-extension scope-vscode-*.vsix`.
