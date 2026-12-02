import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { readFile as parseMidi } from '../tests/read-midi';
import { dismissWavReceipt } from './wav-receipt';

// Build the input independently of CHROMAFORGE's SMF writer. Deliberately use
// fractional tempos and non-default FF58 bytes that rounding would destroy.
const ppq = 480;
const endBeat = 35.5;
const tempi = [
  [0, 250000],
  [4.5, 500003],
  [32, 333333],
] as const;
const meters = [
  [0, 7, 3, 12, 8],
  [10.5, 5, 2, 24, 8],
  [32, 3, 2, 36, 8],
] as const;
const pulses = [0.75, 6.5, 29, 34.5];
type Event = [beat: number, message: number[]];
function varint(n: number) {
  const bytes = [n % 128];
  while ((n = Math.floor(n / 128)) > 0) bytes.unshift(128 + (n % 128));
  return bytes;
}
function chunk(name: string, events: Event[]) {
  const title = Buffer.from(name);
  const eventsWithEnd: Event[] = [
    [0, [255, 3, title.length, ...title]],
    ...events,
    [endBeat, [255, 47, 0]],
  ];
  const bytes: number[] = [];
  let last = 0;
  for (const [beat, msg] of eventsWithEnd.sort((a, b) => a[0] - b[0])) {
    const tick = Math.round(beat * ppq);
    bytes.push(...varint(tick - last), ...msg);
    last = tick;
  }
  const header = Buffer.alloc(8);
  header.write('MTrk');
  header.writeUInt32BE(bytes.length, 4);
  return Buffer.concat([header, Buffer.from(bytes)]);
}
function fixture() {
  const conductor: Event[] = tempi.map(([beat, us]) => [
    beat,
    [255, 81, 3, us >>> 16, (us >>> 8) & 255, us & 255],
  ]);
  for (const [beat, ...bytes] of meters) conductor.push([beat, [255, 88, 4, ...bytes]]);
  const drums: Event[] = [];
  for (const beat of pulses) drums.push([beat, [153, 75, 120]], [beat + 0.125, [137, 75, 0]]);
  return Buffer.concat([
    Buffer.from([77, 84, 104, 100, 0, 0, 0, 6, 0, 1, 0, 3, ppq >>> 8, ppq & 255]),
    chunk('Conductor', conductor),
    chunk('Pulse ruler', drums),
    chunk('Held reed', [
      [0, [192, 16]],
      [31.25, [144, 69, 92]],
      [31.5, [144, 72, 75]],
      [31.625, [176, 64, 127]],
      [31.75, [128, 72, 0]],
      [32.75, [176, 64, 0]],
      [33.25, [128, 69, 0]],
    ]),
  ]);
}
function seconds(beat: number) {
  let time = 0;
  for (let i = 0; i < tempi.length; i++) {
    const [start, micros] = tempi[i];
    time += (Math.max(0, Math.min(beat, tempi[i + 1]?.[0] ?? beat) - start) * micros) / 1_000_000;
  }
  return time;
}
const button = (scope: Page | Locator, name: string) =>
  scope.getByRole('button', { name, exact: true });
