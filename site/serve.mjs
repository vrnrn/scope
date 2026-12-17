// Builds the site into site-dist/ and serves it the way Cloudflare will: the headers in _headers (so the Content
// Security Policy is enforced locally too), `/docs/` → `/docs/index.html`, and 404.html for anything missing.
// Edits under site/ rebuild it. `--no-build` serves what is already in site-dist/.
import { createReadStream, existsSync, readFileSync, statSync, watch } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../scripts/build-site.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, '../site-dist');

const types = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.scope': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};

/** `_headers` as [pattern, headers] rules, in file order (Cloudflare's format: a path line, then indented headers). */
export function readHeaders(text) {
  const rules = [];
  for (const line of text.split('\n')) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (!/^\s/.test(line)) rules.push([line.trim(), {}]);
    else if (rules.length) {
      const at = line.indexOf(':');
      rules.at(-1)[1][line.slice(0, at).trim()] = line.slice(at + 1).trim();
    }
  }
  return rules;
}

const matches = (pattern, path) => new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`).test(path);

export function createSiteServer(root = dist) {
  return createServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    let file = normalize(join(root, path));
    if (file !== root && !file.startsWith(root + sep)) return void response.writeHead(400).end();
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    else if (!existsSync(file) && existsSync(file + '.html')) file += '.html';
    let status = 200;
    if (!existsSync(file) || !statSync(file).isFile()) {
      status = 404;
      file = join(root, '404.html');
    }
    const headers = { 'Content-Type': types[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' };
    const rules = existsSync(join(root, '_headers')) ? readHeaders(readFileSync(join(root, '_headers'), 'utf8')) : [];
    for (const [pattern, values] of rules) if (matches(pattern, path)) Object.assign(headers, values);
    headers['Cache-Control'] = 'no-store';
    response.writeHead(status, headers);
    createReadStream(file).pipe(response);
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!process.argv.includes('--no-build')) {
    buildSite();
    let timer = 0;
    watch(here, { recursive: true }, (_, name) => {
      if (!name || name.startsWith('tests')) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        try {
          buildSite({ quiet: true });
          console.log(`rebuilt (${name})`);
        } catch (error) {
          console.error(error.message);
        }
      }, 150);
    });
  }
  const port = Number(process.env.PORT ?? 4180);
  createSiteServer().listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}`));
}
