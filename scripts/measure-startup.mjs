// Measure each boot path using Vite's supported build manifest. A conditional
// workspace import is required startup payload even though Vite calls it dynamic.
import { readFileSync, statSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { startupGraphs } from './startup-graph.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = resolve(root, process.argv[2] ?? 'dist');
const manifestBytes = readFileSync(resolve(output, '.vite/manifest.json'));
const manifest = JSON.parse(manifestBytes.toString('utf8'));
const graphs = startupGraphs(manifest);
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
function measureGraph(graph) {
  return {
    entryKeys: graph.roots,
    workspaceSource: graph.workspaceSource,
    startupSourcesNotSeparatelyEmitted: graph.startupSourcesNotSeparatelyEmitted,
    javascript: measure(graph.scripts),
    css: measure(graph.styles),
    deferredEntries: Object.entries(manifest)
      .filter(([key, value]) => value.isDynamicEntry && !graph.chunks.has(key))
      .map(([source, value]) => ({ source, file: value.file }))
      .sort((a, b) => a.source.localeCompare(b.source)),
  };
}
const instrument = measureGraph(graphs.instrument);
console.log(JSON.stringify({
  schemaVersion: 2,
  workspacePackageVersion: JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')).version,
  nodeVersion: process.version,
  defaultWorkspace: 'instrument',
  method: 'Each workspace counts the Vite index.html entry, its selected dynamic workspace entry, separately emitted boot restoration/session modules, and recursive static imports, with each asset counted once per graph. Top-level totals describe the default instrument, not the bootstrap alone. Other dynamic panels, fonts and audio assets are excluded. Gzip uses Node zlib default options; no browser timing or network compression is inferred.',
  manifestSha256: createHash('sha256').update(manifestBytes).digest('hex'),
  javascript: instrument.javascript,
  css: instrument.css,
  deferredEntries: instrument.deferredEntries,
  bootstrap: measureGraph(graphs.bootstrap),
  workspaces: { instrument, legacy: measureGraph(graphs.legacy) },
}, null, 2));
