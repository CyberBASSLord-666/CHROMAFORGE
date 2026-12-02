import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { FACTORY_PRESETS, makeProject, type Project } from '../src/model';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyPhrase } from '../src/loop/phrase';
import { neutralChannel } from '../src/studio/channelSettings';
import { emptyStudio, newTrack } from '../src/studio/model';
import type { RackEffect } from '../src/studio/trackEffects';
import { dismissWavReceipt } from './wav-receipt';
import { toneAmplitude } from './tone-amplitude';

const frequencies = [500, 6000] as const;
const cutoffs = { Dark: 300, Bright: 9000 } as const;
interface Evidence {
  renders: Record<string, { file: string; bytes: number; rate?: number; frames?: number; channels?: number }>;
  comparisons: Record<string, ReturnType<typeof comparison>>;
  transfer?: { variation: string; frequencyHz: number; channel: number; referenceAmplitude: number; actual: number; expected: number }[];
  brightToDarkHighToneRatio?: number;
  savedVersion?: number;
  errors: string[];
}
async function checkpoint(info: TestInfo, evidence: Evidence) {
  await writeFile(info.outputPath('rack-macro-measurements.json'), JSON.stringify(evidence, null, 2));
}

function fixture() {
  const rate = 44100, frames = rate * 2, wav = Buffer.alloc(44 + frames * 2);
  wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36);
  wav.writeUInt32LE(frames * 2, 40);
  for (let frame = 0; frame < frames; frame++) wav.writeInt16LE(Math.round(
    frequencies.reduce((sum, hz) => sum + 4000 * Math.sin(2 * Math.PI * hz * frame / rate), 0),
  ), 44 + frame * 2);
  const studio = emptyStudio(), scene = studio.scenes[0];
  scene.bars = 1;
  const track = newTrack('sample', 'Signal', FACTORY_PRESETS[0]);
  track.id = 'macro-signal'; track.gain = 0.7; track.devices = { ...neutralChannel };
  track.clips[scene.id] = { kind: 'sample', assetId: 'macro-tones' };
  studio.tracks = [track];
  studio.assets = [{ id: 'macro-tones', name: '500 Hz and 6 kHz.wav', mime: 'audio/wav', data: wav.toString('base64') }];
  studio.arrangement = [{ id: 'macro-region', sceneId: scene.id, repeats: 1 }];
  return makeProject('Rack macro lifecycle', FACTORY_PRESETS[0], { ...emptyPhrase(), bpm: 120 },
    defaultMidiSettings(), undefined, studio);
}

async function expand(summary: Locator) {
  if (!(await summary.evaluate(node => (node.parentElement as HTMLDetailsElement).open))) await summary.click();
}

async function mixer(page: Page) {
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  await page.getByRole('button', { name: 'Mixer', exact: true }).click();
  await expand(page.getByLabel('Channel devices for Signal', { exact: true }));
  await expand(page.getByLabel('Track effects on Signal', { exact: true }));
  return page.getByRole('region', { name: 'Effect chain for Signal', exact: true });
}

async function open(page: Page) {
  await page.addInitScript(project => {
    localStorage.setItem('chromaforge.last-session', 'rack-macro-e2e');
    localStorage.setItem('chromaforge.session.v1.rack-macro-e2e', JSON.stringify({ time: Date.now(), project }));
  }, fixture());
  await page.goto('./?workspace=legacy');
  return mixer(page);
}

function pcm(wav: Buffer) {
  expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
  expect(wav.toString('ascii', 8, 12)).toBe('WAVE');
  let rate = 0, channels = 0, format = 0, bits = 0, offset = 0, bytes = 0;
  for (let at = 12; at + 8 <= wav.length;) {
    const size = wav.readUInt32LE(at + 4), kind = wav.toString('ascii', at, at + 4);
    expect(at + 8 + size).toBeLessThanOrEqual(wav.length);
    if (kind === 'fmt ') {
      format = wav.readUInt16LE(at + 8); channels = wav.readUInt16LE(at + 10);
      rate = wav.readUInt32LE(at + 12); bits = wav.readUInt16LE(at + 22);
    } else if (kind === 'data') { offset = at + 8; bytes = size; }
    at += 8 + size + (size & 1);
  }
  // Track stems must preserve floating-point samples, without PCM16 dither.
  expect({ format, channels, bits, rate }).toEqual({ format: 3, channels: 2, bits: 32, rate: 44100 });
  expect(offset).toBeGreaterThan(0); expect(bytes % 8).toBe(0);
  const samples = Float32Array.from({ length: bytes / 4 }, (_, index) => wav.readFloatLE(offset + index * 4));
  expect(samples.every(Number.isFinite)).toBeTruthy();
  const frames = samples.length / channels;
  expect(frames).toBeGreaterThan(rate * 1.6);
  const tone = (hz: number, channel: number) => {
    const start = Math.round(rate * 0.5);
    const window = Float64Array.from({ length: rate }, (_, i) => samples[(start + i) * channels + channel]);
    return toneAmplitude(window, hz, rate);
  };
  return { rate, channels, frames, samples, tone };
}

