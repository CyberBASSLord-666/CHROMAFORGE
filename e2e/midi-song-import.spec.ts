import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { readFile as readMidi } from '../tests/read-midi';
import type { Project } from '../src/model/project';
import { dismissWavReceipt } from './wav-receipt';

// Independent SMF1 fixture. Times are quarter-note beats, including an empty middle and a ninth bar.
const BPM = 200,
  PPQ = 480;
type Event = readonly [number, number[]];
function vlq(v: number) {
  const bytes = [v & 127];
  while ((v = Math.floor(v / 128)) > 0) bytes.unshift((v & 127) | 128);
  return bytes;
}
function track(name: string, sequence: Event[], endBeat = 36) {
  const title = Buffer.from(name);
  const body = [0, 255, 3, ...vlq(title.length), ...title];
  let previous = 0;
  for (const [beat, bytes] of [...sequence, [endBeat, [255, 47, 0]] as Event]) {
    const tick = Math.round(beat * PPQ);
    body.push(...vlq(tick - previous), ...bytes);
    previous = tick;
  }
  const header = Buffer.alloc(8);
  header.write('MTrk');
  header.writeUInt32BE(body.length, 4);
  return Buffer.concat([header, Buffer.from(body)]);
}
function exampleFile() {
  const header = Buffer.from([77, 84, 104, 100, 0, 0, 0, 6, 0, 1, 0, 3, PPQ >> 8, PPQ & 255]);
  return {
    name: 'Night Ferry.mid',
    mimeType: 'audio/midi',
    buffer: Buffer.concat([
      header,
      track('Conductor', [
        [0, [255, 81, 3, 4, 147, 224]],
        [0, [255, 88, 4, 4, 2, 24, 8]],
      ]),
      track('Glass melody', [
        [0, [176, 0, 2]],
        [0, [176, 32, 17]],
        [0, [192, 4]],
        [0.25, [144, 64, 89]],
        [0.5, [224, 0, 80]],
        [0.75, [224, 0, 64]],
        [1, [176, 64, 127]],
        [1.25, [128, 64, 0]],
        [1.5, [176, 64, 0]],
        [2, [144, 67, 52]],
        [2.5, [144, 67, 0]],
        [34.25, [144, 71, 109]],
        [35, [128, 71, 0]],
      ]),
      track('Dock drums', [
        [1.75, [153, 36, 88]],
        [2, [137, 36, 0]],
        [32.5, [153, 38, 57]],
        [32.75, [137, 38, 0]],
      ]),
    ]),
  };
}
const button = (scope: Page | Locator, name: string) =>
  scope.getByRole('button', { name, exact: true });
