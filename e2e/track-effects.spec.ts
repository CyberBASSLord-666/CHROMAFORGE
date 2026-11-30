import { expect, test, type Page } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { makeProject, serializeProject, FACTORY_PRESETS } from '../src/model';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyPhrase } from '../src/loop/phrase';
import { emptyStudio, newTrack } from '../src/studio/model';
import { neutralChannel } from '../src/studio/channelSettings';
import { newTrackEffect, type TrackEffect } from '../src/studio/trackEffects';
import { dismissWavReceipt } from './wav-receipt';

function fixture(effects: TrackEffect[] = [], ramp = false, frequency = 220, amplitude = 5000) {
  const rate = 22050, frames = rate * 4, data = Buffer.alloc(44 + frames * 2);
  data.write('RIFF'); data.writeUInt32LE(data.length - 8, 4); data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22);
  data.writeUInt32LE(rate, 24); data.writeUInt32LE(rate * 2, 28);
  data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34); data.write('data', 36);
  data.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++) data.writeInt16LE(Math.round(amplitude * Math.sin(2 * Math.PI * frequency * i / rate)), 44 + i * 2);
  const studio = emptyStudio(), scene = studio.scenes[0], track = newTrack('sample', 'Signal', FACTORY_PRESETS[0]);
  scene.bars = 2;
  track.gain = 0.7;
  if (effects.length) track.devices = { ...neutralChannel, effects };
  track.clips[scene.id] = { kind: 'sample', assetId: 'source' };
  studio.assets = [{ id: 'source', name: 'Sine.wav', mime: 'audio/wav', data: data.toString('base64') }];
  studio.tracks = [track]; studio.arrangement = [{ id: 'song', sceneId: scene.id, repeats: 1 }];
  if (ramp) studio.conductor = { tempo: [{ beat: 0, bpm: 100, rampTo: 160 }, { beat: 6, bpm: 160 }], meter: [], endBeat: 8 };
  return makeProject('Effects', FACTORY_PRESETS[0], emptyPhrase(), defaultMidiSettings(), undefined, studio);
}
async function open(page: Page, project: ReturnType<typeof fixture>) {
  await page.addInitScript(p => {
    localStorage.setItem('chromaforge.last-session', 'effects');
    localStorage.setItem('chromaforge.session.v1.effects', JSON.stringify({ time: Date.now(), project: p }));
  }, project);
  await page.goto('./');
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  await page.getByRole('button', { name: 'Mixer', exact: true }).click();
  await page.getByLabel('Channel devices for Signal').click();
  await page.getByLabel('Track effects on Signal').click();
  const exports = page.locator('.studio-exports');
  await exports.locator('summary').click();
  await exports.getByLabel('File to export').selectOption('track');
  await exports.getByLabel('Effects tail').selectOption('0');
  return exports;
}
function pcm(data: Buffer) {
  const rate = data.readUInt32LE(24), bits = data.readUInt16LE(34), float = data.readUInt16LE(20) === 3;
  const stride = bits / 8 * 2, offset = data.indexOf('data', 36) + 8, frames = (data.length - offset) / stride;
  const sample = (frame: number, channel: number) => {
    const at = offset + frame * stride + channel * bits / 8;
    return float ? data.readFloatLE(at) : data.readIntLE(at, bits / 8) / 2 ** (bits - 1);
  };
  const rms = (start: number, end: number, channel: number) => {
    let sum = 0, count = 0;
    for (let i = Math.floor(start * rate); i < Math.min(frames, end * rate); i++) {
      const v = sample(i, channel); expect(Number.isFinite(v)).toBeTruthy(); sum += v * v; count++;
    }
    return Math.sqrt(sum / Math.max(1, count));
  };
  const tone = (hz: number) => {
    let real = 0, imaginary = 0;
    const from = Math.floor(rate), n = Math.floor(rate / 2);
    for (let i = 0; i < n; i++) {
      const v = sample(from + i, 0), phase = 2 * Math.PI * hz * i / rate;
      real += v * Math.cos(phase); imaginary += v * Math.sin(phase);
    }
    return Math.hypot(real, imaginary) * 2 / n;
  };
  return { rate, frames, sample, rms, tone };
}
async function render(page: Page) {
  const [download] = await Promise.all([page.waitForEvent('download'),
    page.getByRole('button', { name: 'Render WAV', exact: true }).click()]);
  await dismissWavReceipt(page, download.suggestedFilename());
  return pcm(await readFile((await download.path())!));
}
async function value(page: Page, name: string, next: number) {
  const input = page.getByRole('spinbutton', { name: name + ' on Signal value', exact: true });
  await input.fill(String(next)); await input.press('Enter');
}