async function render(page: Page, info: TestInfo, name: string, evidence: Evidence) {
  const panel = page.locator('.studio-exports');
  await expand(panel.locator('summary'));
  await panel.getByLabel('File to export').selectOption('track');
  await panel.getByLabel('Effects tail').selectOption('0');
  const [download] = await Promise.all([page.waitForEvent('download'),
    panel.getByRole('button', { name: 'Render WAV', exact: true }).click()]);
  const bytes = await readFile((await download.path())!), file = name + '.wav', path = info.outputPath(file);
  // Save the raw download before the receipt or WAV format assertions, so a
  // failed validation still leaves the actual audio available in CI artifacts.
  await writeFile(path, bytes);
  await info.attach(file, { path, contentType: 'audio/wav' });
  evidence.renders[name] = { file, bytes: bytes.length };
  await checkpoint(info, evidence);
  await dismissWavReceipt(page, download.suggestedFilename());
  const result = pcm(bytes);
  Object.assign(evidence.renders[name], { rate: result.rate, frames: result.frames, channels: result.channels });
  await checkpoint(info, evidence);
  return result;
}

async function number(control: Locator, value: number) {
  await control.fill(String(value)); await control.press('Enter');
  await expect(control).toHaveValue(String(value));
}

async function macro(control: Locator, tens: number) {
  await control.focus(); await control.press('Home');
  for (let i = 0; i < tens; i++) await control.press('PageUp');
  await expect(control).toHaveValue(String(tens * 10));
}

async function exportProject(page: Page) {
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const desk = page.getByRole('dialog', { name: 'Project desk', exact: true });
  const [download] = await Promise.all([page.waitForEvent('download'),
    desk.getByRole('button', { name: 'Export JSON', exact: true }).click()]);
  const bytes = await readFile((await download.path())!);
  await desk.getByRole('button', { name: 'Close dialog', exact: true }).click();
  return { bytes, project: JSON.parse(bytes.toString('utf8')) as Project };
}

function comparison(actual: ReturnType<typeof pcm>, reference: ReturnType<typeof pcm>) {
  const actualLayout = [actual.rate, actual.channels, actual.frames];
  const referenceLayout = [reference.rate, reference.channels, reference.frames];
  let error = 0, energy = 0, peakError = 0;
  for (let i = 0; i < Math.min(actual.samples.length, reference.samples.length); i++) {
    const delta = actual.samples[i] - reference.samples[i];
    error += delta * delta; energy += reference.samples[i] ** 2; peakError = Math.max(peakError, Math.abs(delta));
  }
  return { actualLayout, referenceLayout, referenceEnergy: energy,
    relativeRmsError: energy ? Math.sqrt(error / energy) : null, peakError };
}

async function unchanged(name: string, actual: ReturnType<typeof pcm>, reference: ReturnType<typeof pcm>, info: TestInfo, evidence: Evidence) {
  const result = comparison(actual, reference);
  evidence.comparisons[name] = result;
  await checkpoint(info, evidence);
  expect(result.actualLayout).toEqual(result.referenceLayout);
  expect(result.referenceEnergy).toBeGreaterThan(1);
  expect(result.peakError).toBeLessThan(1e-7);
  expect(result.relativeRmsError).toBeLessThan(1e-6);
  return result;
}

/** Independent transfer reference: a bilinear-transformed second-order
 * Butterworth low-pass in one half-gain branch, plus a half-gain dry branch.
 * This does not import the application's graph, macro evaluator or filter DSP. */
function parallelMagnitude(hz: number, cutoff: number, rate: number) {
  const frequency = Math.tan(Math.PI * hz / rate) / Math.tan(Math.PI * cutoff / rate);
  const real = 1 - frequency * frequency, imaginary = Math.SQRT2 * frequency;
  const denominator = real * real + imaginary * imaginary;
  return Math.hypot(0.5 + 0.5 * real / denominator, -0.5 * imaginary / denominator);
}

