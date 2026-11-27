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
  entries[name + '/' + local] = readFileSync(file);
}
for (const source of paths) include(join(root, source));
writeFileSync(join(root, 'dist', name + '.zip'), zipSync(entries, { level: 6 }));
console.log('Created dist/' + name + '.zip');
