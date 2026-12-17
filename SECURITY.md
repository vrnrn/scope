# Security

Please **do not** open a public issue for vulnerabilities. Report them privately with
[GitHub Security Advisories](https://github.com/vrnrn/scope/security/advisories/new),
with the Scope version and enough detail to reproduce.

Scope renders documents that other people write, so these are in scope:

- Anything in a `.scope` file that runs script, injects HTML, or loads a resource the
  reader didn't ask for. The renderer builds DOM nodes and never passes source text to
  `innerHTML`; links are limited to `http(s)`, `mailto`, `tel` and relative URLs.
- Built pages that need `unsafe-inline` or `unsafe-eval` to work under a strict CSP.
- The VS Code preview reaching files or commands outside the workspace.
- `scope serve` exposing files outside the folder it serves (it binds to 127.0.0.1).