async function download(page: Page, action: Locator) {
  const [file] = await Promise.all([page.waitForEvent('download'), action.click()]);
  expect(await file.failure()).toBeNull();
  return { name: file.suggestedFilename(), bytes: await readFile((await file.path())!) };
}
async function project(page: Page) {
  await button(page, 'Project').click();
  const desk = page.getByRole('dialog', { name: 'Project desk' });
  const { bytes } = await download(page, button(desk, 'Export JSON'));
  await button(desk, 'Close dialog').click();
  return JSON.parse(bytes.toString());
}
async function restore(page: Page, saved: unknown) {
  await button(page, 'Project').click();
  const desk = page.getByRole('dialog', { name: 'Project desk' });
  await desk.getByLabel('Import project JSON').setInputFiles({
    name: 'conductor.chromaforge.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(saved)),
  });
  await expect(desk).toHaveCount(0);
}
function score(raw: Buffer) {
  const { tracks, ppq: outputPPQ } = parseMidi(raw);
  const conductor = tracks[0];
  expect(
    conductor
      .filter((e) => e.meta === 81)
      .map((e) => [e.tick / outputPPQ, Buffer.from(e.bytes).readUIntBE(0, 3)]),
  ).toEqual(tempi);
  expect(
    conductor.filter((e) => e.meta === 88).map((e) => [e.tick / outputPPQ, ...e.bytes]),
  ).toEqual(meters);
  const melodic = tracks
    .flat()
    .filter((e) => e.status !== 255 && (e.status & 15) !== 9)
    .sort((a, b) => a.tick - b.tick);
  const notes = melodic
    .filter((e) => [8, 9].includes(e.status >> 4))
    .map((e) => [e.tick / outputPPQ, e.bytes[0], e.status >> 4 === 8 ? 0 : e.bytes[1]]);
  expect(notes).toEqual([
    [31.25, 69, 92],
    [31.5, 72, 75],
    [31.75, 72, 0],
    [33.25, 69, 0],
  ]);
  const pedal = melodic.filter(
    (e) => e.status >> 4 === 11 && e.bytes[0] === 64 && e.tick > 0 && e.tick < 33.25 * outputPPQ,
  );
  expect(pedal.map((e) => [e.tick / outputPPQ, e.bytes[1] >= 64])).toEqual([
    [31.625, true],
    [32.75, false],
  ]);
  expect(conductor.at(-1)!.tick / outputPPQ).toBe(endBeat);
}
function wave(bytes: Buffer) {
  expect(bytes.toString('ascii', 0, 4)).toBe('RIFF');
  expect(bytes.toString('ascii', 8, 12)).toBe('WAVE');
  let rate = 0,
    format = 0,
    width = 0,
    start = -1,
    dataSize = 0;
  for (let i = 12; i + 8 <= bytes.length; ) {
    const tag = bytes.toString('ascii', i, i + 4),
      n = bytes.readUInt32LE(i + 4),
      offset = i + 8;
    expect(offset + n).toBeLessThanOrEqual(bytes.length);
    if (tag === 'fmt ') {
      format = bytes.readUInt16LE(offset);
      expect(bytes.readUInt16LE(offset + 2)).toBe(2);
      rate = bytes.readUInt32LE(offset + 4);
      width = bytes.readUInt16LE(offset + 14) / 8;
    }
    if (tag === 'data') {
      start = offset;
      dataSize = n;
    }
    i = offset + n + (n % 2);
  }
  expect(start).toBeGreaterThan(0);
  expect(rate).toBe(44100);
  expect([format, width]).toEqual(format === 3 ? [3, 4] : [1, 2]);
  const frames = dataSize / (width * 2);
  const amplitude = (frame: number) => {
    const p = start + frame * width * 2;
    return format === 3
      ? Math.max(Math.abs(bytes.readFloatLE(p)), Math.abs(bytes.readFloatLE(p + 4)))
      : Math.max(Math.abs(bytes.readInt16LE(p)), Math.abs(bytes.readInt16LE(p + 2))) / 32768;
  };
  return {
    format,
    rate,
    frames,
    peak(a: number, b: number) {
      let max = 0;
      for (let i = Math.ceil(a * rate); i < Math.min(frames, Math.floor(b * rate)); i++)
        max = Math.max(max, amplitude(i));
      return max;
    },
    onset(t: number) {
      const first = Math.max(0, Math.round((t - 0.09) * rate)),
        last = Math.min(frames, Math.ceil((t + 0.09) * rate));
      for (let i = first; i < last; i++) if (amplitude(i) > 0.003) return i / rate;
      throw Error('Missing PCM transient near ' + t + ' seconds.');
    },
  };
}

test('conductor changes render on the source clock and survive MIDI, JSON and legacy session interchange', async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  test.setTimeout(90000);
  await page.goto('/?workspace=legacy');
  await button(page, 'Studio').click();
  await button(page, 'Import MIDI song').click();
  const dialog = page.getByRole('dialog', { name: 'Import MIDI song' });
  await dialog
    .getByLabel('MIDI song file', { exact: true })
    .setInputFiles({ name: 'Uneven light.mid', mimeType: 'audio/midi', buffer: fixture() });
  await expect(dialog.getByRole('checkbox', { name: /Include Held reed/ })).toBeChecked();
  await button(dialog, 'Import selected tracks').click();
  await expect(dialog).toHaveCount(0);
  const panel = page.locator('.studio-exports');
  await panel.locator('summary').click();
  await panel.getByLabel('Effects tail').selectOption('0');
  const master = await download(page, button(panel, 'Render WAV'));
  await dismissWavReceipt(page, master.name);
  const masterWave = wave(master.bytes);
  expect(masterWave.format).toBe(1);
  expect(Math.abs(masterWave.frames / masterWave.rate - seconds(endBeat))).toBeLessThan(0.001);
  for (const beat of [31.8, 32, 32.2])
    expect(masterWave.peak(seconds(beat), seconds(beat) + 0.025)).toBeGreaterThan(0.005);
  await panel.getByLabel('File to export').selectOption('track');
  await panel.getByLabel('Stem track').selectOption({ label: 'Pulse ruler' });
  const track = await download(page, button(panel, 'Render WAV'));
  await dismissWavReceipt(page, track.name);
  const drum = wave(track.bytes);
  expect(drum.format).toBe(3);
  expect(drum.frames).toBe(masterWave.frames);
  const onsets = pulses.map((beat) => {
    const expectedSeconds = seconds(beat);
    expect(drum.peak(expectedSeconds - 0.09, expectedSeconds - 0.025)).toBeLessThan(0.001);
    const measuredSeconds = drum.onset(expectedSeconds);
    expect(Math.abs(measuredSeconds - expectedSeconds)).toBeLessThan(0.014);
    return { beat, expectedSeconds, measuredSeconds };
  });
  await testInfo.attach('conductor-pcm.json', {
    body: JSON.stringify({ sampleRate: drum.rate, stereoFrames: drum.frames, onsets }),
    contentType: 'application/json',
  });
  await panel.getByLabel('File to export').selectOption('midi');
  score((await download(page, button(panel, 'Export arrangement MIDI'))).bytes);
  const saved = await project(page);
  expect(saved.studio.conductor.endBeat).toBe(endBeat);
  const context = await browser.newContext({ baseURL });
  try {
    const next = await context.newPage();
    await next.goto('/?workspace=legacy');
    await restore(next, saved);
    expect(await project(next)).toEqual(saved);
    // V1.4 emits version 5 for a timed percussion track and has no conductor.
    const legacy = {
      ...saved,
      name: 'Legacy percussion',
      version: 5,
      studio: {
        masterGain: 1,
        assets: [],
        scenes: [{ id: 's', name: 'Pulse', bars: 1 }],
        arrangement: [{ id: 'a', sceneId: 's', repeats: 1 }],
        tracks: [
          {
            ...saved.studio.tracks.find((t: { kind: string }) => t.kind === 'drums'),
            clips: {
              s: {
                kind: 'drums',
                beats: 4,
                hits: [{ beat: 0.5, note: 75, velocity: 93, duration: 0.125 }],
              },
            },
          },
        ],
      },
    };
    await restore(next, legacy);
    const old = await project(next);
    expect(old.studio).toEqual(legacy.studio);
    expect(old.phrase.bpm).toBe(saved.phrase.bpm);
  } finally {
    await context.close();
  }
});

