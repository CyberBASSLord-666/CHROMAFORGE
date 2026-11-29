// Serves the release build on this computer. No package installation is needed.
import { createServer } from 'node:http';
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../dist/', import.meta.url));
const port = Number(process.env.PORT || 4173);
if (!Number.isInteger(port) || port < 1 || port > 65535)
  throw new Error('Choose a PORT from 1 through 65535.');
if (!existsSync(path.join(root, 'index.html')))
  throw new Error('Build CHROMAFORGE with npm ci and npm run build first.');
const address = 'http://127.0.0.1:' + port;
const openOnStart = process.argv.includes('--open');
const sessionPath = '/.well-known/chromaforge-build';
const identity = createHash('sha256')
  .update(readFileSync(path.join(root, 'index.html')))
  .digest('hex');

function openBrowser() {
  const program =
    process.platform === 'win32'
      ? 'rundll32.exe'
      : process.platform === 'darwin'
        ? 'open'
        : 'xdg-open';
  const args = process.platform === 'win32' ? ['url.dll,FileProtocolHandler', address] : [address];
  const opener = spawn(program, args, { detached: true, stdio: 'ignore' });
  opener.on('error', () => console.log('Open this address in Chrome or Edge: ' + address));
  opener.unref();
}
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
    if (route === sessionPath) {
      res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
      res.end(req.method === 'HEAD' ? undefined : identity);
      return;
    }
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
server.on('error', async (error) => {
  if (error.code === 'EADDRINUSE' && openOnStart) {
    try {
      const existing = await fetch(address + sessionPath, {
        signal: AbortSignal.timeout(1500),
        redirect: 'error',
      });
      if (
        existing.ok &&
        existing.headers.get('content-type') === 'text/plain' &&
        (await existing.text()) === identity
      ) {
        console.log('Opening your running copy of CHROMAFORGE at ' + address);
        openBrowser();
        return;
      }
    } catch {
      /* An occupied port may belong to a different application. */
    }
    console.error(
      'Another application or version is using ' +
        address +
        '. Close it and reopen CHROMAFORGE to use your saved projects on this address.',
    );
  } else {
    console.error(error.message);
  }
  process.exitCode = 1;
});
server.listen(port, '127.0.0.1', () => {
  console.log('CHROMAFORGE is ready at ' + address + '  ·  Ctrl+C to stop.');
  if (openOnStart) openBrowser();
});
