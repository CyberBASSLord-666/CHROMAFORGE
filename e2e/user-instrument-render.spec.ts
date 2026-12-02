import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { installSimulatedInput } from './sim-midi-input';
import { maximumSamplerFixture } from '../tests/maximum-sampler-fixture';
import { expect, test, type Page } from '@playwright/test';
import { applyUserInstrument } from '../src/model/userInstrument';
import { exportProject, FACTORY_PRESETS, makeProject } from '../src/model';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyStudio, newTrack } from '../src/studio/model';
import { recording } from './wav-spectrum';
import { dismissWavReceipt } from './wav-receipt';

test('a pooled user instrument restored into Studio renders its velocity layers, alternate take, transposed root and silent key gap into the downloaded WAV', async ({
  page,
}) => {
  const studio = emptyStudio(),
    scene = studio.scenes[0],
    phrase = emptyPhrase();
  const source = [220, 440, 660].map((hz) => {
    const rate = 16000,
      frames = 12000,
      bytes = Buffer.alloc(frames * 2);
    for (let i = 0; i < frames; i++)
      bytes.writeInt16LE(Math.round(24000 * Math.sin((2 * Math.PI * i * hz) / rate)), i * 2);
    return {
      id: String(hz),
      name: String(hz) + ' Hz',
      rate,
      frames,
      pcm: bytes.toString('base64'),
    };
  });
  const base = FACTORY_PRESETS.find((p) => p.recordedBank === 'steel-session')!;
  const sound = applyUserInstrument(
    {
      ...base,
      trimDb: 0,
      release: 0.02,
      drive: 0,
      reverb: 0,
      delay: 0,
      chorus: 0,
      velocitySensitivity: 0,
    },
    {
      name: 'Velocity bells',
      samples: source,
      zones: [
        {
          root: 60,
          lowKey: 48,
          highKey: 72,
          lowVelocity: 1,
          highVelocity: 63,
          sampleIds: ['220', '440'],
        },
        {
          root: 60,
          lowKey: 48,
          highKey: 72,
          lowVelocity: 64,
          highVelocity: 127,
          sampleIds: ['660'],
        },
      ],
    },
  );
  const track = newTrack('synth', 'Printed bells', sound);
  const notes = [
    [60, 48],
    [60, 48],
    [60, 64],
    [72, 64],
    [73, 64],
  ];
  phrase.layers = [
    {
      id: 'performance',
      events: notes.flatMap(([note, v], beat) => [
        {
          beat,
          event: {
            type: 'noteOn' as const,
            id: String(beat),
            source: 'keys',
            note,
            velocity: v / 127,
          },
        },
        {
          beat: beat + 0.6,
          event: { type: 'noteOff' as const, id: String(beat), source: 'keys', note },
        },
      ]),
    },
  ];
  scene.bars = 2;
  phrase.bars = 2;
  track.clips[scene.id] = { kind: 'synth', phrase };
  studio.tracks = [track];
  studio.arrangement = [{ id: 'performance', sceneId: scene.id, repeats: 1 }];
  studio.conductor = { tempo: [{ beat: 0, bpm: 120 }], meter: [], endBeat: 5 };
  const disk = exportProject(
    makeProject('Bells', sound, emptyPhrase(), defaultMidiSettings(), undefined, studio),
  );
  const saved = { ...sound, id: 'user-bell-editor', name: 'My saved bell preset' };
  await page.addInitScript(
    ({ doc, shelf }) => {
      localStorage.setItem('chromaforge.last-session', 'bells');
      localStorage.setItem('chromaforge.session.v1.bells', '{"time":1,"project":' + doc + '}');
      localStorage.setItem(
        'chromaforge.presets.v1',
        JSON.stringify({ version: 1, patches: [shelf] }),
      );
    },
    { doc: disk, shelf: saved },
  );
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  const picker = page.getByLabel('Track sound', { exact: true });
  await page.getByLabel('Search track sound').fill('My saved bell');
  await picker.selectOption(saved.id);
  await expect(picker).toHaveValue(saved.id);
  await page.getByRole('button', { name: 'Use current performance sound' }).click();
  await expect(picker).toHaveValue(sound.id);
  await page.getByRole('button', { name: 'Arrange', exact: true }).click();
  const exports = page.locator('.studio-exports');
  await exports.locator('summary').click();
  await exports.getByLabel('File to export').selectOption('track');
  await exports.getByLabel('Effects tail').selectOption('0');
  const magnitude = await recording(
    page,
    exports.getByRole('button', { name: 'Render WAV', exact: true }),
  );
  const tones = [220, 440, 660, 1320];
  tones.forEach((hz, beat) => {
    const from = 0.5 * beat + 0.04,
      to = from + 0.2;
    const fundamental = magnitude(hz, from, to);
    expect(fundamental).toBeGreaterThan(0.01);
    for (const other of tones.filter((f) => f !== hz))
      expect(magnitude(other, from, to)).toBeLessThan(fundamental * 0.15);
  });
  for (const hz of tones) expect(magnitude(hz, 2.06, 2.26)).toBeLessThan(0.0001);
});