test('an authored linear tempo ramp moves recorded WAV landmarks and exports an equivalent MIDI clock', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 320, height: 790 });
  await page.goto('/?workspace=legacy');
  await button(page, 'Studio').click();
  await button(page, 'Import MIDI song').click();
  const importer = page.getByRole('dialog', { name: 'Import MIDI song' });
  await importer
    .getByLabel('MIDI song file', { exact: true })
    .setInputFiles({ name: 'Clock.mid', mimeType: 'audio/midi', buffer: fixture() });
  await button(importer, 'Import selected tracks').click();
  await expect(importer).toHaveCount(0);
  await button(page, 'Arrange').click();
  const editor = page.getByRole('region', { name: 'Studio conductor' });
  await editor.getByRole('button', { name: /240 BPM/ }).click();
  await editor.getByLabel('Tempo (BPM)').fill('60');
  await editor.getByLabel('Ramp end BPM', { exact: true }).fill('180');
  await button(editor, 'Apply tempo marker').click();
  await expect(editor.getByRole('button', { name: /60 to 180 BPM/ })).toBeVisible();
  const saved = await project(page);
  expect(saved.version).toBe(14);
  expect(saved.studio.conductor.tempo[0]).toEqual({ beat: 0, bpm: 60, rampTo: 180 });
  const until = (b: number) =>
    b <= 4.5 ? 2.25 * Math.log1p(b / 2.25) : 2.25 * Math.log(3) + seconds(b) - seconds(4.5);
  const panel = page.locator('.studio-exports');
  await panel.locator('summary').click();
  await panel.getByLabel('Effects tail').selectOption('0');
  await panel.getByLabel('File to export').selectOption('track');
  await panel.getByLabel('Stem track').selectOption({ label: 'Pulse ruler' });
  const file = await download(page, button(panel, 'Render WAV'));
  await dismissWavReceipt(page, file.name);
  const wav = wave(file.bytes);
  expect(Math.abs(wav.frames / wav.rate - until(endBeat))).toBeLessThan(0.001);
  const onsets = pulses.map((beat) => ({
    beat,
    expected: until(beat),
    recorded: wav.onset(until(beat)),
  }));
  for (const p of onsets) expect(Math.abs(p.expected - p.recorded)).toBeLessThan(0.014);
  await panel.getByLabel('File to export').selectOption('midi');
  const smf = parseMidi((await download(page, button(panel, 'Export arrangement MIDI'))).bytes);
  const events = smf.tracks[0].filter((e) => e.meta === 81);
  expect(events.length).toBeGreaterThan(8);
  function decodedSeconds(beat: number) {
    const end = beat * smf.ppq;
    return events.reduce(
      (total, e, i) =>
        total +
        ((Math.max(0, Math.min(events[i + 1]?.tick ?? end, end) - e.tick) / smf.ppq) *
          Buffer.from(e.bytes).readUIntBE(0, 3)) /
          1e6,
      0,
    );
  }
  let worst = 0;
  for (let b = 0; b < endBeat; b += 0.03125)
    worst = Math.max(worst, Math.abs(until(b) - decodedSeconds(b)));
  expect(worst).toBeLessThan(0.0003);
  await info.attach('tempo-ramp-pcm-midi.json', {
    body: JSON.stringify({
      onsets,
      maxMidiErrorSeconds: worst,
      tempoEvents: events.length,
      frames: wav.frames,
      sampleRate: wav.rate,
    }),
    contentType: 'application/json',
  });
});
