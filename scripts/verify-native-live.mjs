// Exercise the installed plug-in and packaged workstation together. The temporary launcher URL arrives on stdin.
import { chromium } from '@playwright/test';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const [kind, directory] = process.argv.slice(2);
assert.ok(['instrument', 'effect'].includes(kind));
let raw = '';
for await (const line of process.stdin) raw += line.toString();
const url = new URL(raw.trim());
assert.ok(
  url.hostname === '127.0.0.1' && url.protocol === 'http:' && url.hash.startsWith('#native='),
);
await mkdir(directory, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROMAFORGE_BROWSER || undefined,
  headless: true,
});
try {
  const page = await browser.newPage({
    viewport: { width: 1360, height: 960 },
    acceptDownloads: true,
  });
  page.setDefaultTimeout(25000);
  const errors = [],
    completed = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('response', (response) => {
    if (new URL(response.url()).pathname === '/native/v1/live/block')
      completed.push(response.status());
  });
  const button = (n) => page.getByRole('button', { name: n, exact: true });
  await page.goto(url.href);
  assert.equal(new URL(page.url()).hash, '');
  await button('Start audio').click();
  await button('Timeline').click();
  const panel = page.locator('details.native-print');
  await panel.locator(':scope > summary').click();
  const live = panel.locator('.native-live');
  await live.locator('summary').click();
  await live.getByLabel('Live buffer').selectOption('2048:6');
  if (kind === 'effect') await live.getByLabel('Effect input').selectOption('played');
  await live.getByRole('button', { name: 'Start live monitoring', exact: true }).click();
  const stop = live.getByRole('button', { name: 'Stop live monitoring', exact: true });
  await stop.waitFor({ timeout: 60000 });
  await page.getByLabel('Native monitor timing').waitFor();
  await button('Record WAV').click();
  await page.waitForTimeout(500);
  await page.keyboard.down('a');
  await page.keyboard.down('d');
  await page.keyboard.down('g');
  try {
    await page.waitForFunction(
      () => /dBFS/.test(document.querySelector('.native-live dd:last-child')?.textContent ?? ''),
      null,
      { timeout: 15000 },
    );
    await page.waitForTimeout(750);
  } finally {
    await page.keyboard.up('a');
    await page.keyboard.up('d');
    await page.keyboard.up('g');
  }
  await page.waitForTimeout(550);
  const stats = await live.locator('dl').innerText();
  const [take] = await Promise.all([page.waitForEvent('download'), button('Finish WAV').click()]);
  const file = resolve(directory, 'live-browser-' + kind + '.wav');
  await take.saveAs(file);
  const receipt = page.getByRole('dialog', { name: 'Your WAV recording' });
  const [copy] = await Promise.all([
    page.waitForEvent('download'),
    receipt.getByRole('link', { name: 'Download WAV', exact: true }).click(),
  ]);
  const bytes = await readFile(file);
  assert.deepEqual(await readFile(await copy.path()), bytes);
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
  assert.equal(bytes.readUInt16LE(22), 2);
  assert.equal(bytes.readUInt16LE(34), 16);
  const frames = bytes.readUInt32LE(40) / 4;
  let square = 0,
    peak = 0;
  for (let at = 44; at + 1 < bytes.length; at += 2) {
    const v = bytes.readInt16LE(at) / 32768;
    peak = Math.max(peak, Math.abs(v));
    square += v * v;
  }
  const rms = Math.sqrt(square / (2 * frames));
  assert.ok(
    rms > 0.00005 && completed.filter((code) => code === 200).length > 15,
    'Expected a real-time PCM performance.',
  );
  assert.deepEqual(errors, []);
  await receipt.getByRole('button', { name: 'Close dialog' }).click();
  const bypass = live.getByRole('button', {
    name: kind === 'effect' ? 'Bypass native effects' : 'Mute native instrument',
  });
  await bypass.click();
  assert.equal(await bypass.getAttribute('aria-pressed'), 'true');
  await bypass.click();
  await stop.click();
  await live.getByRole('button', { name: 'Start live monitoring', exact: true }).waitFor();
  const report = {
    kind,
    browser: browser.version(),
    source: 'Installed plug-in + loopback HTTP audio blocks + browser WAV recorder',
    successfulBlocks: completed.filter((r) => r === 200).length,
    frames,
    rate: bytes.readUInt32LE(24),
    rms,
    peak,
    timing: stats.split('\n'),
    pageErrors: errors,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
  await writeFile(
    resolve(directory, 'live-browser-' + kind + '.json'),
    JSON.stringify(report, null, 2) + '\n',
  );
  console.log(JSON.stringify(report));
} finally {
  await browser.close();
}
