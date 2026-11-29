// Vite resolves extensionless imports across several file types. A pair such as
// Mixer.tsx and mixer.ts can select different modules on Linux and Windows.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

// JSON data is imported explicitly and may accompany a same-named implementation.
const extension = /\.(?:[cm]?[jt]s|[jt]sx)$/i;
const seen = new Map();
function inspect(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const file = join(directory, entry.name);
    if (entry.isDirectory()) {
      inspect(file);
    } else if (entry.isFile() && extension.test(entry.name)) {
      const stem = file.replace(extension, '').normalize('NFC').toLowerCase();
      const previous = seen.get(stem);
      if (previous) {
        console.error('Ambiguous module filenames on case-insensitive systems:');
        console.error('  ' + previous + '\n  ' + file);
        process.exitCode = 1;
      } else {
        seen.set(stem, file);
      }
    }
  }
}

const directories = process.argv.slice(2);
for (const directory of directories.length ? directories : ['src', 'scripts', 'tests', 'e2e']) {
  inspect(directory);
}
