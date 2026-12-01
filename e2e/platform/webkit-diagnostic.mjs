import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, open, readFile, readdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { unzipSync } from 'fflate';

// The workflow supplies audited values independently of the diagnostic tests.
// Missing values deliberately fail; an old artifact or a rebuilt test checkout
// must never substitute for the new application candidate.
const appCommit = process.env.CHROMAFORGE_APP_COMMIT || '';
const expectedSha = process.env.EXPECTED_ARCHIVE_SHA256 || '';
const expectedBytes = Number(process.env.EXPECTED_ARCHIVE_BYTES);
const evidenceDir = path.resolve('diagnostic-evidence');
const sourceDir = path.resolve('app-source');
const specs = ['e2e/mix-capture.spec.ts'];
const supportFiles = ['e2e/tone-amplitude.ts'];
const selectedTest = 'Latch takes over an existing envelope audibly';
const browserExecutable = '/opt/google/chrome/chrome';
const repetitions = 3, expectedTests = 3;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const evidence = {
  status: 'running', appCommit, testCommit: process.env.GITHUB_SHA || 'local',
  archiveSource: 'app-source/dist, built by the candidate commit with npm ci and npm run build',
  expectedArchive: { sha256: expectedSha, bytes: expectedBytes },
  selectedTest, repetitions, expectedTests, retries: 0,
  browser: { engine: 'chromium', executable: browserExecutable },
  host: { platform: os.platform(), release: os.release(), arch: os.arch(), node: process.version },
  physicalHardwareTested: false,
  scope: 'Diagnostic-checkout mixer capture audio test in production Google Chrome against a separately checked-out and built, checksum-pinned application package; focused candidate verification, not a full release-gate substitution.',
};
let server;
await mkdir(evidenceDir, { recursive: true });
try {
  assert.match(appCommit, /^[a-f0-9]{40}$/, 'Supply CHROMAFORGE_APP_COMMIT with the audited full candidate SHA');
  assert.match(expectedSha, /^[a-f0-9]{64}$/, 'Supply EXPECTED_ARCHIVE_SHA256 with the locally audited ZIP hash');
  assert(Number.isSafeInteger(expectedBytes) && expectedBytes > 0, 'Supply EXPECTED_ARCHIVE_BYTES with the locally audited ZIP size');
  assert.equal(process.env.CHROMAFORGE_BROWSER, browserExecutable, 'Use the production Google Chrome binary');
  evidence.browser.version = execFileSync(browserExecutable, ['--version'], { encoding: 'utf8' }).trim();
  assert.match(evidence.browser.version, /^Google Chrome /, 'Expected the production Google Chrome installation');
  evidence.checkedOutAppCommit = git(sourceDir, 'rev-parse', 'HEAD');
  evidence.checkedOutTestCommit = git(process.cwd(), 'rev-parse', 'HEAD');
  evidence.testParents = git(process.cwd(), 'show', '-s', '--format=%P', 'HEAD').split(' ').filter(Boolean);
  assert.equal(evidence.checkedOutAppCommit, appCommit, 'Application checkout does not match the audited candidate');
  assert(evidence.testParents.includes(appCommit), 'Diagnostic history must retain the exact application candidate');
  for (const file of [...specs, ...supportFiles]) assert((await readFile(file)).equals(await readFile(path.join(sourceDir, file))), 'Diagnostic acceptance spec differs from the candidate: ' + file);
  if (process.env.GITHUB_SHA) assert.equal(evidence.checkedOutTestCommit, process.env.GITHUB_SHA);
  else evidence.testCommit = evidence.checkedOutTestCommit;
  assert.equal(git(sourceDir, 'status', '--porcelain', '--untracked-files=no'), '', 'Candidate build modified tracked application files');
  const manifest = JSON.parse(await readFile(path.join(sourceDir, 'package.json'), 'utf8'));
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  const prefix = 'CHROMAFORGE-' + manifest.version;
  const distribution = path.join(sourceDir, 'dist');
  const matches = (await readdir(distribution)).filter(file => /^CHROMAFORGE-.*\.zip$/.test(file));
  assert.equal(matches.length, 1, 'Exactly one candidate ZIP is required');
  assert.equal(matches[0], prefix + '.zip');
  const zip = await readFile(path.join(distribution, matches[0]));
  evidence.archive = { file: prefix + '.zip', bytes: zip.length, sha256: hash(zip) };
  assert.equal(zip.length, expectedBytes, 'Built candidate ZIP differs from the audited byte size');
  assert.equal(evidence.archive.sha256, expectedSha, 'Built candidate ZIP differs from the audited SHA-256');
  evidence.testFiles = Object.fromEntries(await Promise.all([...specs, ...supportFiles,
    'e2e/platform/release-progress.cjs', 'e2e/platform/webkit-diagnostic.mjs', 'playwright.config.ts']
    .map(async file => [file, hash(await readFile(file))])));
  const work = await mkdtemp(path.join(os.tmpdir(), 'chromaforge-chrome-mixer-diagnostic-'));
  const entries = unzipSync(zip);
  for (const [name, data] of Object.entries(entries)) {
    assert(name.startsWith(prefix + '/') && !name.includes('\\'));
    assert(!name.split('/').some(part => part === '..' || part === '.' || part.includes(':')));
    const target = path.join(work, ...name.split('/'));
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, data);
  }
  const root = path.join(work, prefix);
  const launcher = await readFile(path.join(root, 'scripts/play.mjs'));
  assert(launcher.equals(await readFile(path.join(sourceDir, 'scripts/play.mjs'))), 'The package must use its original candidate launcher');
  evidence.launcher = { file: 'scripts/play.mjs', sha256: hash(launcher) };
  const socket = createServer();
  await new Promise((resolve, reject) => socket.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  const serverLog = await open(path.join(evidenceDir, 'server.log'), 'w');
  server = spawn(process.execPath, [path.join(root, 'scripts/play.mjs')], {
    cwd: root, env: { ...process.env, PORT: String(port) }, stdio: ['ignore', serverLog.fd, serverLog.fd],
  });
  const baseURL = 'http://127.0.0.1:' + port;
  let ready = false;
  for (let i = 0; i < 100; i++) {
    assert.equal(server.exitCode, null, 'Packaged launcher exited before serving');
    try {
      const response = await fetch(baseURL);
      if (response.ok) {
        assert((await response.text()).includes('name="chromaforge-standalone"'));
        ready = true; break;
      }
    } catch (error) { if (error instanceof assert.AssertionError) throw error; }
    await delay(100);
  }
  assert(ready, 'Packaged application did not become ready');
  await serverLog.close();
  const cli = createRequire(import.meta.url).resolve('@playwright/test/cli');
  const report = await open(path.join(evidenceDir, 'results.json'), 'w');
  const args = [cli, 'test', ...specs, '--browser=chromium', '--grep', selectedTest,
    '--workers=1', '--retries=0', '--repeat-each=' + repetitions, '--timeout=90000', '--global-timeout=480000',
    '--trace=retain-on-failure', '--reporter=json,./e2e/platform/release-progress.cjs',
    '--output', path.join(evidenceDir, 'test-results')];
  console.log('Testing app candidate', appCommit, 'with diagnostic test commit', evidence.testCommit);
  const run = spawn(process.execPath, args, {
    env: { ...process.env, CHROMAFORGE_URL: baseURL,
      CHROMAFORGE_RELEASE_PROGRESS: path.join(evidenceDir, 'progress.jsonl') },
    stdio: ['ignore', report.fd, 'inherit'],
  });
  const [code, signal] = await once(run, 'exit');
  await report.close();
  evidence.exit = { code, signal };
  evidence.results = JSON.parse(await readFile(path.join(evidenceDir, 'results.json'), 'utf8')).stats;
  // The main CI failure globs require real files, not body-only reporter attachments.
  evidence.retainedFiles = [];
  if (code === 0) {
    const output = path.join(evidenceDir, 'test-results');
    const cases = (await readdir(output, { withFileTypes: true }))
      .filter(entry => entry.isDirectory() && entry.name.startsWith('mix-capture-'));
    assert.equal(cases.length, repetitions, 'Each repetition must retain a concrete output directory');
    const names = ['mixer-live.wav', 'mixer-captured-project.json', 'mixer-live-measurements.json',
      'mixer-rendered.wav', 'mixer-rendered-measurements.json'];
    for (const entry of cases) for (const name of names) {
      const file = path.join(output, entry.name, name), bytes = await readFile(file);
      assert(bytes.length > 0, 'Retained mixer evidence must not be empty: ' + name);
      evidence.retainedFiles.push({ file: path.relative(evidenceDir, file).split(path.sep).join('/'),
        bytes: bytes.length, sha256: hash(bytes) });
    }
    assert.equal(evidence.retainedFiles.length, repetitions * names.length);
  }
  const complete = code === 0 && evidence.results.expected === expectedTests &&
    evidence.results.unexpected === 0 && evidence.results.skipped === 0 && evidence.results.flaky === 0;
  evidence.status = complete ? 'passed' : 'failed';
  process.exitCode = complete ? 0 : 1;
} catch (error) {
  evidence.status = 'error';
  evidence.error = { message: String(error), stack: error?.stack };
  process.exitCode = 1;
} finally {
  server?.kill('SIGTERM');
  evidence.finishedAtUtc = new Date().toISOString();
  await writeFile(path.join(evidenceDir, 'identity.json'), JSON.stringify(evidence, null, 2) + '\n');
  console.log(JSON.stringify(evidence, null, 2));
}
