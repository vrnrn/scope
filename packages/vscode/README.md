# Scope Diagrams

Architecture diagrams you can zoom into, written as plain text. Zoom into a system and its services
appear. Keep going: modules, files, functions, and what each one does.

![A .scope file on the left and its live preview on the right, zoomed in on the function the cursor is on](https://raw.githubusercontent.com/vrnrn/scope/main/docs/images/vscode-light.png)

[Try it in the browser](https://scope.vrnrn.com) · [Documentation](https://scope.vrnrn.com/docs/) · [Source](https://github.com/vrnrn/scope)

## Start

Save this as `payments.scope` and press <kbd>⌘K V</kbd> (<kbd>Ctrl+K V</kbd>):

```scope
::: Payments
service gateway "API Gateway"
  > Terminates TLS, authenticates, routes.
  module auth
    fn verifyToken(jwt: string): Claims
      > Checks the signature against cached keys.
store ledger "Ledger"
gateway.auth.verifyToken => ledger "audit"
:::
```

Or draw the repository you have open:

```sh
npx @vrnrn/scope gen . -o map.scope
```

![One diagram at three depths: the whole platform, a service opened up, and the functions inside it](https://raw.githubusercontent.com/vrnrn/scope/main/docs/images/hero-light.png)

## What it does

- **The preview follows your cursor.** Move to a line and it flies to that box. It updates as you type,
  keeps its place, and uses your colour theme. Turn following off with `scope.preview.followCursor`.
- **Click a box to go to its line.** Boxes with `{src: "path/to/file.ts:42"}`, which `scope gen` writes for
  every file, class and function, also get **Open source**.
- **Diagnostics as you type**: unknown references, unclosed diagrams, unreadable lines.
- **Outline, breadcrumbs and folding** for headings, diagrams and every box in them.
- **Go to definition, hover and completion** for references, edges, tours, attributes and front matter.
- **Export to one HTML file** that opens in any browser, with no server and no network.

### In Markdown

` ```scope ` blocks in Markdown files are highlighted, and drawn as live diagrams in the built-in Markdown
preview:

````markdown
```scope
service api "API"
  fn handle(req: Request): Response
  -> db "reads"
store db "Postgres"
```
````

## Commands

| Command                              | Keybinding                        |
|--------------------------------------|-----------------------------------|
| Scope: Open Preview                  | <kbd>⇧⌘V</kbd> / <kbd>Ctrl+Shift+V</kbd> |
| Scope: Open Preview to the Side      | <kbd>⌘K V</kbd> / <kbd>Ctrl+K V</kbd>     |
| Scope: Export to Standalone HTML     |                                   |
| Scope: Add Agent Skill               |                                   |

The preview and export commands are also in the Explorer context menu for `.scope` files.

**Scope: Add Agent Skill** teaches a coding agent to write and update Scope documents. It puts a small
folder of Markdown in `.claude/skills`, in your project or your home folder.

## Settings

| Setting                       | Default | Description |
|-------------------------------|---------|-------------|
| `scope.preview.followCursor`  | `true`  | Fly the preview camera to the node under the editor cursor while editing inside a world block. |

## Working on the extension

[CONTRIBUTING.md](https://github.com/vrnrn/scope/blob/main/CONTRIBUTING.md) covers the repository. To debug, open
`packages/vscode` in VS Code and press <kbd>F5</kbd>.
