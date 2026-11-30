// Lucide's public entry exports thousands of SVGs. Resolve the icons imported by
// app code before Rollup builds its module graph, using the installed package's
// own export names (including aliases). Unknown exports retain normal resolution.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

export function directIconImports() {
  const require = createRequire(import.meta.url);
  const packageFile = require.resolve('lucide-react/package.json');
  const entry = join(dirname(packageFile), JSON.parse(readFileSync(packageFile, 'utf8')).module);
  const icons = new Map();
  for (const match of readFileSync(entry, 'utf8').matchAll(
    /export \{ ([^}]+) \} from '(\.\/icons\/[\w-]+\.js)'/g,
  )) {
    for (const named of match[1].matchAll(/\bdefault as (\w+)/g)) {
      icons.set(named[1], join(dirname(entry), match[2]).replaceAll('\\', '/'));
    }
  }
  return {
    name: 'chromaforge-used-icons',
    enforce: /** @type {const} */ ('pre'),
    apply: /** @type {const} */ ('build'),
    transform(code, id) {
      if (!/\.[jt]sx?$/.test(id) || !code.includes('lucide-react')) return null;
      const next = code.replace(/\bimport\s*\{([^{}]+)\}\s*from\s*['"]lucide-react['"];?/g,
        (declaration, list) => {
          const names = list.split(',').map((name) => name.trim()).filter(Boolean);
          if (!names.every((name) => icons.has(name.split(/\s+as\s+/)[0]))) return declaration;
          return names.map((name) => {
            const [source, local = source] = name.split(/\s+as\s+/);
            return 'import ' + local + ' from ' + JSON.stringify(icons.get(source)) + ';';
          }).join('\n');
        });
      return next === code ? null : { code: next, map: null };
    },
  };
}
