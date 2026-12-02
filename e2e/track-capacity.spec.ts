import { expect, test, type Page } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';
import { makeProject, exportProject, FACTORY_PRESETS } from '../src/model';
import { applyUserInstrument } from '../src/model/userInstrument';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyPhrase } from '../src/loop/phrase';
import { emptyStudio, newTrack } from '../src/studio/model';
import { defaultRouting } from '../src/studio/routing';
import { newTimelineTrack, emptyTimeline } from '../src/timeline/model';
import { dismissWavReceipt } from './wav-receipt';

async function evidence(name: string, body: Buffer | string, contentType: string) {
  const path = test.info().outputPath(name);
  await writeFile(path, body);
  await test.info().attach(name, { path, contentType });
}

const frequency = (note: number) => 440 * 2 ** ((note - 69) / 12);
function session() {
  const patch = {
    ...FACTORY_PRESETS[0],
    osc1: 'sine' as const,
    osc2: 'sine' as const,
    mix: 0,
    sub: 0,
    noise: 0,
    attack: 0.005,
    decay: 0.1,
    sustain: 0.95,
    release: 0.05,
    cutoff: 8800,
    resonance: 0.7,
    detune: 0,
    lfoDepth: 0,
    drive: 0,
    chorus: 0,
    delay: 0,
    reverb: 0,
  };
  const studio = emptyStudio();
  const scene = studio.scenes[0];
  scene.name = 'Full ensemble';
  scene.bars = 1;
  studio.arrangement = [{ id: 'run', sceneId: scene.id, repeats: 1 }];
  studio.routing = {
    ...defaultRouting,
    groups: [{ id: 'lead', name: 'Lead bus', gain: 0.75, mute: false }],
  };
  studio.tracks = Array.from({ length: 32 }, (_, i) => {
    const last = i === 31;
    const t = newTrack('synth', last ? 'Lantern lead' : 'Ensemble ' + (i + 1), patch);
    t.gain = last ? 0.75 : 0.11;
    t.pan = last ? 1 : -1;
    if (last) t.route = { group: 'lead', echo: 0, room: 0 };
    const note = last ? 81 : 42 + i;
    const phrase = emptyPhrase();
    phrase.bars = 1;
    phrase.layers = [
      {
        id: 'score',
        events: [
          {
            beat: 0,
            event: {
              type: 'noteOn',
              note,
              id: 'a',
              source: 'score',
              velocity: 0.9,
            },
          },
          {
            beat: 3.9,
            event: { type: 'noteOff', note, id: 'a', source: 'score' },
          },
        ],
      },
    ];
    t.clips[scene.id] = { kind: 'synth', phrase };
    return t;
  });
  const timeline = emptyTimeline(120);
  timeline.tracks = Array.from({ length: 64 }, (_, i) =>
    newTimelineTrack(i === 63 ? 'Desk return' : 'Mic ' + (i + 1)),
  );
  return makeProject(
    'Capacity session',
    patch,
    emptyPhrase(),
    defaultMidiSettings(),
    undefined,
    studio,
    undefined,
    timeline,
  );
}
async function load(page: Page, fixture = session()) {
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const desk = page.getByRole('dialog', { name: 'Project desk' });
  await desk.getByLabel('Import project JSON').setInputFiles({
    name: 'capacity.json',
    mimeType: 'application/json',
    buffer: Buffer.from(exportProject(fixture)),
  });
  await expect(desk).toBeHidden({ timeout: 30000 });
  return fixture;
}
async function wav(page: Page, button: string) {
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: button, exact: true }).click(),
  ]);
  await dismissWavReceipt(page, file.suggestedFilename());
  return readFile((await file.path())!);
}
function magnitude(wav: Buffer, hz: number, ch: number) {
  const format = wav.readUInt16LE(20),
    channels = wav.readUInt16LE(22),
    rate = wav.readUInt32LE(24);
  const stride = wav.readUInt16LE(32),
    width = stride / channels,
    start = wav.indexOf('data', 36) + 8;
  expect(start).toBeGreaterThanOrEqual(44);
  expect([1, 3]).toContain(format);
  const count = Math.floor((wav.length - start) / stride);
  const size = Math.min(8192, count);
  let max = 0;
  for (let base = 0; base + size <= count; base += Math.max(1, Math.floor(size / 2))) {
    let x = 0,
      y = 0;
    for (let i = 0; i < size; i++) {
      const pos = start + (base + i) * stride + Math.min(ch, channels - 1) * width;
      const sample =
        format === 3 ? wav.readFloatLE(pos) : wav.readIntLE(pos, width) / 2 ** (8 * width - 1);
      const v = sample * (1 - Math.cos((2 * Math.PI * i) / size));
      const phase = (2 * Math.PI * hz * i) / rate;
      x += v * Math.cos(phase);
      y += v * Math.sin(phase);
    }
    max = Math.max(max, Math.hypot(x, y) / size);
  }
  return max;
}
test('32 simultaneous Studio tracks reach the recorder, last-track solo/mute, and routed stem export', async ({
  page,
}) => {
  test.setTimeout(120000);
  const fixture = await load(page);
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  const studio = page.getByRole('region', { name: 'Multitrack studio' });
  const mixer = studio.getByRole('button', { name: 'Mixer', exact: true });
  const launch = async () => {
    await studio.getByRole('button', { name: 'Session', exact: true }).click();
    await page.getByRole('button', { name: 'Record WAV', exact: true }).click();
    await studio.getByRole('button', { name: 'Launch Full ensemble', exact: true }).click();
    await expect(studio.getByText('Session live')).toBeVisible();
    await page.waitForTimeout(800);
    const result = await wav(page, 'Finish WAV');
    await studio.getByRole('button', { name: 'Stop studio' }).click();
    return result;
  };
  const mix = await launch();
  const start = performance.now();
  const amplitudes = Array.from({ length: 31 }, (_, i) => magnitude(mix, frequency(42 + i), 0));
  expect(Math.min(...amplitudes)).toBeGreaterThan(0.00008);
  const high = magnitude(mix, 880, 1);
  expect(high).toBeGreaterThan(0.01);
  await mixer.click();
  await expect(studio.locator('.studio-strip')).toHaveCount(8);
  const finder = studio.getByRole('searchbox', { name: 'Find Studio tracks' });
  await finder.fill('32 lantern');
  await expect(studio.locator('.studio-strip')).toHaveCount(1);
  await studio.getByRole('button', { name: 'Solo Lantern lead' }).click();
  const solo = await launch();
  expect(magnitude(solo, 880, 1)).toBeGreaterThan(0.01);
  expect(magnitude(solo, frequency(60), 0)).toBeLessThan(0.0001);
  await mixer.click();
  await studio.getByRole('button', { name: 'Mute Lantern lead' }).click();
  const muted = await launch();
  expect(magnitude(muted, 880, 1)).toBeLessThan(0.0001);
  await mixer.click();
  await studio.getByRole('button', { name: 'Mute Lantern lead' }).click();
  await studio.getByRole('button', { name: 'Solo Lantern lead' }).click();
  const organize = page.locator('.track-organizer');
  await organize.locator('summary').click();
  await organize.getByRole('checkbox', { name: '2. Ensemble 2', exact: true }).check();
  await organize.getByRole('checkbox', { name: '32. Lantern lead', exact: true }).check();
  await organize.getByLabel('Place selected tracks').selectOption('before');
  await organize.getByLabel('Destination track').selectOption(fixture.studio.tracks[2].id);
  await organize.getByRole('button', { name: 'Move selected tracks' }).click();
  await expect(
    organize.getByRole('checkbox', { name: '3. Lantern lead', exact: true }),
  ).toBeChecked();
  await page.getByLabel('Undo Studio edit').click();
  await expect(
    organize.getByRole('checkbox', { name: '32. Lantern lead', exact: true }),
  ).toBeChecked();
  await page.getByLabel('Redo Studio edit').click();
  await expect(
    organize.getByRole('checkbox', { name: '3. Lantern lead', exact: true }),
  ).toBeChecked();
  await evidence('studio-track-organizer.png', await organize.screenshot(), 'image/png');
  const output = page.locator('.studio-exports');
  await output.locator('summary').click();
  await output.getByLabel('File to export').selectOption('track');
  await output.getByLabel('Stem track').selectOption(fixture.studio.tracks[31].id);
  await output.getByLabel('Effects tail').selectOption('0');
  const renderStart = performance.now();
  const stem = await wav(page, 'Render WAV');
  const renderMs = Math.round(performance.now() - renderStart);
  expect(magnitude(stem, 880, 1)).toBeGreaterThan(0.01);
  expect(magnitude(stem, frequency(60), 0)).toBeLessThan(0.0001);
  await evidence('stereo-ensemble.wav', mix, 'audio/wav');
  await evidence('track32.wav', stem, 'audio/wav');
  const metrics = {
    tracks: 32,
    leftPitchesMeasured: amplitudes.length,
    weakestLeftPitch: Math.min(...amplitudes),
    rightLead: high,
    rightLeadMuted: magnitude(muted, 880, 1),
    stemRenderMs: renderMs,
    elapsedSinceFullMixMs: Math.round(performance.now() - start),
  };
  console.log('Capacity capture', JSON.stringify(metrics));
  await evidence('capacity-audio.json', JSON.stringify(metrics), 'application/json');
});

