// Runs against the distribution in a clean temp directory with no build step.
import { legacyURL } from '../legacy-url.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { mkdir, mkdtemp, open, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { unzipSync } from 'fflate';
import { chromium, webkit, _android as android } from 'playwright';
import { expect } from '@playwright/test';
import { verifyPackagedGuitar } from './recorded-bank.mjs';

const browserName = process.env.PLATFORM_BROWSER || 'msedge';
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
let server, browser, device, androidPort, page;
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
const button = (owner, name) => owner.getByRole('button', { name, exact: true });
async function releaseFeatureChecks(base) {
  const browserType = browserName === 'webkit' ? 'webkit' : 'chromium';
  const env = { ...process.env, CHROMAFORGE_URL: base };
  if (browserName === 'msedge' && !env.CHROMAFORGE_BROWSER) {
    env.CHROMAFORGE_BROWSER = process.platform === 'win32'
      ? path.join(env['ProgramFiles(x86)'], 'Microsoft', 'Edge', 'Application', 'msedge.exe')
      : '/opt/microsoft/msedge/msedge';
  }
  const cli = createRequire(import.meta.url).resolve('@playwright/test/cli');
  const specs = [
    'e2e/multisample-performance.spec.ts',
    'e2e/recordings-library.spec.ts',
    'e2e/master-levels.spec.ts',
    'e2e/borrowed-daylight.spec.ts',
    'e2e/returns-and-display.spec.ts',
    'e2e/mixer-automation.spec.ts',
    'e2e/mix-capture.spec.ts',
    'e2e/channel-devices.spec.ts',
    'e2e/track-effects.spec.ts',
    'e2e/rack-macros.spec.ts',
    'e2e/startup-shortcuts.spec.ts',
    'e2e/stage-modal.spec.ts',
    'e2e/linear-arrangement.spec.ts',
    'e2e/scene-capture.spec.ts',
    'e2e/clip-launch.spec.ts',
    'e2e/song-time.spec.ts',
    'e2e/portable-passage.spec.ts',
    'e2e/aligned-stems.spec.ts',
    'e2e/consolidate-range.spec.ts',
    'e2e/late-crest.spec.ts',
    'e2e/controller-check.spec.ts',
    'e2e/midi.spec.ts',
    'e2e/content-collections.spec.ts',
    'e2e/clip-volume-envelope.spec.ts',
    'e2e/timeline-selection-wav.spec.ts',
    'e2e/process-take.spec.ts',
    'e2e/take-audition.spec.ts',
    'e2e/cable-calibration.spec.ts',
    'e2e/piano-roll-rows.spec.ts',
    'e2e/groove-pool.spec.ts',
    'e2e/track-freeze.spec.ts',
    'e2e/user-multisample.spec.ts',
    'e2e/granular-samples.spec.ts',
    'e2e/user-instrument-render.spec.ts',
    'e2e/saved-searches.spec.ts',
    'e2e/native-print.spec.ts',
    'e2e/live-track-rack.spec.ts',
    'e2e/wav-groove.spec.ts',
    'e2e/reference-picture.spec.ts',
    'e2e/sample-browser.spec.ts',
    'e2e/glasshouse.spec.ts',
    'e2e/mpe-input.spec.ts',
    'e2e/mpe-clip.spec.ts',
    'e2e/device-workshop.spec.ts',
    'e2e/device-pitch-effects.spec.ts',
    'e2e/track-capacity.spec.ts',
    'e2e/midi-song-preview.spec.ts',
    'e2e/live-song-import.spec.ts',
    'e2e/punch.spec.ts',
    'e2e/drum-rack.spec.ts',
    'e2e/drum-pad-tone.spec.ts',
    'e2e/drum-transcription.spec.ts',
    'e2e/midi-round-trip.spec.ts',
    'e2e/wav-commands.spec.ts',
    'e2e/wav-download-preference.spec.ts',
    'e2e/learning.spec.ts',
    'e2e/focused-instrument.spec.ts',
    'e2e/learning-workshops.spec.ts',
    'e2e/tidal-thread.spec.ts',
  ];
  const progress = path.join(evidenceDir, 'release-progress.jsonl');
  const reportPath = path.join(evidenceDir, 'release-features.json');
  const globalTimeoutMs = 26 * 60 * 1000;
  const args = [
    cli, 'test', ...specs, '--browser', browserType,
    '--reporter=json,./e2e/platform/release-progress.cjs',
    '--workers=1', '--retries=0', '--timeout=90000', '--global-timeout', String(globalTimeoutMs),
    '--output', path.join(evidenceDir, 'feature-results'),
  ];
  const report = await open(reportPath, 'w');
  try {
    execFileSync(process.execPath, args, {
      env: { ...env, CHROMAFORGE_RELEASE_PROGRESS: progress },
      timeout: globalTimeoutMs + 60000, stdio: ['ignore', report.fd, 'inherit'],
    });
  } finally {
    await report.close();
  }
  const { stats, suites } = JSON.parse(await readFile(reportPath, 'utf8'));
  const events = (await readFile(progress, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  const planned = events.find(event => event.event === 'plan')?.tests || [];
  const passed = events.filter(event => event.event === 'finish' && event.status === 'passed');
  const passedIds = new Set(passed.map(event => event.id));
  for (const file of specs) {
    assert(suites.some(suite => suite.file?.replaceAll('\\', '/').endsWith(path.basename(file))),
      'Missing release feature spec: ' + file);
  }
  assert(planned.length >= specs.length && planned.length === passed.length &&
    planned.every(test => passedIds.has(test.id)) && stats.expected === planned.length &&
    !stats.unexpected && !stats.skipped && !stats.flaky, 'Every scheduled release scenario must pass');
  evidence.releaseFeatures = { specs, planned: planned.length, passed: stats.expected, durationMs: stats.duration };
  evidence.checks.push(
    'Played the recorded guitar, recovered WAVs, measured exported levels, rendered Borrowed Daylight, verified cold-start input, edited a mixed arrangement, authored a multisample instrument, edited MPE notes, processed a MIDI device, reopened a large session, imported MIDI song tracks and punched in a replacement take',
  );
}
const adb = (...args) =>
  execFileSync(process.env.ADB || 'adb', args, { encoding: 'utf8', timeout: 30000 }).trim();
async function setupAndroid(base, port) {
  const devices = await android.devices({ omitDriverInstall: true });
  assert.equal(devices.length, 1, 'One Android emulator must be connected');
  [device] = devices;
  androidPort = port;
  adb('reverse', 'tcp:' + port, 'tcp:' + port);
  adb('shell', 'am', 'force-stop', 'org.chromaforge.smoke');
  adb('shell', 'am', 'start', '-W', '-n', 'org.chromaforge.smoke/.Player', '--es', 'origin', base);
  const view = await device.webView({ pkg: 'org.chromaforge.smoke' }, { timeout: 40000 });
  const p = await view.page();
  page = p;
  // Attach before reloading the fresh page so early module/boot exceptions are captured.
  const messages = [];
  evidence.androidPageEvents = messages;
  const keep = (text) => { if (messages.length < 64) messages.push(text.slice(0, 1200)); };
  p.on('pageerror', (err) => keep('JavaScript: ' + err.message));
  p.on('console', (msg) => {
    if (['warning', 'error'].includes(msg.type())) keep(msg.type() + ': ' + msg.text());
  });
  p.on('requestfailed', req => keep('Request: ' + req.url() + ' — ' + req.failure()?.errorText));
  p.on('response', res => { if (res.status() >= 400) keep('HTTP ' + res.status() + ' ' + res.url()); });
  await p.waitForURL(legacyURL(base), { timeout: 30000 });
  await p.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
  evidence.android = {
    device: device.model(),
    os: adb('shell', 'getprop', 'ro.build.version.release'),
    sdk: adb('shell', 'getprop', 'ro.build.version.sdk'),
    image: adb('shell', 'getprop', 'ro.build.fingerprint'),
    emulator: adb('shell', 'getprop', 'ro.kernel.qemu'),
    provider: adb('shell', 'dumpsys', 'webviewupdate')
      .split('\n')
      .find((s) => /Current WebView package/i.test(s))
      ?.trim(),
  };
  assert.equal(evidence.android.emulator, '1', 'Expected a virtual device');
  assert(evidence.android.provider, 'Missing WebView package version');
  const startup = performance.now();
  await p.waitForFunction(() => !!document.querySelector('#root .audio-button'), null, {
    polling: 250, timeout: 90000,
  });
  evidence.android.instrumentReadyMs = Math.round(performance.now() - startup);
  return p;
}
async function receiptBytes(p, filename) {
  const receipt = p.getByRole('dialog', { name: 'Your WAV recording', exact: true });
  await expect(receipt).toBeVisible();
  const link = receipt.getByRole('link', { name: 'Download WAV', exact: true });
  if (browserName === 'android-webview') {
    // The Android host is an embedded WebView with no download-manager UI.
    // Read the actual WAV Blob offered by the instrument’s export link.
    const raw = await link.evaluate(async (anchor) => {
      const response = await fetch(anchor.href),
        blob = await response.blob();
      return await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(reader.error);
        reader.onload = () => resolve(reader.result.split(',')[1]);
        reader.readAsDataURL(blob);
      });
    });
    const bytes = Buffer.from(raw, 'base64');
    await writeFile(filename, bytes);
    return bytes;
  }
  const [download] = await Promise.all([p.waitForEvent('download'), link.click()]);
  assert(download.suggestedFilename().toLowerCase().endsWith('.wav'));
  await download.saveAs(filename);
  return readFile(filename);
}
async function activate(p, target, hold = 0) {
  if (browserName !== 'android-webview') return target.click();
  // Android input is in physical screen pixels. The WebView occupies a measured
  // native rectangle and its visual viewport supplies any CSS zoom/scroll offsets.
  await target.scrollIntoViewIfNeeded();
  await expect(target).toBeEnabled({ timeout: 20000 });
  const point = await target.evaluate(el => {
    const rect = el.getBoundingClientRect(), vp = visualViewport;
    const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
    const hit = document.elementFromPoint(x, y);
    if (!hit || !el.contains(hit)) throw Error('The center of the requested Android control is obscured.');
    return [(x - vp.offsetLeft) / vp.width, (y - vp.offsetTop) / vp.height];
  });
  assert(point.every(n => n > 0 && n < 1), 'Android control must be inside the viewport');
  const rect = adb('shell', 'run-as', 'org.chromaforge.smoke', 'cat', 'files/view-rect.txt');
  assert.match(rect, /^-?\d+ -?\d+ \d+ \d+$/, 'Native WebView layout has not been measured');
  const [left, top, width, height] = rect.split(' ').map(Number);
  const x = String(Math.round(left + point[0] * width)), y = String(Math.round(top + point[1] * height));
  if (hold) adb('shell','input','touchscreen','swipe',x,y,x,y,String(hold));
  else adb('shell','input','touchscreen','tap',x,y);
}
async function record(p) {
  await activate(p, button(p, 'Start audio'));
  await expect(button(p, 'Audio on')).toBeVisible();
  await activate(p, button(p, 'Record WAV'));
  await expect(button(p, 'Finish WAV')).toBeVisible();
  await activate(p, button(p, 'Pads'));
  const pad = p.getByRole('button', { name: /^Pad 1,/ });
  await pad.scrollIntoViewIfNeeded();
  if (browserName === 'android-webview') {
    await activate(p, pad, 480);
  } else {
    await pad.focus();
    await p.keyboard.down('Space');
    await delay(480);
    await p.keyboard.up('Space');
  }
  await delay(180);
  await activate(p, button(p, 'Finish WAV'));
  const bytes = await receiptBytes(p, path.join(evidenceDir, 'performance.wav'));
  evidence.wave = pcm(bytes);
  await expect(p.getByText(/You can reopen this recording from Project/i)).toBeVisible();
  await activate(p, button(p.getByRole('dialog', { name: 'Your WAV recording' }), 'Close dialog'));
  await p.reload(browserName === 'android-webview' ? { waitUntil: 'domcontentloaded' } : undefined);
  await activate(p, button(p, 'Project'));
  await activate(p, button(p, 'Last WAV'));
  const second = await receiptBytes(p, path.join(work, 'reopened.wav'));
  assert.equal(hash(second), evidence.wave.sha256);
  evidence.checks.push(
    browserName === 'android-webview'
      ? 'Recorded audible output in Android WebView and re-read its identical WAV export Blob after reload'
      : 'Downloaded an audible PCM WAV and recovered identical bytes after reload',
  );
  await activate(p, button(p.getByRole('dialog', { name: 'Your WAV recording' }), 'Close dialog'));
  const desk = p.getByRole('dialog', { name: 'Project desk' });
  if (await desk.isVisible()) await activate(p, button(desk, 'Close dialog'));
}
async function demo(p) {
  await activate(p, button(p, 'Studio'));
  const s = p.getByRole('region', { name: 'Multitrack studio' });
  await activate(p, button(s, 'Load demo'));
  await activate(p, button(s, 'Launch Pulse'));
  await expect(button(s, 'Stop studio')).toBeEnabled();
  await p
    .screenshot({ path: path.join(evidenceDir, 'demo.png'), animations: 'disabled', timeout: 5000 })
    .catch((error) => {
      evidence.screenshotWarning = error instanceof Error ? error.message : String(error);
    });
  await activate(p, button(s, 'Stop studio'));
  evidence.checks.push('Launched and stopped the multitrack factory demo');
}
async function project(p, base) {
  const name = 'Platform check ' + browserName;
  await activate(p, button(p, 'Project'));
  if (browserName === 'android-webview') {
    const field = p.getByLabel('Session name');
    await activate(p, field);
    await field.fill(name);
    adb('shell','input','keyevent','KEYCODE_BACK');
  } else await p.getByLabel('Session name').fill(name);
  await activate(p, button(p, 'Save project'));
  await expect(p.getByRole('button', { name: new RegExp(name) })).toBeVisible();
  await p.reload(browserName === 'android-webview' ? { waitUntil: 'domcontentloaded' } : undefined);
  await activate(p, button(p, 'Project'));
  await expect(p.getByLabel('Session name')).toHaveValue(name);
  evidence.checks.push('Reopened named project after reload');
  if (!browser) return;
  const pending = p.waitForEvent('download');
  await button(p, 'Export project bundle').click();
  const download = await pending,
    file = path.join(evidenceDir, 'project.chromaforge');
  await download.saveAs(file);
  const bundle = await readFile(file);
  const document = JSON.parse(Buffer.from(unzipSync(bundle)['project.json']).toString('utf8'));
  assert.equal(document.name, name);
  assert(
    document.studio.tracks.length > 1 && document.studio.arrangement.length > 0,
    'Portable bundle must contain the multitrack song',
  );
  evidence.projectBundle = {
    sha256: hash(bundle),
    bytes: bundle.length,
    tracks: document.studio.tracks.length,
    sections: document.studio.arrangement.length,
  };
  const clean = await browser.newContext({ acceptDownloads: true });
  try {
    await clean.addInitScript(() =>
      Object.defineProperty(navigator, 'requestMIDIAccess', {
        configurable: true,
        value: undefined,
      }),
    );
    const next = await clean.newPage();
    await next.goto(legacyURL(base));
    await button(next, 'Connect MIDI').click();
    const panel = next.getByRole('dialog', { name: 'MIDI connections' });
    await expect(panel.getByText(/Web MIDI is unavailable here/i)).toBeVisible();
    await button(panel, 'Close dialog').click();
    await button(next, 'Project').click();
    await next.getByLabel('Import portable project bundle').setInputFiles(file);
    await expect(next.getByRole('dialog', { name: 'Project desk' })).toBeHidden({ timeout: 25000 });
    await button(next, 'Project').click();
    await expect(next.getByLabel('Session name')).toHaveValue(name);
    await button(next.getByRole('dialog', { name: 'Project desk' }), 'Close dialog').click();
    await button(next, 'Start audio').click();
    await button(next, 'Studio').click();
    const restored = next.getByRole('region', { name: 'Multitrack studio' });
    await button(restored, 'Launch Pulse').click();
    await expect(button(restored, 'Stop studio')).toBeEnabled();
    await button(restored, 'Stop studio').click();
    evidence.checks.push(
      'Imported the portable bundle into a clean profile and played the restored scene',
      'Verified explicit Web MIDI unavailable fallback',
    );
  } finally {
    await clean.close();
  }
}
try {
  const root = await extract(),
    { base, port } = await boot(root);
  if (browserName === 'android-webview') {
    page = await setupAndroid(base, port);
  } else {
    const engine = browserName === 'webkit' ? webkit : chromium;
    const launch = process.env.CHROMAFORGE_BROWSER
      ? { executablePath: process.env.CHROMAFORGE_BROWSER }
      : browserName === 'msedge'
        ? { channel: 'msedge' }
        : browserName === 'mac-coremidi'
          ? { channel: 'chrome' }
          : {};
    browser = await engine.launch({ headless: true, ...launch });
    evidence.browserVersion = browser.version();
    const ctx = await browser.newContext({
      acceptDownloads: true,
      viewport: { width: 1220, height: 840 },
      reducedMotion: 'reduce',
    });
    page = await ctx.newPage();
    await page.goto(legacyURL(base));
  }
  page.setDefaultTimeout(15000);
  evidence.runtime = await page.evaluate(() => ({
    userAgent: navigator.userAgent,
    secure: isSecureContext,
    webAudio: typeof AudioContext,
    webMidi: typeof navigator.requestMIDIAccess,
    audioWorklet: typeof AudioWorkletNode,
    indexedDB: typeof indexedDB,
    standalone: !!document.querySelector('meta[name="chromaforge-standalone"]'),
  }));
  assert(evidence.runtime.secure && evidence.runtime.standalone);
  if (browserName === 'android-webview') evidence.browserVersion = evidence.runtime.userAgent;
  if (browserName === 'mac-coremidi') {
    const { testCoreMidi } = await import('./coremidi/acceptance.mjs');
    await testCoreMidi({ page, root, work, base, evidence, evidenceDir });
  } else {
    await record(page);
    await demo(page);
    await project(page, base);
    if (browserName === 'msedge' || browserName === 'webkit') {
      await browser.close();
      browser = undefined;
      await releaseFeatureChecks(base);
    }
  }
  evidence.status = 'passed';
} catch (e) {
  evidence.status = 'failed';
  evidence.error = e instanceof Error ? e.message : String(e);
  if (page && browserName === 'android-webview') {
    try {
      evidence.androidPageAtFailure = await Promise.race([
        page.evaluate(() => ({
          url: location.href, title: document.title, ready: document.readyState,
          visibility: document.visibilityState, width: innerWidth, height: innerHeight,
          rootChildren: document.getElementById('root')?.childElementCount,
          buttons: [...document.querySelectorAll('button')].slice(0,25).map(b => b.getAttribute('aria-label') || b.textContent?.trim()),
          text: document.body.innerText.slice(0,1400),
          resources: performance.getEntriesByType('resource').slice(0,45).map(r => ({name:r.name,ms:Math.round(r.duration)})),
        })),
        delay(5000).then(() => ({ unavailable: 'WebView did not answer within 5 seconds' })),
      ]);
    } catch (err) { evidence.androidPageAtFailure = { unavailable: String(err) }; }
  }
  if (page)
    await page
      .screenshot({ path: path.join(evidenceDir, 'failure.png'), timeout: 4000 })
      .catch(() => {});
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  await device?.close().catch(() => {});
  if (androidPort) {
    try {
      adb('reverse', '--remove', 'tcp:' + androidPort);
    } catch {}
  }
  server?.kill();
  if (server && server.exitCode === null && !server.signalCode)
    await Promise.race([new Promise((r) => server.once('exit', r)), delay(2000)]);
  await writeFile(path.join(evidenceDir, 'evidence.json'), JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence, null, 2));
  await rm(work, { recursive: true, force: true, maxRetries: 3, retryDelay: 250 });
}
