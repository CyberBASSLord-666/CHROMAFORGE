// These are the conditional boot imports in src/main.tsx, not optional panels.
const workspaces = {
  instrument: {
    entry: 'src/focus/FocusedApp.tsx',
    name: 'FocusedApp',
    restore: ['src/focus/sketch.ts'],
  },
  legacy: {
    entry: 'src/App.tsx',
    name: 'App',
    restore: ['src/ui/Sessions.ts', 'src/native/session.ts'],
  },
};

function sourceKey(manifest, source) {
  if (manifest[source]) return source;
  return Object.keys(manifest).find((key) => manifest[key].src === source);
}

function workspaceKey(manifest, source, name) {
  const sourced = sourceKey(manifest, source);
  if (sourced) return sourced;
  // Vite can emit a shared dynamic workspace as an underscored chunk without
  // `src`. Only accept its known name on a direct conditional import of the
  // HTML boot entry. A similarly named optional panel is not a boot root.
  const candidates = [...new Set(manifest['index.html'].dynamicImports ?? [])]
    .filter(key => {
      const chunk = manifest[key];
      return chunk?.isDynamicEntry === true && !chunk.src && chunk.name === name;
    });
  if (candidates.length > 1)
    throw new Error(`Ambiguous dynamic workspace entry for ${source}: ${candidates.join(', ')}`);
  return candidates[0];
}

/** Follow Vite's static edges from every module the selected boot path imports. */
function collect(manifest, roots) {
  const chunks = new Set(), scripts = new Set(), styles = new Set();
  function visit(key) {
    if (chunks.has(key)) return;
    const chunk = manifest[key];
    if (!chunk) throw new Error(`Missing static import in Vite manifest: ${key}`);
    chunks.add(key);
    if (/\.m?js$/.test(chunk.file)) scripts.add(chunk.file);
    for (const file of chunk.css ?? []) styles.add(file);
    for (const dependency of chunk.imports ?? []) visit(dependency);
  }
  roots.forEach(visit);
  return { roots, chunks, scripts, styles };
}

export function startupGraphs(manifest) {
  if (!manifest['index.html']?.isEntry)
    throw new Error('The Vite manifest has no index.html entry. Build first.');
  const bootstrap = collect(manifest, ['index.html']);
  const graphs = { bootstrap };
  for (const [mode, { entry, name, restore }] of Object.entries(workspaces)) {
    const key = workspaceKey(manifest, entry, name);
    if (!key)
      throw new Error(`The Vite manifest has no ${mode} workspace entry (${entry}). Build the current application first.`);
    const restored = restore.map((source) => ({ source, key: sourceKey(manifest, source) }));
    graphs[mode] = {
      ...collect(manifest, ['index.html', key, ...restored.flatMap(({ key }) => key ? [key] : [])]),
      workspaceSource: entry,
      // Vite folds a dynamic import into a static chunk when that module is also
      // statically imported. Its bytes then belong to an included static closure.
      startupSourcesNotSeparatelyEmitted: restored.filter(({ key }) => !key).map(({ source }) => source),
    };
  }
  return graphs;
}
