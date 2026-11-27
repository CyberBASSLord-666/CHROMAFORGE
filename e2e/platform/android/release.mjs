// Runs against the distribution in a clean temp directory with no build step.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { unzipSync } from 'fflate';
import { verifyNative } from './native-check.mjs';
import { verifyPackagedGuitar } from '../recorded-bank.mjs';

const browserName = 'android-webview';
const sourceDir = path.resolve(process.env.DISTRIBUTION_DIR || 'dist');
const evidenceDir = path.resolve(
  process.env.EVIDENCE_DIR || path.join(os.tmpdir(), 'chromaforge-platform-evidence'),
);
const work = await mkdtemp(path.join(os.tmpdir(), 'chromaforge-release-'));
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
const prefix = 'CHROMAFORGE-' + version;
const archivePath = path.join(sourceDir, prefix + '.zip');
const evidence = {
  status: 'running',
  version,
  commit: process.env.GITHUB_SHA || 'local',
  host: {
    platform: os.platform(),
    arch: os.arch(),
    release: os.release(),
    kernel: os.version(),
    node: process.version,
  },
  browserName,
  physicalAudioOrMidiHardwareTested: false,
  checks: [],
};
const hash = (b) => createHash('sha256').update(b).digest('hex');
let server;
await mkdir(evidenceDir, { recursive: true });
async function extract() {
  const matches = (await readdir(sourceDir)).filter((n) => n === prefix + '.zip');
  assert.equal(matches.length, 1);
  const zip = await readFile(archivePath);
  evidence.archive = { filename: matches[0], sha256: hash(zip), bytes: zip.length };
  if (process.env.CI || process.env.EXPECTED_ARCHIVE_SHA256) {
    assert.match(process.env.EXPECTED_ARCHIVE_SHA256 || '', /^[a-f0-9]{64}$/);
    assert.equal(
      evidence.archive.sha256,
      process.env.EXPECTED_ARCHIVE_SHA256,
      'The transfer must match the verified release ZIP',
    );
  }
  const entries = unzipSync(zip);
  for (const [name, data] of Object.entries(entries)) {
    assert(name.startsWith(prefix + '/'), 'Unexpected ZIP root');
    assert(
      !name.includes('\\') &&
        !name.split('/').some((p) => p === '..' || p === '.' || p.includes(':')),
      'Invalid member name',
    );
    const file = path.join(work, ...name.split('/'));
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, data);
  }
  evidence.archive.entries = Object.keys(entries).length;
  evidence.recordedInstrument = verifyPackagedGuitar(entries, prefix);
  assert(
    entries[prefix + '/.github/workflows/check.yml'],
    'Release workflow is missing from the ZIP',
  );
  assert(
    !Object.keys(entries).some((n) => n.split('/').includes('node_modules')),
    'Release must not contain dependency trees',
  );
  if (process.env.EXPECT_NATIVE_WORKFLOW === '1') {
    assert(
      entries[prefix + '/.github/workflows/platforms.yml'],
      'Native workflow is missing from the release ZIP',
    );
  }
  const root = path.join(work, prefix);
  assert(!(await readdir(root)).includes('node_modules'));
  assert.equal(
    JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).version,
    version,
  );
  return root;
}
async function boot(root) {
  const socket = createServer();
  await new Promise((resolve, reject) =>
    socket.once('error', reject).listen(0, '127.0.0.1', resolve),
  );
  const port = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  server = spawn(process.execPath, [path.join(root, 'scripts', 'play.mjs')], {
    cwd: root,
    env: { ...process.env, PORT: String(port) },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  const base = 'http://127.0.0.1:' + port;
  for (let i = 0; i < 60; i++) {
    if (server.exitCode !== null) throw Error('Release launcher exited prematurely');
    try {
      const r = await fetch(base);
      if (r.ok) {
        assert((await r.text()).includes('name="chromaforge-standalone"'));
        evidence.checks.push(
          'Launched the extracted ZIP with its own server and standalone marker',
        );
        return { base, port };
      }
    } catch (e) {
      if (e instanceof assert.AssertionError) throw e;
    }
    await delay(150);
  }
  throw Error('Release launcher did not become ready');
}
function pcm(bytes) {
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
  assert.equal(bytes.toString('ascii', 8, 12), 'WAVE');
  assert.equal(bytes.readUInt16LE(20), 1);
  assert.equal(bytes.readUInt16LE(22), 2);
  assert.equal(bytes.readUInt16LE(34), 16);
  assert.equal(bytes.readUInt32LE(40), bytes.length - 44);
  const rate = bytes.readUInt32LE(24),
    samples = (bytes.length - 44) / 2;
  let peak = 0,
    energy = 0;
  for (let p = 44; p < bytes.length; p += 2) {
    const value = bytes.readInt16LE(p) / 32768;
    peak = Math.max(peak, Math.abs(value));
    energy += value * value;
  }
  const rms = Math.sqrt(energy / samples),
    duration = samples / (2 * rate);
  assert(
    duration > 0.2 && peak > 0.005 && rms > 0.0005,
    'Recorded stereo WAV must contain the played chord',
  );
  return {
    sha256: hash(bytes),
    bytes: bytes.length,
    rateHz: rate,
    durationSeconds: duration,
    peak,
    rms,
  };
}
try {
  const root = await extract();
  const {base,port} = await boot(root);
  await verifyNative({base,port,evidence,evidenceDir,pcm,work});
  evidence.status='passed';
} catch (err) {
  evidence.status='failed';
  evidence.error=err instanceof Error ? err.message : String(err);
  process.exitCode=1;
} finally {
  server?.kill();
  if (server && server.exitCode===null && !server.signalCode)
    await Promise.race([new Promise(r=>server.once('exit',r)), delay(2000)]);
  await writeFile(path.join(evidenceDir,'evidence.json'),JSON.stringify(evidence,null,2));
  console.log(JSON.stringify(evidence,null,2));
  await rm(work,{recursive:true,force:true,maxRetries:3,retryDelay:250});
}