function beep() {
  const rate = 24000,
    frames = rate / 2;
  const wav = Buffer.alloc(44 + frames * 2);
  wav.write('RIFF');
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++)
    wav.writeInt16LE(Math.round(8192 * Math.sin((2 * Math.PI * 997 * i) / rate)), 44 + i * 2);
  return wav;
}
test('64 Timeline tracks remain navigable at 320px, route audio to the last track and survive a portable restore', async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: 320, height: 740 });
  const p = await load(page);
  const views = page.getByRole('navigation', { name: 'Workspace views' });
  await views.getByRole('button', { name: 'Studio', exact: true }).click();
  await page.getByRole('button', { name: 'Mixer', exact: true }).click();
  const studio = page.getByRole('region', { name: 'Multitrack studio' });
  await studio.getByRole('searchbox', { name: 'Find Studio tracks' }).fill('no such instrument');
  await expect(studio.getByText('No matching tracks')).toBeVisible();
  await studio.getByRole('button', { name: 'Show all tracks' }).click();
  for (let i = 0; i < 3; i++)
    await studio.getByRole('button', { name: 'Next Studio tracks' }).click();
  await expect(studio.getByRole('button', { name: 'Solo Lantern lead' })).toBeVisible();
  await expect(studio.getByRole('button', { name: 'Next Studio tracks' })).toBeDisabled();
  await views.getByRole('button', { name: 'Timeline', exact: true }).click();
  const timeline = page.getByRole('searchbox', {
    name: 'Find Timeline tracks',
  });
  await timeline.fill('64 desk');
  await expect(page.getByRole('button', { name: /^Scrub track / })).toHaveCount(1);
  const dest = page.getByLabel('Timeline track', { exact: true });
  await dest.selectOption(p.timeline.tracks[63].id);
  await expect(page.getByLabel('Scrub track Desk return', { exact: true })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
  await page.getByLabel('Import timeline audio file').setInputFiles({
    name: 'Calibration.wav',
    mimeType: 'audio/wav',
    buffer: beep(),
  });
  const recorder = page.getByRole('region', { name: 'Timeline take recorder' });
  await expect(recorder.getByRole('status')).toContainText('added at beat');
  await page.getByLabel('Timeline export format').selectOption('track');
  const audio = await wav(page, 'Export timeline WAV');
  const peak = magnitude(audio, 997, 0);
  expect(peak).toBeGreaterThan(0.04);
  const organize = page.locator('.track-organizer');
  await organize.locator('summary').click();
  await organize.getByRole('checkbox', { name: '4. Mic 4', exact: true }).check();
  await organize.getByRole('checkbox', { name: '64. Desk return', exact: true }).check();
  await organize.getByRole('button', { name: 'Move selected tracks' }).click();
  await expect(dest).toHaveValue(p.timeline.tracks[63].id);
  await expect(
    organize.getByRole('checkbox', { name: '2. Desk return', exact: true }),
  ).toBeChecked();
  await page.getByLabel('Undo timeline edit').click();
  await expect(
    organize.getByRole('checkbox', { name: '64. Desk return', exact: true }),
  ).toBeChecked();
  await page.getByLabel('Redo timeline edit').click();
  await expect(
    organize.getByRole('checkbox', { name: '2. Desk return', exact: true }),
  ).toBeChecked();
  const alignment = await organize
    .getByRole('checkbox', { name: '2. Desk return', exact: true })
    .evaluate((checkbox) => {
      const icon = checkbox.getBoundingClientRect();
      const label = checkbox.nextElementSibling!.getBoundingClientRect();
      return {
        center: Math.abs(icon.y + icon.height / 2 - label.y - label.height / 2),
        gap: label.x - icon.right,
      };
    });
  expect(alignment.center).toBeLessThanOrEqual(2);
  expect(alignment.gap).toBeGreaterThan(3);
  await expect(page.locator('.toast')).toBeHidden({ timeout: 8000 });
  await evidence('timeline-organizer-320px.png', await organize.screenshot(), 'image/png');
  const project = page.getByRole('button', { name: 'Project', exact: true });
  await project.click();
  await page.getByRole('button', { name: 'Save project', exact: true }).click();
  await expect(page.getByRole('button', { name: /Capacity session/ })).toBeVisible();
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export project bundle' }).click(),
  ]);
  const bytes = await readFile((await file.path())!);
  const members = unzipSync(bytes);
  const doc = JSON.parse(Buffer.from(members['project.json']).toString());
  expect(doc.version).toBe(12);
  expect(doc.studio.tracks).toHaveLength(32);
  expect(doc.timeline.tracks).toHaveLength(64);
  expect(
    doc.timeline.tracks
      .filter((t: { id: string }) => t.id !== p.timeline.tracks[63].id)
      .every((t: { takes: unknown[] }) => t.takes.length === 0),
  ).toBe(true);
  expect(doc.timeline.tracks[1].id).toBe(p.timeline.tracks[63].id);
  const take = doc.timeline.tracks[1].takes[0];
  expect(members['audio/' + take.assetId + '.wav'].length).toBeGreaterThan(20000);
  const other = await browser.newContext({
    baseURL,
    viewport: { width: 390, height: 844 },
  });
  try {
    const fresh = await other.newPage();
    await fresh.goto('/?workspace=legacy');
    await fresh.getByRole('button', { name: 'Project', exact: true }).click();
    await fresh.getByLabel('Import portable project bundle').setInputFiles({
      name: 'capacity.chromaforge',
      mimeType: 'application/octet-stream',
      buffer: bytes,
    });
    await expect(fresh.getByRole('dialog', { name: 'Project desk' })).toBeHidden({
      timeout: 30000,
    });
    await fresh
      .getByRole('navigation', { name: 'Workspace views' })
      .getByRole('button', { name: 'Timeline', exact: true })
      .click();
    await fresh
      .getByLabel('Timeline track', { exact: true })
      .selectOption(p.timeline.tracks[63].id);
    await expect(fresh.getByRole('searchbox', { name: 'Find Timeline tracks' })).toBeVisible();
    await expect(fresh.getByText('1–8 of 64', { exact: true })).toBeVisible();
    await fresh.getByLabel('Timeline export format').selectOption('track');
    const restored = await wav(fresh, 'Export timeline WAV');
    expect(restored.equals(audio)).toBe(true);
  } finally {
    await other.close();
  }
  const metrics = {
    width: 320,
    tracks: 64,
    audibleLane: 64,
    rootOverflowPixels: overflow,
    wavBytes: audio.length,
    bundleBytes: bytes.length,
    sourceAmplitude: peak,
  };
  console.log('Capacity package', JSON.stringify(metrics));
  await evidence('track64.wav', audio, 'audio/wav');
  await evidence('capacity-package.json', JSON.stringify(metrics), 'application/json');
});