test('serial effects edit real audio, reorder, bypass, survive project transfer and process frozen stems once', async ({ page }) => {
  test.setTimeout(110000);
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, fixture());
  const dry = await render(page);
  await page.getByLabel('Add effect type on Signal').selectOption('saturation');
  await page.getByRole('button', { name: 'Add track effect', exact: true }).click();
  await value(page, 'Saturation drive', 24); await value(page, 'Saturation mix', 100);
  await value(page, 'Saturation output', -12);
  const saturated = await render(page);
  expect(saturated.tone(660)).toBeGreaterThan(dry.tone(660) * 100 + 0.001);
  await page.getByLabel('Add effect type on Signal').selectOption('filter');
  await page.getByRole('button', { name: 'Add track effect', exact: true }).click();
  await value(page, 'Track filter frequency', 350);
  const filtered = await render(page);
  expect(filtered.tone(660)).toBeLessThan(saturated.tone(660) * 0.4);
  await page.getByRole('button', { name: 'Move effect earlier on Signal' }).click();
  const beforeSaturation = await render(page);
  expect(beforeSaturation.tone(660)).toBeGreaterThan(filtered.tone(660) * 1.8);
  await page.getByRole('button', { name: 'Bypass channel devices on Signal' }).click();
  const bypassed = await render(page);
  expect(bypassed.tone(220) / dry.tone(220)).toBeCloseTo(1, 4);
  await page.getByRole('button', { name: 'Bypass channel devices on Signal' }).click();
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const [saved] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export JSON', exact: true }).click()]);
  const bytes = await readFile((await saved.path())!);
  const restored = JSON.parse(bytes.toString());
  expect(restored.version).toBe(17);
  expect(restored.studio.tracks[0].devices.effects.map((e: TrackEffect) => e.kind)).toEqual(['filter', 'saturation']);
  await page.getByLabel('Import project JSON').setInputFiles({ name: 'effects.json', mimeType: 'application/json', buffer: bytes });
  await page.getByRole('button', { name: 'Discard changes', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Project desk' })).toBeHidden();
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  await page.getByRole('button', { name: 'Arrange', exact: true }).click();
  const freeze = page.locator('.track-freeze');
  await freeze.locator('summary').click();
  await freeze.getByRole('button', { name: 'Freeze track', exact: true }).click();
  await expect(freeze.getByRole('button', { name: 'Unfreeze track', exact: true })).toBeEnabled({ timeout: 30000 });
  const output = page.locator('.studio-exports');
  if (!(await output.evaluate(el => (el as HTMLDetailsElement).open))) await output.locator('summary').click();
  await output.getByLabel('File to export').selectOption('track');
  await output.getByLabel('Effects tail').selectOption('0');
  const frozen = await render(page);
  expect(frozen.tone(660) / beforeSaturation.tone(660)).toBeCloseTo(1, 3);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
});

test('pan and tremolo follow song phase through tempo ramps, ranged WAVs and live recording', async ({ page }) => {
  test.setTimeout(110000);
  const effect = { ...newTrackEffect('motion'), kind: 'motion', mode: 'pan', beats: 2, depth: 1 } as TrackEffect;
  const project = fixture([effect], true);
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  const output = await open(page, project);
  const full = await render(page);
  const secondsAt = (beat: number) => beat <= 6 ? 6 * Math.log1p(beat / 10) : 6 * Math.log(1.6) + (beat - 6) * 60 / 160;
  expect(full.rms(secondsAt(0.48), secondsAt(0.52), 1)).toBeGreaterThan(full.rms(secondsAt(0.48), secondsAt(0.52), 0) * 20);
  expect(full.rms(secondsAt(1.48), secondsAt(1.52), 0)).toBeGreaterThan(full.rms(secondsAt(1.48), secondsAt(1.52), 1) * 20);
  await output.getByLabel('Render range').selectOption('selection');
  await output.getByLabel('Render start beat').fill('3'); await output.getByLabel('Render end beat').fill('7');
  const ranged = await render(page), offset = Math.round(secondsAt(3) * full.rate);
  let error = 0, energy = 0;
  for (let i = Math.floor(ranged.rate * 0.05); i < ranged.frames - ranged.rate * 0.05; i++) for (let c = 0; c < 2; c++) {
    const a = full.sample(i + offset, c), b = ranged.sample(i, c);
    error += (a - b) ** 2; energy += a * a;
  }
  expect(Math.sqrt(error / energy)).toBeLessThan(0.025);
  await output.getByLabel('Render range').selectOption('song');
  await page.getByLabel('Track motion mode on Signal').selectOption('tremolo');
  const tremolo = await render(page);
  expect(tremolo.rms(secondsAt(0.46), secondsAt(0.54), 0)).toBeGreaterThan(tremolo.rms(secondsAt(1.46), secondsAt(1.54), 0) * 30);
  await page.getByRole('button', { name: 'Record WAV', exact: true }).click();
  await page.getByRole('button', { name: 'Play Studio arrangement', exact: true }).click();
  await expect(page.getByText('Arrangement live', { exact: true })).toBeVisible();
  await expect(page.getByText('Stopped', { exact: true }).first()).toBeVisible({ timeout: 15000 });
  const [recorded] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Finish WAV', exact: true }).click()]);
  const live = pcm(await readFile((await recorded.path())!));
  let onset = 0;
  while (onset < live.frames && Math.abs(live.sample(onset, 0)) < 0.002) onset++;
  expect(onset).toBeLessThan(live.frames - live.rate * 2);
  const start = onset / live.rate;
  const loud = live.rms(start + secondsAt(0.46), start + secondsAt(0.54), 0);
  const quiet = live.rms(start + secondsAt(1.46), start + secondsAt(1.54), 0);
  expect(loud).toBeGreaterThan(quiet * 12);
  await writeFile(test.info().outputPath('track-motion-measurements.json'), JSON.stringify({ rangeRelativeRmsError: Math.sqrt(error / energy), liveContrast: loud / quiet, errors }, null, 2));
  expect(errors).toEqual([]);
});

test('parallel saturation retains high-frequency phase at half mix', async ({ page }) => {
  test.setTimeout(60000);
  const effect = { ...newTrackEffect('saturation'), kind: 'saturation', drive: 0, output: 0, mix: 0 } as TrackEffect;
  await open(page, fixture([effect], false, 8000, 500));
  const dry = await render(page);
  await value(page, 'Saturation mix', 100);
  const wet = await render(page);
  await value(page, 'Saturation mix', 50);
  const half = await render(page);
  // At this low input the transfer is almost linear: the two equal-frequency
  // paths must reinforce instead of comb-filtering due to oversampling delay.
  const expected = (dry.tone(8000) + wet.tone(8000)) / 2;
  expect(half.tone(8000) / expected).toBeCloseTo(1, 3);
  expect(half.tone(8000)).toBeGreaterThan(0.005);
});
