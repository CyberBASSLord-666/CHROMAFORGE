import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startupGraphs } from '../scripts/startup-graph.mjs';

function manifest() {
  return {
    'index.html': { isEntry: true, file: 'assets/boot.js', imports: ['shared'], css: ['assets/base.css'], dynamicImports: ['src/focus/FocusedApp.tsx', 'src/App.tsx'] },
    shared: { file: 'assets/shared.js', css: ['assets/base.css'] },
    'src/focus/FocusedApp.tsx': { isDynamicEntry: true, file: 'assets/instrument.js', imports: ['shared', 'instrument-control'], css: ['assets/instrument.css'], dynamicImports: ['optional-editor'] },
    'instrument-control': { file: 'assets/control.js', imports: ['shared'] },
    'src/focus/sketch.ts': { isDynamicEntry: true, file: 'assets/sketch.js', imports: ['shared'] },
    'src/App.tsx': { isDynamicEntry: true, file: 'assets/legacy.js', imports: ['shared'], css: ['assets/legacy.css'] },
    'src/ui/Sessions.ts': { isDynamicEntry: true, file: 'assets/sessions.js', imports: ['shared'] },
    'src/native/session.ts': { isDynamicEntry: true, file: 'assets/native-session.js' },
    'optional-editor': { isDynamicEntry: true, file: 'assets/optional-editor.js' },
  };
}

test('default startup includes its required dynamic workspace and restoration graph, not just bootstrap', () => {
  const { bootstrap, instrument } = startupGraphs(manifest());
  assert.deepEqual([...bootstrap.scripts].sort(), ['assets/boot.js', 'assets/shared.js']);
  assert.deepEqual([...instrument.scripts].sort(), ['assets/boot.js', 'assets/control.js', 'assets/instrument.js', 'assets/shared.js', 'assets/sketch.js']);
  assert.deepEqual([...instrument.styles].sort(), ['assets/base.css', 'assets/instrument.css']);
  assert.equal(instrument.chunks.has('src/App.tsx'), false);
  assert.equal(instrument.chunks.has('optional-editor'), false);
});

test('legacy startup counts its own UI and startup session modules while shared assets remain deduplicated', () => {
  const { legacy } = startupGraphs(manifest());
  assert.deepEqual([...legacy.scripts].sort(), ['assets/boot.js', 'assets/legacy.js', 'assets/native-session.js', 'assets/sessions.js', 'assets/shared.js']);
  assert.deepEqual([...legacy.styles].sort(), ['assets/base.css', 'assets/legacy.css']);
  assert.equal(legacy.chunks.has('src/focus/FocusedApp.tsx'), false);
});

test('Vite source aliases and boot modules folded into static chunks retain their actual counted assets', () => {
  const data = manifest();
  data['emitted-instrument'] = { ...data['src/focus/FocusedApp.tsx'], src: 'src/focus/FocusedApp.tsx' };
  delete data['src/focus/FocusedApp.tsx'];
  delete data['src/focus/sketch.ts'];
  data['instrument-control'].file = 'assets/control-and-sketch.js';
  const { instrument } = startupGraphs(data);
  assert.ok(instrument.scripts.has('assets/control-and-sketch.js'));
  assert.ok(instrument.scripts.has('assets/instrument.js'));
  assert.deepEqual(instrument.startupSourcesNotSeparatelyEmitted, ['src/focus/sketch.ts']);
});

