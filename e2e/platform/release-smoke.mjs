// Runs against the distribution in a clean temp directory with no build step.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { unzipSync } from 'fflate';
import { chromium, webkit, _android as android } from 'playwright';
import { expect } from '@playwright/test';

const browserName = process.env.PLATFORM_BROWSER || 'msedge';
const verify = browserName === 'android-webview' ? expect.configure({timeout:30000}) : expect;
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
  // Native WebChromeClient captures first-load errors before the CDP session attaches.
  const messages = [];
  evidence.androidPageEvents = messages;
  const keep = (text) => { if (messages.length < 64) messages.push(text.slice(0, 1200)); };
  p.on('pageerror', (err) => keep('JavaScript: ' + err.message));
  p.on('console', (msg) => {
    if (['warning', 'error'].includes(msg.type())) keep(msg.type() + ': ' + msg.text());
  });
  p.on('requestfailed', req => keep('Request: ' + req.url() + ' — ' + req.failure()?.errorText));
  p.on('response', res => { if (res.status() >= 400) keep('HTTP ' + res.status() + ' ' + res.url()); });
  await p.waitForURL(base + '/', { timeout: 30000 });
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
  await verify(receipt).toBeVisible();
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
  const action = { target: String(target), started: new Date().toISOString() };
  (evidence.androidActions ??= []).push(action);
  const start = performance.now();
  // Locator.evaluate resolves the semantic target without waiting for animation-frame
  // stability. Rendering pressure must not prevent Android from receiving its input.
  const point = await target.evaluate(el => {
    if (el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true') throw Error('Android control is disabled');
    el.scrollIntoView({behavior:'instant',block:'center',inline:'center'});
    const rect = el.getBoundingClientRect(), vp = visualViewport;
    const left = Math.max(rect.left, vp.offsetLeft), top = Math.max(rect.top, vp.offsetTop);
    const right = Math.min(rect.right, vp.offsetLeft + vp.width), bottom = Math.min(rect.bottom, vp.offsetTop + vp.height);
    if (right <= left || bottom <= top) throw Error('Android control is outside the viewport');
    for (const h of [0.5, 0.25, 0.75])
      for (const w of [0.5, 0.25, 0.75]) {
        const x = left + w * (right-left), y = top + h * (bottom-top);
        const hit = document.elementFromPoint(x, y);
        if (hit && el.contains(hit))
          return [(x-vp.offsetLeft)/vp.width, (y-vp.offsetTop)/vp.height];
      }
    throw Error('Android control is obscured at all nine visible hit points');
  }, null, {timeout:30000});
  assert(point.every(n => n > 0 && n < 1), 'Android control must be inside the viewport');
  const rect = adb('shell', 'run-as', 'org.chromaforge.smoke', 'cat', 'files/view-rect.txt');
  assert.match(rect, /^-?\d+ -?\d+ \d+ \d+$/, 'Native WebView layout has not been measured');
  const [left, top, width, height] = rect.split(' ').map(Number);
  const x = String(Math.round(left + point[0] * width)), y = String(Math.round(top + point[1] * height));
  action.point = [Number(x), Number(y)];
  if (hold) adb('shell','input','touchscreen','swipe',x,y,x,y,String(hold));
  else adb('shell','input','touchscreen','tap',x,y);
  action.elapsedMs = Math.round(performance.now() - start);
}
async function record(p) {
  await activate(p, button(p, 'Start audio'));
  await verify(button(p, 'Audio on')).toBeVisible();
  await activate(p, button(p, 'Record WAV'));
  await verify(button(p, 'Finish WAV')).toBeVisible();
  await activate(p, button(p, 'Pads'));
  const pad = p.getByRole('button', { name: /^Pad 1,/ });
  if (browserName === 'android-webview') {
    await activate(p, pad, 480);
  } else {
    await pad.scrollIntoViewIfNeeded();
    await pad.focus();
    await p.keyboard.down('Space');
    await delay(480);
    await p.keyboard.up('Space');
  }
  await delay(180);
  await activate(p, button(p, 'Finish WAV'));
  const bytes = await receiptBytes(p, path.join(evidenceDir, 'performance.wav'));
  evidence.wave = pcm(bytes);
  await verify(p.getByText(/You can reopen this recording from Project/i)).toBeVisible();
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
  await verify(button(s, 'Stop studio')).toBeEnabled();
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
    await field.evaluate(el => el.select());
    adb('shell','input','text',name.replaceAll(' ', '%s'));
    await verify(field).toHaveValue(name);
    if (/mInputShown=true|mIsInputViewShown=true/.test(adb('shell','dumpsys','input_method')))
      adb('shell','input','keyevent','KEYCODE_BACK');
  } else await p.getByLabel('Session name').fill(name);
  await activate(p, button(p, 'Save project'));
  await verify(p.getByRole('button', { name: new RegExp(name) })).toBeVisible();
  await p.reload(browserName === 'android-webview' ? { waitUntil: 'domcontentloaded' } : undefined);
  await activate(p, button(p, 'Project'));
  await verify(p.getByLabel('Session name')).toHaveValue(name);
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
    await next.goto(base);
    await button(next, 'Connect MIDI').click();
    const panel = next.getByRole('dialog', { name: 'MIDI connections' });
    await verify(panel.getByText(/Web MIDI is unavailable here/i)).toBeVisible();
    await button(panel, 'Close dialog').click();
    await button(next, 'Project').click();
    await next.getByLabel('Import portable project bundle').setInputFiles(file);
    await verify(next.getByRole('dialog', { name: 'Project desk' })).toBeHidden({ timeout: 25000 });
    await button(next, 'Project').click();
    await verify(next.getByLabel('Session name')).toHaveValue(name);
    await button(next.getByRole('dialog', { name: 'Project desk' }), 'Close dialog').click();
    await button(next, 'Start audio').click();
    await button(next, 'Studio').click();
    const restored = next.getByRole('region', { name: 'Multitrack studio' });
    await button(restored, 'Launch Pulse').click();
    await verify(button(restored, 'Stop studio')).toBeEnabled();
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
    await page.goto(base);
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
