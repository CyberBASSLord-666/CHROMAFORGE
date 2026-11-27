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
  'src',
  'docs',
  'scripts',
  'tests',
  'e2e',
  'public',
  'dist',
  '.github',
  '.gitignore',
  'index.html',
  'package.json',
  'package-lock.json',
  'playwright.config.ts',
  'tsconfig.json',
  'vite.config.ts',
  'README.md',
  'VERIFICATION.md',
];
function include(file) {
  const local = relative(root, file).split(sep).join('/');
  if (local.endsWith('.zip')) return;
  if (statSync(file).isDirectory()) {
    for (const child of readdirSync(file).sort()) include(join(file, child));
    return;
  }
  const bytes = readFileSync(file);
  // The distributed build cannot contain a second copy of its own archive.
  entries[name + '/' + local] =
    local === 'dist/index.html'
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
