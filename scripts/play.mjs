// Serves the release build on this computer. No package installation is needed.
import { createServer } from 'node:http';
import { createReadStream, existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../dist/', import.meta.url));
const port = Number(process.env.PORT || 4173);
if (!Number.isInteger(port) || port < 1 || port > 65535)
  throw new Error('Choose a PORT from 1 through 65535.');
if (!existsSync(path.join(root, 'index.html')))
  throw new Error('Build CHROMAFORGE with npm ci and npm run build first.');
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.json': 'application/json',
  '.mid': 'audio/midi',
  '.zip': 'application/zip',
};
const server = createServer(async (req, res) => {
  const fail = (status) => {
    res.writeHead(status);
    res.end();
  };
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') return fail(405);
    const route = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const local = path.resolve(root, '.' + (route === '/' ? '/index.html' : route));
    const rel = path.relative(root, local);
    if (rel.startsWith('..') || path.isAbsolute(rel)) return fail(404);
    if (!(await stat(local)).isFile()) return fail(404);
    res.writeHead(200, {
      'Content-Type': types[path.extname(local)] || 'application/octet-stream',
      'Permissions-Policy': 'midi=(self)',
      'X-Content-Type-Options': 'nosniff',
    });
    if (req.method === 'HEAD') return res.end();
    createReadStream(local)
      .on('error', () => res.destroy())
      .pipe(res);
  } catch {
    if (!res.headersSent) fail(404);
    else res.destroy();
  }
});
server.on('error', (e) => {
  console.error(e.message);
  process.exitCode = 1;
});
server.listen(port, '127.0.0.1', () =>
  console.log('CHROMAFORGE is ready at http://127.0.0.1:' + port + '  ·  Ctrl+C to stop.'),
);
