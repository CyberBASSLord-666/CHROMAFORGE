import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { readMidi } from '../src/composer/midiImport';
function recording() {
  const rate = 44100,
    frames = rate * 3,
    b = Buffer.alloc(44 + 4 * frames);
  b.write('RIFF');
  b.writeUInt32LE(b.length - 8, 4);
  b.write('WAVE', 8);
  b.write('fmt ', 12);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(2, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 4, 28);
  b.writeUInt16LE(4, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(frames * 4, 40);
  for (const [midi, start, end, level] of [
    [43, 0.1, 0.45, 0.25],
    [60, 1.1, 1.44, 0.15],
    [64, 1.63, 1.97, 0.42],
    [67, 2.25, 2.66, 0.28],
  ]) {
    for (let i = Math.round(start * rate); i < Math.round(end * rate); i++) {
      const t = i / rate - start,
        phase = 2 * Math.PI * 440 * 2 ** ((midi - 69) / 12) * t;
      const v = Math.round(
        32767 *
          level *
          (Math.sin(phase) + 0.2 * Math.sin(2 * phase)) *
          Math.min(1, t / 0.005, (end - i / rate) / 0.009),
      );
      b.writeInt16LE(v, 44 + i * 4);
      b.writeInt16LE(-v, 46 + i * 4);
    }
  }
  return b;
}
test('a local stereo WAV excerpt becomes editable MIDI with rests and dynamics, only after explicit phrase replacement', async ({
  page,
}) => {
  await page.goto('/?workspace=legacy');
  const composer = page.locator('.clip-sources');
  await composer.locator('summary').click();
  await composer.getByRole('button', { name: 'Prepare pattern', exact: true }).click();
  await composer.getByRole('button', { name: 'Load into looper', exact: true }).click();
  const midi = async () => {
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export MIDI', exact: true }).click();
    const f = await download;
    return readFile((await f.path())!);
  };
  const original = await midi();
  await composer.getByRole('button', { name: 'Audio to MIDI', exact: true }).click();
  const panel = composer.getByRole('region', { name: 'Monophonic melody transcription' });
  await panel
    .getByLabel('Melody WAV file')
    .setInputFiles({ name: 'Single-note take.wav', mimeType: 'audio/wav', buffer: recording() });
  await panel.getByLabel('Transcription length').selectOption('1');
  await panel.getByLabel('Excerpt start (seconds)').fill('1');
  await panel.getByRole('button', { name: 'Transcribe melody', exact: true }).click();
  await expect(panel.getByText('Transcription preview', { exact: true })).toBeVisible();
  await expect(panel.getByText(/3 notes · C4–G4/)).toBeVisible();
  await panel.getByLabel('Audition transcribed melody').evaluate(async (a: HTMLAudioElement) => {
    await a.play();
    a.pause();
  });
  expect(await midi()).toEqual(original);
  await composer.getByRole('button', { name: 'Replace current phrase' }).click();
  const song = readMidi(await midi());
  const events = song.parts.flatMap((p) => p.messages);
  const notes = events.filter((e) => e.kind === 9 && e.b > 0),
    ends = events.filter((e) => e.kind === 8 || (e.kind === 9 && !e.b));
  expect(notes.map((n) => n.a)).toEqual([60, 64, 67]);
  expect(ends.map((n) => n.a)).toEqual([60, 64, 67]);
  expect(notes[1].b).toBeGreaterThan(notes[0].b);
  expect(notes[1].beat - ends[0].beat).toBeGreaterThan(0.22);
  [0.2, 1.26, 2.5].forEach((beat, i) => expect(Math.abs(notes[i].beat - beat)).toBeLessThan(0.1));
});

test('an existing Timeline WAV can be selected, cancellation discards a pending analysis and invalid offsets keep the phrase intact', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    let held = false;
    Worker.prototype.postMessage = function (
      value,
      transfers?: Transferable[] | StructuredSerializeOptions,
    ) {
      if (!held && value?.blob instanceof Blob && value?.bars) {
        held = true;
        return;
      }
      return post.call(this, value, transfers as StructuredSerializeOptions);
    };
  });
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: 'Timeline', exact: true }).click();
  const recorder = page.getByRole('region', { name: 'Timeline take recorder' });
  await recorder
    .getByLabel('Import timeline audio file')
    .setInputFiles({ name: 'Project melody.wav', mimeType: 'audio/wav', buffer: recording() });
  await expect(recorder.getByRole('status')).toContainText('added at beat');
  await page.getByRole('button', { name: 'Performance', exact: true }).click();
  const composer = page.locator('.clip-sources');
  await composer.locator('summary').click();
  await composer.getByRole('button', { name: 'Audio to MIDI' }).click();
  const panel = composer.getByRole('region', { name: 'Monophonic melody transcription' });
  await panel.getByLabel('Transcription source').selectOption({ label: 'Project melody.wav' });
  await panel.getByRole('button', { name: 'Transcribe melody' }).click();
  await panel.getByRole('button', { name: 'Cancel transcription' }).click();
  await expect(panel.getByRole('status')).toHaveText('Transcription canceled.');
  await expect(composer.getByRole('button', { name: 'Load into looper' })).toHaveCount(0);
  await panel.getByLabel('Excerpt start (seconds)').fill('500');
  await panel.getByRole('button', { name: 'Transcribe melody' }).click();
  await expect(panel.getByRole('status')).toHaveText(
    'The excerpt starts after the end of the WAV.',
  );
  await panel.getByLabel('Excerpt start (seconds)').fill('1');
  await panel.getByRole('button', { name: 'Transcribe melody' }).click();
  await expect(panel.getByText(/3 notes · C4–G4/)).toBeVisible();
  await expect(composer.getByRole('button', { name: 'Load into looper' })).toBeVisible();
  const player = panel.getByLabel('Audition transcribed melody');
  await player.evaluate(async (audio: HTMLAudioElement) => {
    await audio.play();
  });
  await page.getByRole('button', { name: 'Panic', exact: true }).click();
  await expect.poll(() => player.evaluate((audio: HTMLAudioElement) => audio.paused)).toBe(true);
});