test('32 private sample banks keep the first instrument audible through a full-scene launch', async ({
  page,
}) => {
  test.setTimeout(90000);
  const project = session();
  const keys = [46, 69];
  project.studio.tracks.forEach((track, i) => {
    const note = i === 31 ? 81 : 42 + i;
    const rate = 24000,
      frames = rate / 2,
      pcm = Buffer.alloc(frames * 2);
    // Use a frequency unrelated to the played key so a substituted oscillator cannot pass.
    const hz = i === 0 ? 283 : 310 + 3 * i;
    for (let frame = 0; frame < frames; frame++)
      pcm.writeInt16LE(Math.round(12000 * Math.sin((2 * Math.PI * hz * frame) / rate)), 2 * frame);
    track.patch = applyUserInstrument(track.patch, {
      name: 'Recorded ' + (i + 1),
      samples: [
        {
          id: 'source',
          name: 'wave',
          rate,
          frames,
          pcm: pcm.toString('base64'),
        },
      ],
      zones: [
        {
          root: note,
          lowKey: 0,
          highKey: 127,
          lowVelocity: 1,
          highVelocity: 127,
          sampleIds: ['source'],
          loop: true,
        },
      ],
    });
    track.solo = i === 0;
    track.gain = 0.75;
  });
  await load(page, project);
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  await page.getByRole('button', { name: 'Record WAV', exact: true }).click();
  await page.getByRole('button', { name: 'Launch Full ensemble', exact: true }).click();
  await expect(page.getByText('Session live', { exact: true })).toBeVisible();
  await page.waitForTimeout(780);
  const result = await wav(page, 'Finish WAV');
  const measured = magnitude(result, 283, 0);
  expect(measured).toBeGreaterThan(0.005);
  expect(magnitude(result, 283, 1)).toBeLessThan(0.0001);
  for (const note of keys)
    expect(magnitude(result, frequency(note), 0)).toBeLessThan(measured / 10);
  await evidence('first-of-32-recorded-banks.wav', result, 'audio/wav');
  console.log('Recorded bank 1 of 32', measured);
});
