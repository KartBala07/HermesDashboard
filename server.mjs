// server.mjs — zero-dep local dashboard server. Serves the static app and a live /api/data
// (same JSON shape as data.json on GitHub Pages).   node server.mjs [--port 8795]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collect } from './collector.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const argPort = process.argv.indexOf('--port');
const PORT = Number(argPort > -1 ? process.argv[argPort + 1] : process.env.PORT || 8795);
const HOST = process.env.HOST || '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.ico': 'image/x-icon',
};
const PUBLIC = new Set(['index.html', 'styles.css', 'app.js', 'manifest.webmanifest', 'icon.svg', 'data.json']);

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const pathname = decodeURIComponent(url.pathname);

  if (pathname === '/healthz') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, ts: Date.now() }));
  }
  if (pathname === '/api/data' || pathname === '/data.json') {
    try {
      const body = JSON.stringify(collect());
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(body);
    } catch (e) {
      res.writeHead(500, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: String(e && e.message || e) }));
    }
  }
  let rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  if (!PUBLIC.has(rel)) { res.writeHead(404); return res.end('not found'); }
  const file = path.join(here, rel);
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, {
      'content-type': MIME[path.extname(file)] || 'application/octet-stream',
      'cache-control': 'no-store',
    });
    res.end(buf);
  });
});

server.on('error', e => {
  if (e.code === 'EADDRINUSE') { console.error(`port ${PORT} already in use`); process.exit(1); }
  throw e;
});
server.listen(PORT, HOST, () => {
  console.log(`Hermes dashboard: http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}/  (live /api/data)`);
});