const importer = (p: Page) => p.getByRole('dialog', { name: 'Import MIDI song', exact: true });
const studio = (p: Page) => p.getByRole('region', { name: 'Multitrack studio', exact: true });
async function downloaded(page: Page, control: Locator) {
  const [file] = await Promise.all([page.waitForEvent('download'), control.click()]);
  expect(await file.failure()).toBeNull();
  return { file: file.suggestedFilename(), bytes: await readFile((await file.path())!) };
}
async function projectCopy(p: Page) {
  await button(p, 'Project').click();
  const desk = p.getByRole('dialog', { name: 'Project desk' });
  const { bytes } = await downloaded(p, button(desk, 'Export JSON'));
  await button(desk, 'Close dialog').click();
  return JSON.parse(bytes.toString()) as Project;
}
async function openFile(p: Page) {
  await button(p, 'Import MIDI song').click();
  const modal = importer(p);
  await modal.getByLabel('MIDI song file', { exact: true }).setInputFiles(exampleFile());
  await expect(modal.getByRole('checkbox', { name: /Include Glass melody/ })).toBeChecked();
  await expect(modal.getByRole('checkbox', { name: /Include Dock drums/ })).toBeChecked();
  return modal;
}
function inspectWave(data: Buffer) {
  expect(data.toString('ascii', 0, 4)).toBe('RIFF');
  expect(data.toString('ascii', 8, 12)).toBe('WAVE');
  let rate = 0,
    channels = 0,
    dataStart = 0,
    dataBytes = 0;
  for (let at = 12; at + 8 <= data.length; ) {
    const name = data.toString('ascii', at, at + 4),
      size = data.readUInt32LE(at + 4),
      begin = at + 8;
    expect(begin + size).toBeLessThanOrEqual(data.length);
    if (name === 'fmt ') {
      expect(data.readUInt16LE(begin)).toBe(1);
      channels = data.readUInt16LE(begin + 2);
      rate = data.readUInt32LE(begin + 4);
      expect(data.readUInt16LE(begin + 14)).toBe(16);
    }
    if (name === 'data') {
      dataStart = begin;
      dataBytes = size;
    }
    at = begin + size + (size % 2);
  }
  expect(channels).toBe(2);
  expect(rate).toBeGreaterThan(8000);
  expect(dataBytes).toBeGreaterThan(0);
  const frames = dataBytes / (channels * 2);
  return {
    duration: frames / rate,
    rms(start: number, end: number) {
      let sum = 0,
        count = 0;
      for (let f = Math.round(start * rate); f < Math.min(frames, Math.floor(end * rate)); f += 4) {
        const at = dataStart + f * 4;
        sum += (data.readInt16LE(at) ** 2 + data.readInt16LE(at + 2) ** 2) / 2;
        count++;
      }
      expect(count).toBeGreaterThan(0);
      return Math.sqrt(sum / count) / 32768;
    },
  };
}
function assertScore(bytes: Buffer) {
  const { tracks, ppq } = readMidi(bytes);
  const melody = tracks.find((t) =>
    t.some((m) => m.status >> 4 === 9 && (m.status & 15) !== 9 && m.bytes[0] === 64),
  );
  const drums = tracks.find((t) => t.some((m) => m.status === 153 && m.bytes[0] === 36));
  expect(melody).toBeDefined();
  expect(drums).toBeDefined();
  expect(melody).not.toBe(drums);
  const setup = melody!
    .filter(
      (e) =>
        e.tick === 0 &&
        (e.status >> 4 === 12 || (e.status >> 4 === 11 && [0, 32].includes(e.bytes[0]))),
    )
    .map((e) => [e.status >> 4, ...e.bytes]);
  expect(setup).toEqual([
    [11, 0, 2],
    [11, 32, 17],
    [12, 4],
  ]);
  const attacks = (t: NonNullable<typeof melody>) =>
    t.filter((e) => e.status >> 4 === 9 && e.bytes[1] > 0).map((e) => [e.tick / ppq, ...e.bytes]);
  expect(attacks(melody!)).toEqual([
    [0.25, 64, 89],
    [2, 67, 52],
    [34.25, 71, 109],
  ]);
  expect(attacks(drums!)).toEqual([
    [1.75, 36, 88],
    [32.5, 38, 57],
  ]);
  const offs = melody!
    .filter((e) => e.status >> 4 === 8 || (e.status >> 4 === 9 && e.bytes[1] === 0))
    .map((e) => [e.tick / ppq, e.bytes[0]]);
  expect(offs).toEqual([
    [1.25, 64],
    [2.5, 67],
    [35, 71],
  ]);
  expect(
    melody!.some(
      (e) => e.tick === ppq * 0.5 && e.status >> 4 === 14 && e.bytes[0] + 128 * e.bytes[1] > 8192,
    ),
  ).toBeTruthy();
  expect(
    melody!.some(
      (e) => e.tick === ppq && e.status >> 4 === 11 && e.bytes[0] === 64 && e.bytes[1] >= 64,
    ),
  ).toBeTruthy();
  expect(
    melody!.some(
      (e) => e.tick === ppq * 1.5 && e.status >> 4 === 11 && e.bytes[0] === 64 && e.bytes[1] === 0,
    ),
  ).toBeTruthy();
  expect(
    tracks
      .flat()
      .some(
        (e) =>
          e.meta === 81 &&
          e.tick === 0 &&
          Buffer.from(e.bytes).readUIntBE(0, 3) === 60_000_000 / BPM,
      ),
  ).toBeTruthy();
}

