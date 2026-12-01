// Package the runnable static build together with the source and setup guide.
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';
const root = fileURLToPath(new URL('../', import.meta.url));
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const name = 'CHROMAFORGE-' + manifest.version,
  entries = {};
const paths = [
  'Open CHROMAFORGE.cmd',
  'Open CHROMAFORGE.command',
  'src',
  'docs',
  'scripts',
  'tests',
  'e2e',
  'public',
  'native',
  'dist',
  '.github',
  '.gitignore',
  'index.html',
  'package.json',
  'package-lock.json',
  'playwright.config.ts',
  'tsconfig.json',
  'vite.config.ts',
  'AGENTS.md',
  'README.md',
  'VERIFICATION.md',
];
function include(file) {
  const local = relative(root, file).split(sep).join('/');
  const samplePack = /^(?:public|dist)\/sample-packs\/[a-z0-9-]+\.zip$/.test(local);
  if ((local.endsWith('.zip') && !samplePack) || local.split('/').includes('__pycache__') || /\.py[co]$/i.test(local)) return;
  // Python creates local bytecode even on a clean first launch. Stay independent of the
  // developer's interpreter, installed plug-ins, local venv and platform build products.
  if (
    local.startsWith('native/') &&
    local
      .split('/')
      .some(
        (part) =>
          part.startsWith('.') ||
          ['build', 'dist', 'venv', 'node_modules'].includes(part),
      )
  )
    return;
  if (statSync(file).isDirectory()) {
    for (const child of readdirSync(file).sort()) include(join(file, child));
    return;
  }
  const macLauncher = local === 'native/Open Studio.command' || local === 'Open CHROMAFORGE.command';
  const windowsLauncher = local === 'native/Open Studio.cmd';
  if (local.startsWith('native/') && !/\.(py|md|txt|json)$/i.test(local) && !macLauncher && !windowsLauncher) return;
  const bytes = readFileSync(file);
  // The distributed build cannot contain a second copy of its own archive.
  // Unix ZIP metadata lets Finder and unzip restore the double-click launcher.
  entries[name + '/' + local] = macLauncher
    ? [bytes, { os: 3, attrs: 0o100755 * 65536 }]
    : local === 'dist/index.html'
      ? Buffer.from(
          bytes
            .toString('utf8')
            .replace('</head>', '<meta name="chromaforge-standalone" content="true"></head>'),
        )
      : bytes;
}
for (const source of paths) include(join(root, source));
writeFileSync(
  join(root, 'dist', name + '.zip'),
  zipSync(entries, { level: 6, mtime: new Date(2000, 0, 1) }),
);
console.log('Created dist/' + name + '.zip');
