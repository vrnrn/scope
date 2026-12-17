// Renders the README images from real Scope views. Run `npm run images`, then open the printed
// URL in a browser: the page draws each view, composes the images and posts them back here,
// and they are written to docs/images/. Nothing is drawn by hand.
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.scope': 'text/plain', '.css': 'text/css' };
const port = Number(process.env.PORT ?? 5199);
let pending = 0;

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'POST' && url.pathname.startsWith('/__save/')) {
    const name = url.pathname.slice(8).replace(/[^\w.-]/g, '');
    const chunks = [];
    for await (const c of req) chunks.push(c);
    await writeFile(join(root, 'docs/images', name), Buffer.concat(chunks));
    console.log(`wrote docs/images/${name}`);
    res.end('ok');
    return;
  }
  if (url.pathname === '/__done') {
    res.end('bye');
    console.log('done');
    server.close();
    return;
  }
  const file = normalize(join(root, decodeURIComponent(url.pathname)));
  if (!file.startsWith(root)) return res.writeHead(403).end();
  try {
    const body = await readFile(file.endsWith('/') ? join(file, 'index.html') : file);
    res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
});
void pending;
server.listen(port, '127.0.0.1', () => console.log(`open http://127.0.0.1:${port}/scripts/readme-images.html`));