test('a nine-bar type-1 song plays through Studio, renders real late and early audio, exports expressive melodic and drum MIDI, and restores in another browser profile', async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(90_000);
  await page.goto('/?workspace=legacy');
  await button(page, 'Studio').click();
  const modal = await openFile(page);
  await button(modal, 'Import selected tracks').click();
  await expect(modal).toHaveCount(0);
  await expect(page.getByRole('spinbutton', { name: 'Tempo in BPM' })).toHaveValue(String(BPM));
  // Master output capture proves the realtime Studio transport actually sounds.
  await button(page, 'Record WAV').click();
  await button(studio(page), 'Play arrangement').click();
  await expect(studio(page).getByText('Arrangement live', { exact: true })).toBeVisible();
  await page.waitForTimeout(900);
  await button(studio(page), 'Stop studio').click();
  const live = await downloaded(page, button(page, 'Finish WAV'));
  await dismissWavReceipt(page, live.file);
  const realtime = inspectWave(live.bytes);
  expect(realtime.rms(0, realtime.duration)).toBeGreaterThan(0.0008);

  const exports = page.locator('.studio-exports');
  await exports.locator('summary').click();
  await exports.getByLabel('Effects tail').selectOption('0');
  const mix = await downloaded(page, button(exports, 'Render WAV'));
  await dismissWavReceipt(page, mix.file);
  const rendered = inspectWave(mix.bytes),
    secondsPerBeat = 60 / BPM;
  expect(rendered.duration).toBeCloseTo(36 * secondsPerBeat, 3);
  const early = rendered.rms(0.27 * secondsPerBeat, 1.1 * secondsPerBeat);
  const late = rendered.rms(34.3 * secondsPerBeat, 34.95 * secondsPerBeat);
  expect(early).toBeGreaterThan(0.001);
  expect(late).toBeGreaterThan(0.001);
  expect(rendered.rms(27 * secondsPerBeat, 30 * secondsPerBeat)).toBeLessThan(
    Math.min(early, late) * 0.15,
  );
  await exports.getByLabel('File to export').selectOption('midi');
  assertScore((await downloaded(page, button(exports, 'Export arrangement MIDI'))).bytes);
  const before = await projectCopy(page);
  expect(before.version).toBe(6);
  expect(before.studio.tracks).toHaveLength(2);
  expect(before.studio.tracks.find((t) => t.kind === 'synth')?.midiProgram).toEqual({
    program: 4,
    bankMsb: 2,
    bankLsb: 17,
  });
  expect(before.studio.scenes.map((s) => s.bars)).toEqual([8, 1]);
  const context = await browser.newContext({ baseURL });
  try {
    const dest = await context.newPage();
    await dest.goto('/?workspace=legacy');
    await button(dest, 'Project').click();
    const desk = dest.getByRole('dialog', { name: 'Project desk' });
    await desk.getByLabel('Import project JSON').setInputFiles({
      name: 'night-ferry.chromaforge.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(before)),
    });
    await expect(desk).toHaveCount(0);
    expect(await projectCopy(dest)).toEqual(before);
    await button(dest, 'Studio').click();
    const transfer = dest.locator('.studio-exports');
    await transfer.locator('summary').click();
    await transfer.getByLabel('File to export').selectOption('midi');
    assertScore((await downloaded(dest, button(transfer, 'Export arrangement MIDI'))).bytes);
  } finally {
    await context.close();
  }
});

