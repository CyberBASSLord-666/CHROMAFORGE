import { expect, test, type Locator, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';
import { FACTORY_PRESETS, makeProject } from '../src/model';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyPhrase } from '../src/loop/phrase';
import { emptyStudio, newTrack } from '../src/studio/model';
import type { TimelineState } from '../src/timeline/model';
import { encodeWav } from '../src/audio/wav';
import { measureStereoImpulse, assertStereoImpulse } from './stereo-impulse';

const button = (page: Page | Locator, name: string) =>
  page.getByRole('button', { name, exact: true });
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const rate = 44100;

test('a mixed Studio and audio range produces two aligned playable float clips, portable source WAVs, and one undo', async ({
  page,
  browser,
}, info) => {
  test.setTimeout(100000);
  const studio = emptyStudio();
  const patch = FACTORY_PRESETS[0];
  const drum = newTrack('drums', 'Late kick', patch);
  const sc = studio.scenes[0].id;
  drum.clips[sc] = { kind: 'drums', beats: 4, hits: [{ beat: 2.5, note: 36, velocity: 112 }] };
  studio.arrangement = [{ id: 'step', sceneId: sc, repeats: 1 }];
  studio.tracks = [drum];
  const project = makeProject(
    'Alignment check',
    patch,
    { ...emptyPhrase(), bpm: 120 },
    defaultMidiSettings(),
    undefined,
    studio,
  );
  project.timeline.tempo = [{ beat: 0, bpm: 90 }];
  project.timeline.lengthBeats = 8;
  const frames = new Float32Array(rate * 4 * 2);
  const originalPulse = 55125;
  frames[originalPulse * 2] = 0.5;
  frames[originalPulse * 2 + 1] = -0.25;
  const source = Buffer.from(await encodeWav([frames.buffer], rate, 'float32').arrayBuffer());
  await page.goto('/?workspace=legacy');
  await button(page, 'Project').click();
  await page.getByLabel('Import project JSON').setInputFiles({
    name: 'align.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(project)),
  });
  await expect(page.getByRole('dialog', { name: 'Project desk' })).toBeHidden();
  await button(page, 'Studio').click();
  await button(page, 'Arrange').click();
  const arr = page.getByRole('region', { name: 'Song clip editor' });
  await arr
    .getByLabel('Audio file for arrangement')
    .setInputFiles({ name: 'Stereo impulse.wav', mimeType: 'audio/wav', buffer: source });
  await expect(button(arr, 'Audio lane Stereo impulse')).toBeVisible();
  await arr.getByLabel('Song range start beat').fill('1.5');
  await arr.getByLabel('Song range end beat').fill('3.5');
  const panel = arr.locator('.arr-consolidate');
  await panel.locator('summary').click();
  await button(panel, 'Select all source tracks').click();
  await button(panel, 'Consolidate range to clips').click();
  await expect(panel.getByRole('status')).toContainText('Added 2 consolidated clips');
  const dl = page.waitForEvent('download');
  await button(panel, 'Download WAV for Stereo impulse · consolidated').click();
  const printed = await readFile((await (await dl).path())!);
  expect(printed.readUInt16LE(20)).toBe(3);
  expect(printed.readUInt16LE(22)).toBe(2);
  expect(printed.readUInt32LE(24)).toBe(rate);
  expect(printed.readUInt32LE(46)).toBe(rate);
  const pulse = originalPulse - 0.75 * rate;
  // Preserve the browser's actual float samples even if the alignment check fails.
  await writeFile(info.outputPath('printed-stereo-impulse.wav'), printed);
  expect(printed.length).toBe(58 + rate * 8);
  const impulse = measureStereoImpulse(printed.subarray(58), pulse);
  await writeFile(info.outputPath('impulse-measurement.json'), JSON.stringify(impulse, null, 2));
  assertStereoImpulse(impulse);
  await button(panel, 'Preview Stereo impulse · consolidated').click();
  const audio = panel.locator('audio');
  await expect.poll(() => audio.evaluate((el) => el.readyState)).toBeGreaterThanOrEqual(2);
  expect(await audio.evaluate((el) => el.duration)).toBeCloseTo(1, 4);
  await button(page, 'Project').click();
  const [bundle] = await Promise.all([
    page.waitForEvent('download'),
    button(page, 'Export project bundle').click(),
  ]);
  const bytes = await readFile((await bundle.path())!);
  const files = unzipSync(bytes);
  const doc = JSON.parse(Buffer.from(files['project.json']).toString());
  const journal: TimelineState = doc.timeline;
  expect(journal.tracks).toHaveLength(3);
  expect(journal.tracks[0].mute).toBe(false);
  expect(journal.tracks[0].takes[0].assetId).toBe(sha(source));
  expect(doc.studio.tracks[0].mute).toBe(false);
  const clips = journal.tracks.slice(1);
  for (const t of clips) {
    expect(t.mute).toBe(true);
    expect(t.sections).toHaveLength(1);
    expect(t.sections[0].startBeat).toBeCloseTo(1.125, 7);
    expect(t.sections[0].endBeat).toBeCloseTo(2.625, 7);
  }
  const printedKick = Buffer.from(files['audio/' + clips[0].takes[0].assetId + '.wav']);
  const energy = (a: number, b: number) => {
    let sum = 0;
    for (let i = a; i < b; i++) sum += printedKick.readFloatLE(58 + 8 * i) ** 2;
    return sum;
  };
  expect(energy(100, 19000)).toBeLessThan(1e-9);
  expect(energy(22050, 27500)).toBeGreaterThan(1);
  expect(sha(printed)).toBe(clips[1].takes[0].assetId);
  await button(page.getByRole('dialog', { name: 'Project desk' }), 'Close dialog').click();
  await button(page, 'Timeline').click();
  const timeline = page.getByRole('region', { name: 'Timeline editor' });
  await button(timeline, 'Undo timeline edit').click();
  await expect(timeline.getByLabel('Timeline track').locator('option')).toHaveCount(1);
  await button(timeline, 'Redo timeline edit').click();
  await expect(timeline.getByLabel('Timeline track').locator('option')).toHaveCount(3);
  const fresh = await browser.newContext({
    baseURL: info.project.use.baseURL,
    viewport: { width: 320, height: 760 },
  });
  try {
    const phone = await fresh.newPage();
    await phone.goto('/?workspace=legacy');
    await button(phone, 'Project').click();
    await phone.getByLabel('Import portable project bundle').setInputFiles({
      name: 'align.chromaforge',
      mimeType: 'application/octet-stream',
      buffer: bytes,
    });
    await expect(phone.getByRole('dialog', { name: 'Project desk' })).toBeHidden();
    await button(phone, 'Studio').click();
    await button(phone, 'Arrange').click();
    const p = phone.locator('.arr-consolidate');
    await p.locator('summary').click();
    await expect(p.getByRole('checkbox', { name: /Stereo impulse · consolidated/ })).toHaveCount(1);
    expect(
      await phone.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(1);
  } finally {
    await fresh.close();
  }
  await writeFile(info.outputPath('printed-kick.wav'), printedKick);
  await writeFile(
    info.outputPath('consolidated-range.json'),
    JSON.stringify(
      {
        rate,
        frames: rate,
        sourceSHA: sha(source),
        printedSHA: sha(printed),
        kickSHA: sha(printedKick),
        sourcePulseFrame: originalPulse,
        printedPulseFrame: pulse,
        startSongBeat: 1.5,
        endSongBeat: 3.5,
        audioLaneStart: 1.125,
        audioLaneEnd: 2.625,
        observed: [printed.readFloatLE(58 + 8 * pulse), printed.readFloatLE(62 + 8 * pulse)],
      },
      null,
      2,
    ),
  );
});

test('joined melodic passages remain editable notes with one undo, and editing the joined source changes the exported pitch', async ({
  page,
}, info) => {
  test.setTimeout(100000);
  const patch = {
    ...FACTORY_PRESETS[0],
    osc1: 'sine' as const,
    osc2: 'sine' as const,
    tune1: 0,
    tune2: 0,
    mix: 0,
    detune: 0,
    filterAmount: 0,
    cutoff: 16000,
    sub: 0,
    noise: 0,
    drive: 0,
    chorus: 0,
    delay: 0,
    reverb: 0,
    lfoDepth: 0,
    attack: 0.002,
    release: 0.01,
    sustain: 1,
    volume: 0.7,
  };
  const studio = emptyStudio();
  studio.scenes = [
    { id: 'a', name: 'Question', bars: 1 },
    { id: 'b', name: 'Answer', bars: 1 },
  ];
  studio.arrangement = [
    { id: 'first', sceneId: 'a', repeats: 1 },
    { id: 'second', sceneId: 'b', repeats: 1 },
  ];
  studio.tracks = ['Piano', 'Muted double'].map((name, index) => {
    const t = newTrack('synth', name, patch);
    t.mute = !!index;
    for (const id of ['a', 'b']) {
      const note = id === 'a' ? 69 : 72,
        velocity = id === 'a' ? 0.875 : 0.72;
      t.clips[id] = {
        kind: 'synth',
        phrase: {
          ...emptyPhrase(),
          bars: 1,
          layers: [
            {
              id: 'line',
              events: [
                {
                  beat: 0.5,
                  event: { type: 'noteOn', source: 'keys', id: 'finger', note, velocity },
                },
                { beat: 1.5, event: { type: 'noteOff', source: 'keys', id: 'finger', note } },
              ],
            },
          ],
        },
      };
    }
    return t;
  });
  const project = makeProject(
    'Join the answer',
    patch,
    emptyPhrase(),
    defaultMidiSettings(),
    undefined,
    studio,
  );
  await page.goto('/?workspace=legacy');
  await button(page, 'Project').click();
  await page
    .getByLabel('Import project JSON')
    .setInputFiles({
      name: 'melody.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(project)),
    });
  await expect(page.getByRole('dialog', { name: 'Project desk' })).toBeHidden();
  await button(page, 'Studio').click();
  await button(page, 'Arrange').click();
  const arr = page.getByRole('region', { name: 'Song clip editor' }),
    p = arr.locator('.arr-consolidate');
  await p.locator('summary').click();
  await button(p, 'Select all source tracks').click();
  await arr.getByLabel('Song range start beat').fill('.25');
  await arr.getByLabel('Song range end beat').fill('7.75');
  await button(p, 'Join as editable MIDI').click();
  await expect(p.getByRole('status')).toContainText('Joined 2 instrument tracks');
  await expect(arr.getByLabel('Selected song region').locator('option:checked')).toContainText(
    'Joined MIDI',
  );
  await button(page, 'Undo Studio edit').click();
  await expect(arr.getByLabel('Selected song region').locator('option')).not.toContainText([
    'Joined MIDI',
  ]);
  await button(page, 'Redo Studio edit').click();
  const notes = arr.locator('.arr-note-editor');
  await notes.locator('summary').click();
  await expect(notes.getByLabel('Source note', { exact: true }).locator('option')).toHaveCount(3);
  await notes.getByLabel('Source note', { exact: true }).selectOption({ index: 1 });
  await notes.getByLabel('Note number').fill('81');
  await button(notes, 'Apply note edit').click();
  const exportPane = page.locator('.studio-exports');
  await exportPane.locator('summary').click();
  await exportPane.getByLabel('Effects tail').selectOption('0');
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    button(exportPane, 'Render WAV').click(),
  ]);
  const wav = await readFile((await file.path())!);
  const start = Math.round(0.425 * rate),
    length = 4410,
    data = wav.indexOf('data', 36) + 8;
  function level(hz: number) {
    let re = 0,
      im = 0;
    for (let i = 0; i < length; i++) {
      const a = wav.readInt16LE(data + (start + i) * 4) / 32768;
      re += a * Math.cos((2 * Math.PI * hz * i) / rate);
      im += a * Math.sin((2 * Math.PI * hz * i) / rate);
    }
    return (2 * Math.hypot(re, im)) / length;
  }
  expect(level(880)).toBeGreaterThan(0.015);
  expect(level(440)).toBeLessThan(0.001);
  await writeFile(info.outputPath('joined-edited-melody.wav'), wav);
  await writeFile(
    info.outputPath('joined-midi.json'),
    JSON.stringify(
      {
        tracks: 2,
        joinedStart: 0.25,
        joinedEnd: 7.75,
        sourceNote: 69,
        editedNote: 81,
        amplitude440: level(440),
        amplitude880: level(880),
        wavSha256: sha(wav),
      },
      null,
      2,
    ),
  );
});
