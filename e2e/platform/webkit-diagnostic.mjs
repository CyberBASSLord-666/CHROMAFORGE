import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, open, readFile, readdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { unzipSync } from 'fflate';

const appCommit = '9481ac9ffd30e6d144f663dcf370a0163628f58d';
const expectedSha = '92f3cf22b284bad6d3dfb1a97e50e5800a5d1a7c52f7023ec40b72cdc0d66b29';
const prefix = 'CHROMAFORGE-1.17.0';
const evidenceDir = path.resolve('diagnostic-evidence');
const sourceDir = path.resolve('.diagnostic-input');
const specs = ['e2e/returns-and-display.spec.ts', 'e2e/user-multisample.spec.ts', 'e2e/scene-capture.spec.ts'];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const evidence = {
  status: 'running', appCommit, testCommit: process.env.GITHUB_SHA || 'local',
  sourceRun: 46523216423, artifactId: 15428138254,
  host: { platform: os.platform(), release: os.release(), arch: os.arch(), node: process.version },
  physicalHardwareTested: false,
  scope: 'Instrumented source-checkout tests against the original checksum-pinned packaged application; no rebuild or release-gate substitution.',
};
let server;
await mkdir(evidenceDir, { recursive: true });
try {
  const matches = (await readdir(sourceDir, { recursive: true })).filter(file => path.basename(file) === prefix + '.zip');
  assert.equal(matches.length, 1, 'Exactly one candidate ZIP is required');
  const zip = await readFile(path.join(sourceDir, matches[0]));
  evidence.archive = { file: prefix + '.zip', bytes: zip.length, sha256: hash(zip) };
  assert.equal(zip.length, 44574547);
  assert.equal(evidence.archive.sha256, expectedSha);
  evidence.testFiles = Object.fromEntries(await Promise.all(specs.map(async file => [file, hash(await readFile(file))])));
  const work = await mkdtemp(path.join(os.tmpdir(), 'chromaforge-webkit-diagnostic-'));
  const entries = unzipSync(zip);
  for (const [name, data] of Object.entries(entries)) {
    assert(name.startsWith(prefix + '/') && !name.includes('\\'));
    assert(!name.split('/').some(part => part === '..' || part === '.' || part.includes(':')));
    const target = path.join(work, ...name.split('/'));
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, data);
  }
  const root = path.join(work, prefix);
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
  const args = [cli, 'test', ...specs, '--browser=webkit',
    '--grep', 'failed startup, Panic|a held key survives cold audio startup|two mapped layers sound together|capture an actual bar-quantized',
    '--workers=1', '--retries=0', '--repeat-each=3', '--timeout=90000', '--global-timeout=480000',
    '--trace=retain-on-failure', '--reporter=json,./e2e/platform/release-progress.cjs',
    '--output', path.join(evidenceDir, 'test-results')];
  console.log('Testing the original app commit', appCommit, 'with test commit', evidence.testCommit);
  const run = spawn(process.execPath, args, {
    env: { ...process.env, CHROMAFORGE_URL: baseURL,
      CHROMAFORGE_RELEASE_PROGRESS: path.join(evidenceDir, 'progress.jsonl') },
    stdio: ['ignore', report.fd, 'inherit'],
  });
  const [code, signal] = await once(run, 'exit');
  await report.close();
  evidence.exit = { code, signal };
  evidence.results = JSON.parse(await readFile(path.join(evidenceDir, 'results.json'), 'utf8')).stats;
  evidence.status = code === 0 ? 'passed' : 'failed';
  process.exitCode = code === 0 ? 0 : 1;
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