test('cancelling, rejecting or undoing an import preserves an existing song and tempo; redo restores the selected tracks', async ({
  page,
}) => {
  await page.goto('/?workspace=legacy');
  const composer = page.locator('#clip-sources');
  await composer.locator('summary').click();
  await button(composer, 'Prepare pattern').click();
  await button(composer, 'Load into looper').click();
  await button(page, 'Timeline').click();
  await button(page, 'Add audio track').click();
  await button(page, 'Studio').click();
  await button(studio(page), 'Load demo').click();
  const bpm = page.getByRole('spinbutton', { name: 'Tempo in BPM' });
  await bpm.fill('137');
  await bpm.press('Enter');
  await button(page, 'Project').click();
  const desk = page.getByRole('dialog', { name: 'Project desk' });
  await desk.getByLabel('Session name').fill('Keep the ferry rehearsal');
  await button(desk, 'Save project').click();
  await expect(desk.getByRole('button', { name: /Keep the ferry rehearsal/ })).toBeVisible();
  await button(desk, 'Close dialog').click();
  const before = await projectCopy(page);
  expect(before.phrase.layers.length).toBeGreaterThan(0);
  expect(before.timeline.tracks).toHaveLength(1);
  let modal = await openFile(page);
  await button(modal, 'Import selected tracks').click();
  await expect(button(modal, 'Replace Studio song')).toBeVisible();
  await button(modal, 'Back to preview').click();
  await button(modal, 'Close dialog').click();
  expect(await projectCopy(page)).toEqual(before);
  await button(page, 'Import MIDI song').click();
  modal = importer(page);
  await modal.getByLabel('MIDI song file', { exact: true }).setInputFiles({
    name: 'damaged.mid',
    mimeType: 'audio/midi',
    buffer: Buffer.from('damaged input'),
  });
  await expect(button(modal, 'Import selected tracks')).toHaveCount(0);
  await expect(modal.getByRole('alert')).toContainText(
    /standard midi|invalid|truncat|could not|unsupported/i,
  );
  await modal.getByLabel('MIDI song file', { exact: true }).setInputFiles({
    name: '257-bars.mid',
    mimeType: 'audio/midi',
    buffer: Buffer.concat([
      Buffer.from([77, 84, 104, 100, 0, 0, 0, 6, 0, 0, 0, 1, PPQ >> 8, PPQ & 255]),
      track(
        'Late part',
        [
          [1024, [144, 60, 92]],
          [1025, [128, 60, 0]],
        ],
        1028,
      ),
    ]),
  });
  await expect(modal.getByRole('alert')).toContainText(/256.+bars/);
  await button(modal, 'Close dialog').click();
  expect(await projectCopy(page)).toEqual(before);
  modal = await openFile(page);
  await modal.getByRole('checkbox', { name: /Include Dock drums/ }).uncheck();
  await button(modal, 'Import selected tracks').click();
  await button(modal, 'Replace Studio song').click();
  await expect(modal).toHaveCount(0);
  const imported = await projectCopy(page);
  expect(imported.version).toBe(6);
  expect(imported.studio.tracks).toHaveLength(1);
  expect(imported.phrase.bpm).toBe(BPM);
  expect({
    ...imported,
    version: before.version,
    studio: before.studio,
    phrase: { ...imported.phrase, bpm: before.phrase.bpm },
  }).toEqual(before);
  await button(studio(page), 'Undo Studio edit').click();
  expect(await projectCopy(page)).toEqual(before);
  await button(studio(page), 'Redo Studio edit').click();
  expect(await projectCopy(page)).toEqual(imported);
  await button(studio(page), 'Undo Studio edit').click();
  modal = await openFile(page);
  await modal.getByRole('combobox', { name: 'Import tempo', exact: true }).selectOption('current');
  await button(modal, 'Import selected tracks').click();
  await button(modal, 'Replace Studio song').click();
  const atExistingTempo = await projectCopy(page);
  expect(atExistingTempo.phrase).toEqual(before.phrase);
  expect(atExistingTempo.studio.tracks).toHaveLength(2);
});

test.describe('phone beginner workflow', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test('touch imports the included song, starts the arrangement, and keeps the review controls inside the phone viewport', async ({
    page,
  }) => {
    await page.goto('/?workspace=legacy');
    await button(page, 'Studio').tap();
    await button(page, 'Import MIDI song').tap();
    const modal = importer(page);
    await button(modal, 'Try example song').tap();
    await expect(modal).toContainText(/Midnight Switchboard/i);
    const commit = button(modal, 'Import selected tracks');
    await expect(commit).toBeEnabled();
    const geometry = await modal.evaluate((el) => ({
      scroll: el.scrollWidth,
      client: el.clientWidth,
    }));
    expect(geometry.scroll).toBeLessThanOrEqual(geometry.client + 1);
    await commit.tap();
    await expect(modal).toHaveCount(0);
    await button(studio(page), 'Play arrangement').tap();
    await expect(studio(page).getByText('Arrangement live', { exact: true })).toBeVisible();
    await button(studio(page), 'Stop studio').tap();
    await expect(studio(page).getByText('Stopped', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
  });
});