async function finishSamplerTake(page: Page, output: string) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Finish WAV', exact: true }).click(),
  ]);
  await download.saveAs(output);
  await dismissWavReceipt(page, download.suggestedFilename());
  const bytes = await readFile(output);
  expect(bytes.toString('ascii', 0, 4)).toBe('RIFF');
  expect(bytes.toString('ascii', 8, 12)).toBe('WAVE');
  expect(bytes.readUInt16LE(20)).toBe(1);
  expect(bytes.readUInt16LE(22)).toBe(2);
  expect(bytes.readUInt16LE(34)).toBe(16);
  const rate = bytes.readUInt32LE(24);
  expect(bytes.readUInt32LE(40)).toBe(bytes.length - 44);
  const frames = (bytes.length - 44) / 4;
  let first = -1;
  let last = -1;
  for (let frame = 0; frame < frames; frame++) {
    const offset = 44 + frame * 4;
    const peak = Math.max(Math.abs(bytes.readInt16LE(offset)), Math.abs(bytes.readInt16LE(offset + 2)));
    // Count signal above about −48 dBFS and ignore residual filter decay.
    if (peak > 128) {
      if (first < 0) first = frame;
      last = frame;
    }
  }
  expect(first).toBeGreaterThanOrEqual(0);
  return { audibleSpan: (last - first + 1) / rate, silentTail: (frames - last - 1) / rate };
}