test('a shared Vite workspace without src resolves through its unique named boot import', () => {
  const data = manifest();
  const legacy = '_App-build-hash.js';
  data[legacy] = { ...data['src/App.tsx'], name: 'App', imports: ['index.html', 'shared'] };
  delete data['src/App.tsx'];
  data['index.html'].dynamicImports = ['src/focus/FocusedApp.tsx', legacy, legacy];
  delete data['src/ui/Sessions.ts']; // Folded into the boot/static closure.
  // A matching name outside the boot entry must not become a required root.
  data['optional-editor'] = { ...data['optional-editor'], name: 'App' };
  const graphs = startupGraphs(data);
  assert.ok(graphs.legacy.chunks.has(legacy));
  assert.equal(graphs.legacy.chunks.has('optional-editor'), false);
  assert.equal(graphs.instrument.chunks.has(legacy), false);
  assert.deepEqual(graphs.legacy.startupSourcesNotSeparatelyEmitted, ['src/ui/Sessions.ts']);
  assert.deepEqual([...graphs.legacy.scripts].sort(), ['assets/boot.js', 'assets/legacy.js', 'assets/native-session.js', 'assets/shared.js']);
});

test('named workspace fallback rejects ambiguous boot imports and unrelated source identities', () => {
  const data = manifest();
  const first = '_App-one.js', second = '_App-two.js';
  data[first] = { ...data['src/App.tsx'], name: 'App' };
  data[second] = { ...data['src/App.tsx'], name: 'App', file: 'assets/another-app.js' };
  delete data['src/App.tsx'];
  data['index.html'].dynamicImports = ['src/focus/FocusedApp.tsx', first, second];
  assert.throws(() => startupGraphs(data), /Ambiguous dynamic workspace entry for src\/App\.tsx/);
  delete data[second];
  data[first].src = 'src/optional/App.tsx';
  assert.throws(() => startupGraphs(data), /no legacy workspace entry/);
});

test('an optional matching name or non-dynamic boot chunk cannot substitute for a missing workspace', () => {
  const data = manifest();
  delete data['src/App.tsx'];
  data['optional-editor'] = { ...data['optional-editor'], name: 'App' };
  assert.throws(() => startupGraphs(data), /no legacy workspace entry/);
  data['index.html'].dynamicImports.push('optional-editor');
  data['optional-editor'].isDynamicEntry = false;
  assert.throws(() => startupGraphs(data), /no legacy workspace entry/);
});

test('missing workspace roots or static dependencies fail instead of publishing an incomplete payload total', () => {
  const missingWorkspace = manifest();
  delete missingWorkspace['src/focus/FocusedApp.tsx'];
  assert.throws(() => startupGraphs(missingWorkspace), /no instrument workspace entry/);
  const missingDependency = manifest();
  delete missingDependency.shared;
  assert.throws(() => startupGraphs(missingDependency), /Missing static import/);
});

test('the startup report publishes default-workspace bytes at the top level and labels bootstrap separately', async (t) => {
  const output = await mkdtemp(join(tmpdir(), 'chromaforge-startup-report-'));
  t.after(() => rm(output, { recursive: true, force: true }));
  await mkdir(join(output, 'assets'));
  await mkdir(join(output, '.vite'));
  const sizes = {
    'boot.js': 11, 'shared.js': 17, 'instrument.js': 31, 'control.js': 23,
    'sketch.js': 19, 'legacy.js': 43, 'sessions.js': 29, 'native-session.js': 37,
    'optional-editor.js': 401, 'base.css': 7, 'instrument.css': 13, 'legacy.css': 41,
  };
  await Promise.all(Object.entries(sizes).map(([name, bytes]) => writeFile(join(output, 'assets', name), 'x'.repeat(bytes))));
  await writeFile(join(output, '.vite/manifest.json'), JSON.stringify(manifest()));
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/measure-startup.mjs', import.meta.url)), output], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.schemaVersion, 2);
  assert.equal(report.defaultWorkspace, 'instrument');
  assert.equal(report.javascript.totals.bytes, 101);
  assert.equal(report.css.totals.bytes, 20);
  assert.equal(report.bootstrap.javascript.totals.bytes, 28);
  assert.equal(report.workspaces.legacy.javascript.totals.bytes, 137);
  assert.deepEqual(report.javascript, report.workspaces.instrument.javascript);
  assert.equal(report.javascript.assets.some(({ file }) => file === 'assets/optional-editor.js'), false);
});
