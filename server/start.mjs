import './env.mjs';
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { adminMiddleware } from './admin/middleware.mjs';
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const admin = adminMiddleware();
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };
const server = createServer((req, res) => admin(req, res, async () => {
  try {
    const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405).end(); return; }
    if (path.startsWith('/api/')) { res.writeHead(404).end(); return; }
    let file = resolve(dist, `.${path}`);
    if (file !== resolve(dist) && !file.startsWith(dist.endsWith(sep) ? dist : dist + sep)) { res.writeHead(404).end(); return; }
    const isFile = (name) => stat(name).then((found) => found.isFile(), () => false);
    if (path === '/') file = resolve(dist, 'index.html');
    else if (!await isFile(file)) {
      if (extname(path)) { res.writeHead(404).end(); return; }
      // A public page has a file of its own; any other address opens the app.
      file = await isFile(`${file}.html`) ? `${file}.html` : resolve(dist, 'app.html');
    }
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff' });
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch { res.writeHead(500).end('Unable to serve the application. Run npm run build first.'); }
}));
server.listen(Number(process.env.PORT || 3000), process.env.HOST || '127.0.0.1', () => console.log('Terra Historica server ready. Open /admin to sign in.'));