test('a full-size sampled instrument handles repeated sixteen-note chords, macro changes, pedal and panic through a simulated MIDI port and browser AudioWorklet', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const fixture = maximumSamplerFixture();
  const patch = applyUserInstrument(
    { ...FACTORY_PRESETS[0], release: 0.04, mode: 'poly', delay: 0, reverb: 0, chorus: 0 },
    {
      ...fixture.input,
      // A held voice needs a sustain loop once its source sample runs out.
      // Reserve the loudest velocity layer for the finite one-shot control below.
      zones: fixture.input.zones.map((zone) => ({ ...zone, loop: zone.highVelocity < 127 })),
    },
  );
  const project = makeProject(
    'Maximum-size instrument',
    patch,
    emptyPhrase(),
    defaultMidiSettings(),
  );
  await installSimulatedInput(page);
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const desk = page.getByRole('dialog', { name: 'Project desk' });
  // A disk-backed selection matches the normal browser file picker. Playwright's
  // buffer helper builds a temporary JS array for every byte inside the renderer.
  const folder = await mkdtemp(join(tmpdir(), 'chromaforge-midi-'));
  try {
    const file = join(folder, 'maximum-instrument.json');
    await writeFile(file, exportProject(project));
    await desk.getByLabel('Import project JSON').setInputFiles(file);
    await expect(desk).toBeHidden();
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
  await page.getByRole('button', { name: 'Start audio' }).click();
  await expect(page.getByText('Recordings ready to play', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Connect MIDI' }).click();
  await expect(page.getByLabel('Input device')).toHaveValue('test:keyboard');
  await page.getByRole('button', { name: 'Close dialog' }).click();
  const voices = page.getByTestId('synth-voice-count');
  const record = page.getByRole('button', { name: 'Record WAV', exact: true });
  const finish = page.getByRole('button', { name: 'Finish WAV', exact: true });
  await record.click();
  await expect(finish).toBeVisible();
  await page.evaluate(() => {
    const { message } = window.chromaforgeTestMidi;
    for (let n = 48; n < 64; n++) message([0x90, n, (n - 48) * 7 + 5]);
  });
  // Play beyond the longest unlooped take in this chord (~1.63 s).
  // Slow UI polling must still find the 16 actual sounding notes and the downloaded audio.
  await page.waitForTimeout(2100);
  await expect(voices).toHaveText('16 voices');
  const soundingKeys = await page.locator('.piano .lit[data-pitch]').evaluateAll((keys) =>
    keys.map((key) => Number(key.getAttribute('data-pitch'))).sort((a, b) => a - b),
  );
  expect(soundingKeys).toEqual(Array.from({ length: 16 }, (_, n) => n + 48));
  const held = await finishSamplerTake(page, info.outputPath('held-16-sample-zones.wav'));
  expect(held.audibleSpan).toBeGreaterThan(1.8);
  const heat = page.getByRole('slider', { name: 'Heat', exact: true });
  await heat.press('End');
  await expect(heat).toHaveAttribute('aria-valuenow', '100');
  await heat.press('ArrowLeft');
  await expect(heat).not.toHaveAttribute('aria-valuenow', '100');
  await page.evaluate(async () => {
    const { message } = window.chromaforgeTestMidi;
    for (let chord = 0; chord < 24; chord++) {
      for (let n = 48; n < 64; n++) {
        message([0x80, n, 0]);
        message([0x90, n, ((n + chord) % 120) + 4]);
      }
      message([0xe0, chord * 3, 62 + (chord % 5)]);
      await new Promise((resolve) => setTimeout(resolve, 12));
    }
    message([0xb0, 64, 127]);
    for (let n = 48; n < 64; n++) message([0x80, n, 0]);
  });
  await expect(voices).toHaveText('16 voices');
  await page.evaluate(() => window.chromaforgeTestMidi.message([0xb0, 64, 0]));
  await expect(voices).toHaveText('0 voices');
  await page.evaluate(() => {
    for (let n = 48; n < 64; n++) window.chromaforgeTestMidi.message([0x90, n, 95]);
  });
  await expect(voices).toHaveText('16 voices');
  await page.getByRole('button', { name: 'Panic', exact: true }).click();
  await expect(voices).toHaveText('0 voices');
  await record.click();
  await expect(finish).toBeVisible();
  // Velocity 127 selects the unlooped layer. Keep the MIDI key down through EOF.
  await page.evaluate(() => window.chromaforgeTestMidi.message([0x90, 60, 127]));
  await page.waitForTimeout(2200);
  await expect(voices).toHaveText('0 voices');
  await page.evaluate(() => window.chromaforgeTestMidi.message([0x80, 60, 0]));
  const finished = await finishSamplerTake(page, info.outputPath('natural-sample-end.wav'));
  expect(finished.audibleSpan).toBeGreaterThan(0.8);
  expect(finished.audibleSpan).toBeLessThan(1.8);
  expect(finished.silentTail).toBeGreaterThan(0.2);
  await writeFile(info.outputPath('sample-playback.json'), JSON.stringify({ soundingKeys, held, finished }));
  expect(errors).toEqual([]);
});
