// Measure Vite's static import graph using its supported build manifest.
// Dynamic imports remain separate: this is a payload budget, not a timing benchmark.
import { readFileSync, statSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = resolve(root, process.argv[2] ?? 'dist');
const manifestBytes = readFileSync(resolve(output, '.vite/manifest.json'));
const manifest = JSON.parse(manifestBytes.toString('utf8'));
const entry = 'index.html';
if (!manifest[entry]?.isEntry) throw new Error('The Vite manifest has no index.html entry. Build first.');
const visited = new Set();
const scripts = new Set();
const styles = new Set();
function visit(key) {
  if (visited.has(key)) return;
  const chunk = manifest[key];
  if (!chunk) throw new Error(`Missing static import in Vite manifest: ${key}`);
  visited.add(key);
  if (chunk.file.endsWith('.js')) scripts.add(chunk.file);
  for (const file of chunk.css ?? []) styles.add(file);
  for (const dependency of chunk.imports ?? []) visit(dependency);
}
visit(entry);
function measure(files) {
  const assets = [...files].sort().map((file) => {
    const path = resolve(output, file);
    const local = relative(output, path);
    if (local.startsWith('..') || isAbsolute(local) || !statSync(path).isFile())
      throw new Error(`Invalid build asset: ${file}`);
    const bytes = readFileSync(path);
    return {
      file,
      bytes: bytes.length,
      gzipBytes: gzipSync(bytes).length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
  });
  const totals = assets.reduce((sum, asset) => ({
    bytes: sum.bytes + asset.bytes,
    gzipBytes: sum.gzipBytes + asset.gzipBytes,
  }), { bytes: 0, gzipBytes: 0 });
  return { assets, totals };
}
console.log(JSON.stringify({
  schemaVersion: 1,
  workspacePackageVersion: JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')).version,
  nodeVersion: process.version,
  method: 'Vite index.html entry plus recursive static imports, each asset counted once. Gzip uses Node zlib default options. Excludes dynamic imports, fonts and audio assets; no browser timing or network compression is inferred.',
  manifestSha256: createHash('sha256').update(manifestBytes).digest('hex'),
  javascript: measure(scripts),
  css: measure(styles),
  deferredEntries: Object.entries(manifest)
    .filter(([key, value]) => value.isDynamicEntry && !visited.has(key))
    .map(([source, value]) => ({ source, file: value.file }))
    .sort((a, b) => a.source.localeCompare(b.source)),
}, null, 2));
