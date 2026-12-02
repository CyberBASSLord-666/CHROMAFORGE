import { dismissWavReceipt } from './wav-receipt';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { makeProject, FACTORY_PRESETS } from '../src/model';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyStudio, emptySteps, newTrack } from '../src/studio/model';
import { emptyTimeline } from '../src/timeline/model';

function sourceTone() {
  const rate = 22050,
    frames = rate,
    bytes = Buffer.alloc(44 + 2 * frames);
  bytes.write('RIFF');
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(rate, 24);
  bytes.writeUInt32LE(rate * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(2 * frames, 40);
  for (let i = 0; i < frames; i++)
    bytes.writeInt16LE(Math.round(5000 * Math.sin((2 * Math.PI * i * 770) / rate)), 44 + i * 2);
  return bytes;
}
function measure(bytes: Buffer) {
  const floating = bytes.readUInt16LE(20) === 3,
    offset = floating ? 58 : 44,
    stride = floating ? 8 : 4,
    rate = bytes.readUInt32LE(24);
  const count = (bytes.length - offset) / stride;
  let strength = 0;
  const n = 2048;
  for (let k = 0; k + n < count; k += n) {
    let re = 0,
      im = 0;
    for (let i = 0; i < n; i++) {
      const v = floating
        ? bytes.readFloatLE(offset + (i + k) * stride)
        : bytes.readInt16LE(offset + (i + k) * stride) / 32768;
      const p = (2 * Math.PI * i * 770) / rate;
      re += v * Math.cos(p);
      im += v * Math.sin(p);
    }
    strength = Math.max(strength, (2 * Math.hypot(re, im)) / n);
  }
  return { floating, count, strength };
}
async function download(page: Page, button: Locator) {
  const [d] = await Promise.all([page.waitForEvent('download'), button.click()]);
  await dismissWavReceipt(page, d.suggestedFilename());
  return measure(await readFile((await d.path())!));
}
test('a disk-backed timeline take reaches live Studio capture, the combined master, and only its aligned stem', async ({
  page,
}) => {
  test.setTimeout(75000);
  const phrase = emptyPhrase();
  phrase.bpm = 120;
  const studio = emptyStudio(),
    scene = studio.scenes[0];
  scene.bars = 1;
  const kit = newTrack('drums', 'Pulse', FACTORY_PRESETS[0]),
    steps = emptySteps();
  steps[0][0] = true;
  kit.clips[scene.id] = { kind: 'drums', steps };
  studio.tracks.push(kit);
  studio.arrangement.push({ id: 'one', sceneId: scene.id, repeats: 1 });
  const timeline = emptyTimeline(120);
  timeline.lengthBeats = 8;
  const project = makeProject(
    'Arrangement print',
    FACTORY_PRESETS[0],
    phrase,
    defaultMidiSettings(),
    undefined,
    studio,
    undefined,
    timeline,
  );
  await page.addInitScript((p) => {
    localStorage.setItem('chromaforge.last-session', 'take-probe');
    localStorage.setItem(
      'chromaforge.session.v1.take-probe',
      JSON.stringify({ time: Date.now(), project: p }),
    );
  }, project);
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: 'Timeline', exact: true }).click();
  await page
    .getByLabel('Import timeline audio file')
    .setInputFiles({ name: 'Reference.wav', mimeType: 'audio/wav', buffer: sourceTone() });
  await expect(page.locator('.take-status')).toContainText('added at beat');
  const linear = await download(page, page.getByRole('button', { name: 'Export timeline WAV' }));
  expect(linear.strength).toBeGreaterThan(0.05);
  expect(linear.count).toBe(4 * 44100);
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  const region = page.getByRole('region', { name: 'Multitrack studio' });
  await region.getByRole('button', { name: 'Arrange', exact: true }).click();
  await page.getByRole('button', { name: 'Record WAV', exact: true }).click();
  await region.getByRole('button', { name: 'Play arrangement', exact: true }).click();
  await expect(region.getByText('Arrangement live')).toBeVisible();
  await page.waitForTimeout(600);
  const live = await download(page, page.getByRole('button', { name: 'Finish WAV', exact: true }));
  expect(live.strength).toBeGreaterThan(0.04);
  await region.getByRole('button', { name: 'Stop studio', exact: true }).click();
  const rack = page.locator('.studio-exports');
  await rack.locator('summary').click();
  await rack.getByLabel('Effects tail').selectOption('0');
  const master = await download(
    page,
    rack.getByRole('button', { name: 'Render WAV', exact: true }),
  );
  expect(master.strength).toBeGreaterThan(0.05);
  expect(master.count).toBe(linear.count);
  await rack.getByLabel('File to export').selectOption('track');
  for (const [name, isTake] of [
    ['Pulse', false],
    ['Audio 1', true],
  ] as const) {
    await rack.getByLabel('Stem track').selectOption({ label: name });
    const stem = await download(
      page,
      rack.getByRole('button', { name: 'Render WAV', exact: true }),
    );
    expect(stem.count).toBe(master.count);
    expect(stem.floating).toBe(true);
    if (isTake) expect(stem.strength).toBeGreaterThan(0.05);
    else expect(stem.strength).toBeLessThan(0.02);
  }
});

