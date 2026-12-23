/**
 * Local static server that behaves like GitHub Pages: /about serves about.html,
 * and unknown paths get 404.html, whose js/routes.js handles redirects.
 * Identical in the landing, blog and app repos. Use: npm start
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
};

function findFile(pathname) {
  const target = path.join(ROOT, path.normalize(pathname));
  const hidden = pathname.split('/').some((part) => part.startsWith('.'));
  if (hidden || !target.startsWith(ROOT)) return null;
  return [target, `${target}.html`, path.join(target, 'index.html')]
    .find((f) => fs.existsSync(f) && fs.statSync(f).isFile()) || null;
}

http.createServer((req, res) => {
  let pathname = '/';
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch { /* malformed URL: serve the home page */ }
  const file = findFile(pathname);
  const served = file || path.join(ROOT, '404.html');
  res.writeHead(file ? 200 : 404, {
    'Content-Type': MIME[path.extname(served).toLowerCase()] || 'application/octet-stream',
    'Cache-Control': 'no-store',
  });
  fs.createReadStream(served).pipe(res);
}).listen(PORT, '127.0.0.1', () => console.log(`${path.basename(ROOT)}: http://127.0.0.1:${PORT}`));
