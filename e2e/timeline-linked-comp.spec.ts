import { test, expect, type Page } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { zipSync, unzipSync } from 'fflate';
import { makeProject, FACTORY_PRESETS } from '../src/model';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyPhrase } from '../src/loop/phrase';
import {
  addTimelineTrack,
  addTimelineTake,
  emptyTimeline,
  setTimelineTrack,
} from '../src/timeline/model';
import { dismissWavReceipt } from './wav-receipt';

const rate = 44100;
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
function source(hz: number) {
  const frames = rate * 2,
    bytes = Buffer.alloc(44 + frames * 2);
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
  bytes.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++)
    bytes.writeInt16LE(
      i % 4410 === 367 ? -26000 : Math.round(5200 * Math.sin((2 * Math.PI * hz * i) / rate)),
      44 + 2 * i,
    );
  return bytes;
}
function fixture() {
  const phrase = emptyPhrase();
  phrase.bpm = 120;
  let timeline = addTimelineTrack(
    addTimelineTrack({ ...emptyTimeline(120), lengthBeats: 4 }, 'Near'),
    'Room',
  );
  const assets: Record<string, Buffer> = {};
  for (const [i, t] of timeline.tracks.entries()) {
    for (const [p, hz] of (i ? [330, 770] : [220, 550]).entries()) {
      const name = t.name + ' ' + (p ? 'B' : 'A') + '.wav',
        file = source(hz),
        id = digest(file);
      assets['audio/' + id + '.wav'] = file;
      timeline = addTimelineTake(
        timeline,
        t.id,
        {
          name,
          id,
          sampleRate: rate,
          frames: rate * 2,
          channels: 1,
          duration: 2,
          bytes: file.length,
        },
        0,
      );
    }
    timeline = setTimelineTrack(timeline, { ...timeline.tracks[i], pan: i ? 1 : -1 });
  }
  const doc = Buffer.from(
    JSON.stringify(
      makeProject(
        'Matched overheads',
        FACTORY_PRESETS[0],
        phrase,
        defaultMidiSettings(),
        undefined,
        undefined,
        undefined,
        timeline,
      ),
    ),
  );
  const manifest = Buffer.from(
    JSON.stringify({
      format: 'chromaforge.package',
      version: 1,
      projectSha256: digest(doc),
      audio: timeline.assets.map((a) => a.id),
    }),
  );
  return Buffer.from(
    zipSync({ 'project.json': doc, 'manifest.json': manifest, ...assets }, { level: 0 }),
  );
}
async function load(page: Page, buffer: Buffer) {
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  await page
    .getByLabel('Import portable project bundle')
    .setInputFiles({ name: 'mics.chromaforge', mimeType: 'application/octet-stream', buffer });
  await expect(page.getByRole('dialog', { name: 'Project desk' })).not.toBeVisible();
  await page.getByRole('button', { name: 'Timeline', exact: true }).click();
}
async function file(page: Page, name: string) {
  const [d] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name, exact: true }).click(),
  ]);
  if (name === 'Export timeline WAV') await dismissWavReceipt(page, d.suggestedFilename());
  return readFile((await d.path())!);
}
function checkAudio(channels: Float32Array[]) {
  for (const [i, v] of channels.entries()) {
    expect(v.length).toBe(2 * rate);
    for (const [sec, hz] of [
      [0.2, i ? 770 : 550],
      [0.75, i ? 330 : 220],
      [1.75, i ? 770 : 550],
    ]) {
      let re = 0,
        im = 0;
      const start = Math.round(sec * rate),
        n = 2205;
      for (let j = 0; j < n; j++) {
        const phase = (2 * Math.PI * hz * j) / rate;
        re += v[start + j] * Math.cos(phase);
        im += v[start + j] * Math.sin(phase);
      }
      expect((2 * Math.hypot(re, im)) / n).toBeGreaterThan(0.12);
    }
  }
  const marks = (a: Float32Array) => Array.from(a.keys()).filter((i) => a[i] < -0.65);
  expect(marks(channels[0])).toHaveLength(20);
  expect(marks(channels[1])).toEqual(marks(channels[0]));
}
function decode(bytes: Buffer) {
  const floats = bytes.readUInt16LE(20) === 3,
    size = floats ? 4 : 2;
  const audio = bytes.indexOf('data', 36) + 8;
  expect(audio).toBeGreaterThan(39);
  expect(bytes.readUInt32LE(24)).toBe(rate);
  return [0, 1].map((c) =>
    Float32Array.from({ length: (bytes.length - audio) / (size * 2) }, (_, i) => {
      const pos = audio + (2 * i + c) * size;
      return floats ? bytes.readFloatLE(pos) : bytes.readInt16LE(pos) / 32768;
    }),
  );
}
test('portable linked microphone comps make identical sample cuts, choose the right performances and survive reopen with one undo per gesture', async ({
  page,
  browser,
  baseURL,
}, info) => {
  await load(page, fixture());
  const editor = page.getByRole('region', { name: 'Timeline editor' }),
    track = editor.getByLabel('Timeline track', { exact: true }),
    near = editor.getByLabel('Take for Near'),
    room = editor.getByLabel('Take for Room');
  await editor.getByText('Linked comping', { exact: false }).first().click();
  await editor.getByLabel('Comp group name').fill('Stereo overheads');
  await editor.getByRole('checkbox', { name: 'Room', exact: true }).check();
  await editor.getByRole('button', { name: 'Link selected tracks' }).click();
  await expect(editor.getByText('Stereo overheads', { exact: true }).first()).toBeVisible();
  const button = (name: string) => editor.getByRole('button', { name, exact: true });
  await editor.getByLabel('Range start beat', { exact: true }).fill('1');
  await editor.getByLabel('Range end beat', { exact: true }).fill('3');
  await button('Use take in range').click();
  await expect(page.getByText(/Missing partner on Room\./).first()).toBeVisible();
  await near.selectOption({ label: '1 · Near A.wav' });
  await room.selectOption({ label: '1 · Room A.wav' });
  await editor.getByLabel('Performance name').fill('First pass');
  await button('Save take pairing').click();
  await near.selectOption({ label: '2 · Near B.wav' });
  await room.selectOption({ label: '2 · Room B.wav' });
  await button('Save take pairing').click();
  await editor.getByLabel('Take lane', { exact: true }).selectOption({ label: '1 · Near A.wav' });
  await button('Use take in range').click();
  await expect(editor.getByLabel('Comp section', { exact: true }).locator('option')).toHaveCount(3);
  await track.selectOption({ label: 'Room' });
  await expect(
    editor.getByLabel('Take lane', { exact: true }).locator('option:checked'),
  ).toHaveText('1 · Room A.wav');
  await expect(editor.getByLabel('Range start beat', { exact: true })).toHaveValue('1');
  await expect(editor.getByLabel('Range end beat', { exact: true })).toHaveValue('3');
  await editor.getByLabel('Cursor beat', { exact: true }).fill('2');
  await button('Seek').click();
  await button('Split at cursor').click();
  await expect(editor.getByLabel('Comp section', { exact: true }).locator('option')).toHaveCount(4);
  await button('Undo timeline edit').click();
  await expect(editor.getByLabel('Comp section', { exact: true }).locator('option')).toHaveCount(3);
  await track.selectOption({ label: 'Near' });
  await expect(editor.getByLabel('Comp section', { exact: true }).locator('option')).toHaveCount(3);
  await button('Redo timeline edit').click();
  await expect(editor.getByLabel('Comp section', { exact: true }).locator('option')).toHaveCount(4);
  const master = await file(page, 'Export timeline WAV');
  checkAudio(decode(master));
  await page.getByLabel('Timeline export format').selectOption('track');
  const nearStem = await file(page, 'Export timeline WAV');
  await track.selectOption({ label: 'Room' });
  const roomStem = await file(page, 'Export timeline WAV');
  checkAudio([decode(nearStem)[0], decode(roomStem)[1]]);
  if (process.env.CHROMAFORGE_FFMPEG) {
    const wavs = [nearStem, roomStem],
      proof: Float32Array[] = [];
    for (const [i, wav] of wavs.entries()) {
      const path = info.outputPath('microphone-' + i + '.wav');
      await writeFile(path, wav);
      const decoded = spawnSync(
        process.env.CHROMAFORGE_FFMPEG,
        [
          '-v',
          'error',
          '-i',
          path,
          '-map',
          '0:a:0',
          '-af',
          'pan=mono|c0=c' + i,
          '-f',
          'f32le',
          'pipe:1',
        ],
        { maxBuffer: 4_000_000 },
      );
      expect(decoded.status, decoded.stderr?.toString()).toBe(0);
      proof.push(
        Float32Array.from({ length: decoded.stdout.length / 4 }, (_, n) =>
          decoded.stdout.readFloatLE(n * 4),
        ),
      );
    }
    checkAudio(proof);
  }
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const archive = await file(page, 'Export project bundle'),
    json = JSON.parse(Buffer.from(unzipSync(archive)['project.json']).toString());
  expect(json.version).toBe(8);
  expect(json.timeline.compGroups[0].passes).toHaveLength(2);
  const second = await browser.newContext({ baseURL });
  try {
    const dest = await second.newPage();
    await load(dest, archive);
    await dest.getByText('Linked comping', { exact: false }).first().click();
    await expect(dest.getByText('First pass · 2/2 takes', { exact: true })).toBeVisible();
    expect(await file(dest, 'Export timeline WAV')).toEqual(master);
  } finally {
    await second.close();
  }
});