test('rack macro mapping and variations change real audio, recall in one undo step and survive project transfer', async ({ page }, info) => {
  test.setTimeout(150000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  const evidence: Evidence = { renders: {}, comparisons: {}, errors };
  await checkpoint(info, evidence);
  try {
    const chain = await open(page), dry = await render(page, info, 'dry', evidence);

    await chain.getByLabel('Add effect type on Signal', { exact: true }).selectOption('rack');
    await chain.getByRole('button', { name: 'Add track effect', exact: true }).click();
    const branch = chain.getByRole('group', { name: 'Branch 1 · Chain A', exact: true });
    await expand(branch.getByLabel('Track effects on Signal · Chain A', { exact: true }));
    await branch.getByRole('button', { name: 'Add track effect', exact: true }).click();
    const name = chain.getByRole('textbox', { name: 'Rack macro name on Signal', exact: true });
    await name.fill('Tone sweep'); await name.press('Enter');
    await chain.getByLabel('Rack macro target on Signal', { exact: true }).selectOption({
      label: 'Branch 1 · Chain A / 1 · Resonant filter · Filter frequency',
    });
    await chain.getByRole('button', { name: 'Map parameter', exact: true }).click();
    await number(chain.getByRole('spinbutton', { name: 'Tone sweep min for Filter frequency on Signal', exact: true }), cutoffs.Dark);
    await number(chain.getByRole('spinbutton', { name: 'Tone sweep max for Filter frequency on Signal', exact: true }), cutoffs.Bright);
    const cutoff = branch.getByRole('spinbutton', { name: 'Track filter frequency on Signal · Chain A value', exact: true });
    await expect(cutoff).toBeDisabled();
    await expect(branch.getByText('Filter frequency: Controlled by Tone sweep. Edit the macro to change its mapped value.', { exact: true })).toBeVisible();
    const sweep = chain.getByRole('slider', { name: 'Tone sweep on Signal', exact: true });
    const second = chain.getByRole('slider', { name: 'Macro 2 on Signal', exact: true });
    const variationName = chain.getByRole('textbox', { name: 'Rack variation name on Signal', exact: true });

    await macro(sweep, 10); await macro(second, 2);
    await expect(cutoff).toHaveValue(String(cutoffs.Bright));
    await variationName.fill('Bright');
    await chain.getByRole('button', { name: 'Save macro variation', exact: true }).click();
    const bright = await render(page, info, 'bright', evidence);
    await macro(sweep, 0); await macro(second, 8);
    await expect(cutoff).toHaveValue(String(cutoffs.Dark));
    await variationName.fill('Dark');
    await chain.getByRole('button', { name: 'Save macro variation', exact: true }).click();
    const dark = await render(page, info, 'dark', evidence);

    const transfer = (['Bright', 'Dark'] as const).flatMap(variation => frequencies.flatMap(hz => [0, 1].map(channel => {
      const referenceAmplitude = dry.tone(hz, channel);
      const actual = (variation === 'Bright' ? bright : dark).tone(hz, channel) / referenceAmplitude;
      const expected = parallelMagnitude(hz, cutoffs[variation], dry.rate);
      return { variation, frequencyHz: hz, channel, referenceAmplitude, actual, expected };
    })));
    evidence.transfer = transfer;
    evidence.brightToDarkHighToneRatio = bright.tone(6000, 0) / dark.tone(6000, 0);
    evidence.comparisons.brightVersusDark = comparison(bright, dark);
    await checkpoint(info, evidence);
    for (const measurement of transfer) {
      expect(measurement.referenceAmplitude).toBeGreaterThan(0.01);
      // The second branch remains audible. Ignoring the mapped filter, bypassing
      // it, or treating the rack as a single serial filter fails this reference.
      expect(Math.abs(measurement.actual - measurement.expected)).toBeLessThan(0.005);
    }
    expect(evidence.brightToDarkHighToneRatio).toBeGreaterThan(1.5);
    expect(evidence.comparisons.brightVersusDark.actualLayout).toEqual(evidence.comparisons.brightVersusDark.referenceLayout);
    expect(evidence.comparisons.brightVersusDark.relativeRmsError).toBeGreaterThan(0.3);

    const variations = chain.getByLabel('Rack variation on Signal', { exact: true });
    await expect(variations.locator('option')).toHaveText(['Bright', 'Dark']);
    await variations.selectOption({ label: 'Bright' });
    await chain.getByRole('button', { name: 'Recall variation', exact: true }).click();
    await expect(sweep).toHaveValue('100'); await expect(second).toHaveValue('20');
    await expect(cutoff).toHaveValue(String(cutoffs.Bright));
    await unchanged('recalled', await render(page, info, 'recalled', evidence), bright, info, evidence);
    // Both saved knobs must change together. One Undo restores the whole prior
    // variation, not only the last field in the variation's eight-value snapshot.
    await page.getByRole('button', { name: 'Undo Studio edit', exact: true }).click();
    await expect(sweep).toHaveValue('0'); await expect(second).toHaveValue('80');
    await expect(cutoff).toHaveValue(String(cutoffs.Dark));
    await unchanged('undone', await render(page, info, 'undone', evidence), dark, info, evidence);
    await page.getByRole('button', { name: 'Redo Studio edit', exact: true }).click();
    await expect(sweep).toHaveValue('100'); await expect(second).toHaveValue('20');
    await unchanged('redone', await render(page, info, 'redone', evidence), bright, info, evidence);

    const saved = await exportProject(page);
    await writeFile(info.outputPath('rack-macros-saved.json'), saved.bytes);
    evidence.savedVersion = saved.project.version;
    await checkpoint(info, evidence);
    const rack = saved.project.studio.tracks[0].devices!.effects![0] as RackEffect;
    expect(saved.project.version).toBe(18); expect(rack.kind).toBe('rack');
    expect(rack.chains).toHaveLength(2);
    expect(rack.macros).toEqual([{ key: 'macro1', name: 'Tone sweep', mappings: [{
      effectId: rack.chains[0].effects[0].id, key: 'frequency', min: cutoffs.Dark, max: cutoffs.Bright,
    }] }]);
    expect(rack.chains[0].effects[0]).toMatchObject({ kind: 'filter', frequency: 4000, q: Math.SQRT1_2 });
    expect(rack.chains[1].effects).toEqual([]);
    expect(rack.macro1).toBe(1); expect(rack.macro2).toBe(0.2);
    expect(rack.variations?.map(variation => ({ name: variation.name, values: variation.values }))).toEqual([
      { name: 'Bright', values: { macro1: 1, macro2: 0.2, macro3: 0.5, macro4: 0.5, macro5: 0.5, macro6: 0.5, macro7: 0.5, macro8: 0.5 } },
      { name: 'Dark', values: { macro1: 0, macro2: 0.8, macro3: 0.5, macro4: 0.5, macro5: 0.5, macro6: 0.5, macro7: 0.5, macro8: 0.5 } },
    ]);

    // Change the live document, then reopen the exact downloaded bytes through
    // the production importer. All graph IDs and source parameters must survive.
    await macro(sweep, 0);
    await page.getByRole('button', { name: 'Project', exact: true }).click();
    await page.getByLabel('Import project JSON').setInputFiles({ name: 'rack-macros.json', mimeType: 'application/json', buffer: saved.bytes });
    await page.getByRole('button', { name: 'Discard changes', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Project desk', exact: true })).toBeHidden();
    await mixer(page);
    await expect(sweep).toHaveValue('100'); await expect(second).toHaveValue('20');
    await expect(variations.locator('option')).toHaveText(['Bright', 'Dark']);
    await expect(chain.getByRole('spinbutton', { name: 'Tone sweep min for Filter frequency on Signal', exact: true })).toHaveValue('300');
    await expect(chain.getByRole('spinbutton', { name: 'Tone sweep max for Filter frequency on Signal', exact: true })).toHaveValue('9000');
    await unchanged('reopened', await render(page, info, 'reopened', evidence), bright, info, evidence);
    const exportedAgain = await exportProject(page);
    await writeFile(info.outputPath('rack-macros-reopened.json'), exportedAgain.bytes);
    expect(exportedAgain.project.version).toBe(18);
    expect(exportedAgain.project.studio).toEqual(saved.project.studio);
    expect(errors).toEqual([]);

  } finally {
    // Also retain partial progress and browser errors when a UI or PCM assertion
    // fails before the end of this multi-render lifecycle.
    await checkpoint(info, evidence);
    await info.attach('rack-macro-measurements.json', {
      path: info.outputPath('rack-macro-measurements.json'), contentType: 'application/json',
    });
  }
});
