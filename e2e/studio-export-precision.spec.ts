import { expect, test, type Page } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { encodeWav } from '../src/audio/wav';
import { makeProject, FACTORY_PRESETS } from '../src/model';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyPhrase } from '../src/loop/phrase';
import { emptyStudio, newTrack } from '../src/studio/model';
import { defaultRouting } from '../src/studio/routing';
import { dismissWavReceipt, expectSavedExports } from './wav-receipt';

const rate = 44100;
async function sourceProject() {
  const studio = emptyStudio(),
    scene = studio.scenes[0];
  scene.bars = 1;
  const track = newTrack('sample', 'Transient pair', FACTORY_PRESETS[0]);
  track.gain = 1;
  const samples = new Float32Array(rate * 2);
  for (let i = 0; i < rate; i++) {
    const attack = [0.3, 0.75].find((time) => i >= time * rate && i < time * rate + 2400);
    if (attack === undefined) continue;
    const t = i / rate - attack,
      env = Math.exp(-t * 37);
    samples[2 * i] = 1.7 * env * Math.cos(2 * Math.PI * 277 * t);
    samples[2 * i + 1] = -0.92 * env * Math.cos(2 * Math.PI * 661 * t);
  }
  const source = Buffer.from(await encodeWav([samples.buffer], rate, 'float32').arrayBuffer());
  studio.assets.push({
    id: 'transient',
    name: 'Transient pair.wav',
    mime: 'audio/wav',
    data: source.toString('base64'),
  });
  studio.routing = { ...defaultRouting, echoGain: 0.6, feedback: 0.4, delayBeats: 0.5 };
  track.route = { group: null, echo: 0.6, room: 0 };
  track.clips[scene.id] = { kind: 'sample', assetId: 'transient' };
  studio.tracks = [track];
  studio.arrangement = [{ id: 'play', sceneId: scene.id, repeats: 1 }];
  return makeProject(
    'Precision test',
    FACTORY_PRESETS[0],
    { ...emptyPhrase(), bpm: 120 },
    defaultMidiSettings(),
    undefined,
    studio,
  );
}
function readWav(bytes: Buffer) {
  expect(bytes.toString('ascii', 0, 4)).toBe('RIFF');
  expect(bytes.readUInt32LE(4)).toBe(bytes.length - 8);
  let fmt = 0,
    data = 0,
    frames = 0;
  for (let p = 12; p + 8 <= bytes.length; ) {
    const id = bytes.toString('ascii', p, p + 4),
      size = bytes.readUInt32LE(p + 4);
    if (id === 'fmt ') fmt = p + 8;
    if (id === 'fact') frames = bytes.readUInt32LE(p + 8);
    if (id === 'data') data = p + 8;
    p += 8 + size + (size & 1);
  }
  expect(fmt).toBeGreaterThan(0);
  expect(data).toBeGreaterThan(0);
  const type = bytes.readUInt16LE(fmt),
    bits = bytes.readUInt16LE(fmt + 14),
    width = bits / 8;
  expect(bytes.readUInt16LE(fmt + 2)).toBe(2);
  expect(bytes.readUInt32LE(fmt + 4)).toBe(rate);
  expect(bytes.readUInt16LE(fmt + 12)).toBe(2 * width);
  expect(bytes.readUInt32LE(fmt + 8)).toBe(rate * 2 * width);
  const n = (bytes.length - data) / (width * 2);
  if (type === 3) expect(frames).toBe(n);
  const left = new Float32Array(n),
    right = new Float32Array(n);
  for (let i = 0; i < n; i++)
    for (const ch of [0, 1]) {
      const k = data + (2 * i + ch) * width;
      (ch ? right : left)[i] =
        type === 3 ? bytes.readFloatLE(k) : bytes.readIntLE(k, width) / 2 ** (bits - 1);
    }
  return { data: [left, right], type, bits, n };
}
async function output(page: Page) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Render WAV', exact: true }).click(),
  ]);
  const filename = download.suggestedFilename();
  await dismissWavReceipt(page, filename);
  return { filename, bytes: await readFile((await download.path())!) };
}
test('master precision preserves the limited stereo transients and tail for all encodings, while isolated stems retain float headroom', async ({
  page,
}, info) => {
  await page.addInitScript(
    (p) => {
      localStorage.setItem('chromaforge.last-session', 'precision');
      localStorage.setItem(
        'chromaforge.session.v1.precision',
        JSON.stringify({ time: Date.now(), project: p }),
      );
    },
    await sourceProject(),
  );
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  const panel = page.locator('.studio-exports');
  await panel.locator('summary').click();
  const precision = panel.getByLabel('WAV precision');
  await expect(precision).toHaveValue('pcm16');
  await panel.getByLabel('Effects tail').selectOption('2');
  await panel.getByLabel('Render range').selectOption('selection');
  await panel.getByLabel('Render start beat').fill('0.25');
  await panel.getByLabel('Render end beat').fill('2.25');
  const decoded = [];
  for (const [format, bits] of [
    ['pcm16', 16],
    ['pcm24', 24],
    ['float32', 32],
  ] as const) {
    await precision.selectOption(format);
    const { filename, bytes } = await output(page);
    expect(filename).toMatch(
      format === 'pcm16' ? /-mix\.wav$/ : new RegExp('-mix-' + format + '\\.wav$'),
    );
    const parsed = readWav(bytes);
    expect(parsed.type).toBe(bits === 32 ? 3 : 1);
    expect(parsed.bits).toBe(bits);
    // Both range boundaries fall on half-frames, so use the encoder's independently rounded absolute locators.
    expect(parsed.n).toBe(Math.ceil((1.125 + 2) * rate) - Math.round(0.125 * rate));
    if (process.env.CHROMAFORGE_FFMPEG) {
      const path = info.outputPath('studio-master-' + format + '.wav');
      await writeFile(path, bytes);
      const ff = spawnSync(
        process.env.CHROMAFORGE_FFMPEG,
        ['-v', 'error', '-i', path, '-f', 'f32le', 'pipe:1'],
        { maxBuffer: 5_000_000 },
      );
      expect(ff.status, ff.stderr?.toString()).toBe(0);
      expect(ff.stdout.length).toBe(parsed.n * 8);
      for (let i = 0; i < parsed.n; i += 787)
        expect(ff.stdout.readFloatLE(i * 8)).toBe(parsed.data[0][i]);
    }
    decoded.push(parsed);
  }
  const [pcm16, pcm24, fp] = decoded;
  let first = -1,
    tail = 0,
    peak = 0,
    error16 = 0,
    error24 = 0,
    off16 = 0,
    stereo = 0;
  for (let i = 0; i < fp.n; i++)
    for (const c of [0, 1]) {
      const v = fp.data[c][i];
      if (Math.abs(v) > 0.04 && first < 0) first = i;
      peak = Math.max(peak, Math.abs(v));
      if (i > rate) tail = Math.max(tail, Math.abs(v));
      error16 = Math.max(error16, Math.abs(v - pcm16.data[c][i]));
      error24 = Math.max(error24, Math.abs(v - pcm24.data[c][i]));
      if (pcm24.data[c][i] !== pcm16.data[c][i]) off16++;
      if (c === 0 && Math.abs(v - fp.data[1][i]) > 0.01) stereo++;
    }
  expect(first / rate).toBeGreaterThan(0.17);
  expect(first / rate).toBeLessThan(0.2);
  expect(peak).toBeGreaterThan(0.6);
  expect(peak).toBeLessThan(1);
  expect(tail).toBeGreaterThan(0.005);
  expect(stereo).toBeGreaterThan(500);
  expect(error16).toBeLessThanOrEqual(0.5 / 32768);
  expect(error24).toBeLessThanOrEqual(0.5 / 8388608);
  expect(off16).toBeGreaterThan(4000);
  await panel.getByLabel('File to export').selectOption('track');
  await expect(precision).toHaveCount(0);
  const stem = readWav((await output(page)).bytes);
  expect(stem.bits).toBe(32);
  expect(stem.type).toBe(3);
  expect(stem.n).toBe(fp.n);
  expect(stem.data[0].reduce((m, v) => Math.max(m, Math.abs(v)), 0)).toBeGreaterThan(1.05);
  await expectSavedExports(page, 'Studio export', 4);
});