test('linear MIDI regions and disk-backed audio reach one downloaded WAV without a scene chain', async ({
  page,
}) => {
  const studio = emptyStudio();
  const source = studio.scenes[0].id;
  const instrument = newTrack('synth', 'Late entrance', FACTORY_PRESETS[0]);
  const phrase = emptyPhrase();
  phrase.bars = 1;
  const key = { source: 'keys', id: 'note', note: 60 };
  phrase.layers = [
    {
      id: 'performance',
      events: [
        { beat: 0, event: { type: 'noteOn', ...key, velocity: 0.85 } },
        { beat: 1.5, event: { type: 'noteOff', ...key } },
      ],
    },
  ];
  instrument.clips[source] = { kind: 'synth', phrase };
  instrument.regions = [
    { id: 'placed', sceneId: source, startBeat: 4, lengthBeats: 2, offsetBeats: 0.125 },
  ];
  studio.tracks = [instrument];
  const timeline = emptyTimeline(120);
  timeline.lengthBeats = 8;
  const project = makeProject(
    'Song-grid alignment',
    FACTORY_PRESETS[0],
    emptyPhrase(),
    defaultMidiSettings(),
    undefined,
    studio,
    undefined,
    timeline,
  );
  await page.addInitScript((p) => {
    localStorage.setItem('chromaforge.last-session', 'independent-grid');
    localStorage.setItem(
      'chromaforge.session.v1.independent-grid',
      JSON.stringify({ time: Date.now(), project: p }),
    );
  }, project);
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: 'Timeline', exact: true }).click();
  await page
    .getByLabel('Import timeline audio file')
    .setInputFiles({ name: 'Early tone.wav', mimeType: 'audio/wav', buffer: sourceTone() });
  await expect(page.locator('.take-status')).toContainText('added at beat');
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  await page
    .getByRole('region', { name: 'Multitrack studio' })
    .getByRole('button', { name: 'Arrange', exact: true })
    .click();
  const rack = page.locator('.studio-exports');
  await rack.locator('summary').click();
  await rack.getByLabel('Effects tail').selectOption('0');
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    rack.getByRole('button', { name: 'Render WAV', exact: true }).click(),
  ]);
  const wav = await readFile((await file.path())!);
  const { count, strength } = measure(wav);
  expect(count).toBe(4 * 44100);
  expect(strength).toBeGreaterThan(0.05);
  const peak = (start: number, end: number) => {
    let amplitude = 0;
    for (let n = Math.round(start * 44100); n < Math.round(end * 44100); n++)
      amplitude = Math.max(amplitude, Math.abs(wav.readInt16LE(44 + n * 4)) / 32768);
    return amplitude;
  };
  expect(peak(1.4, 1.6)).toBeLessThan(0.0001);
  expect(peak(2.08, 2.45)).toBeGreaterThan(0.012);
});
