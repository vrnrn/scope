# Working on Scope

Read `CONTRIBUTING.md` for commands and layout. The rules that matter most:

- **Check visually.** Rendering changes are judged by eye: open `poc/world.html` and the
  guide in a browser, light and dark, at more than one zoom level. A passing test suite
  does not mean a diagram looks right.
- **Keep the frame budget.** `poc/bench.html` → `bench()` must stay under ~4 ms per frame.
- **Never throw from the parser.** Report a diagnostic with a line number instead.
- **No `innerHTML` with source text** in the view; build DOM nodes.
- **The format is shared.** A syntax change touches the spec, the site docs, the guide,
  the skill reference and the VS Code grammar together.
- To write `.scope` documents, use the skill in `skills/scope`.
