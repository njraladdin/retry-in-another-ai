// Serves the harness and the extension source it packs, on this machine only.
//   node chrome-extension/harness/serve.js        then http://localhost:5199/harness/load.html
// Only harness/, icons/ and the extension's own source files are served (never .env or scripts/).
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || 5199;
const SERVED_DIRS = ['harness', 'icons'];
const SERVED_FILES = ['manifest.json', 'content.js', 'background.js', 'mixpanel.js'];
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8'
};

const send = (res, status, body, type = 'text/plain; charset=utf-8') => {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
};

http.createServer((req, res) => {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    return send(res, 400, 'Bad request');
  }
  if (pathname === '/') {
    res.writeHead(302, { Location: '/harness/load.html' });
    return res.end();
  }
  const file = path.join(ROOT, pathname);
  const rel = path.relative(ROOT, file).split(path.sep);
  const allowed = rel[0] !== '..' && (SERVED_DIRS.includes(rel[0]) || (rel.length === 1 && SERVED_FILES.includes(rel[0])));
  if (!allowed) return send(res, 404, 'Not found');
  fs.readFile(file, (error, body) => {
    if (error) return send(res, 404, 'Not found');
    send(res, 200, body, TYPES[path.extname(file)] || 'application/octet-stream');
  });
}).listen(PORT, '127.0.0.1', () => console.log(`harness: http://localhost:${PORT}/harness/load.html`));
