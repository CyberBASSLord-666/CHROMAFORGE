import { test, expect } from '@playwright/test';
import { open } from 'node:fs/promises';
import { FACTORY_PRESETS, makeProject } from '../src/model';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyStudio, newTrack } from '../src/studio/model';
import { dismissWavReceipt } from './wav-receipt';

test('an eight-minute arrangement renders complete aligned mix and stem with sound on both sides of a long rest', async ({
  page,
}) => {
  test.setTimeout(120000);
  const studio = emptyStudio(),
    patch = FACTORY_PRESETS[0],
    track = newTrack('drums', 'Bookends', patch);
  studio.scenes = [
    { id: 'open', name: 'Opening', bars: 1 },
    { id: 'rest', name: 'Rest', bars: 8 },
    { id: 'final', name: 'Final', bars: 1 },
  ];
  for (const [id, note] of [
    ['open', 36],
    ['final', 38],
  ] as const)
    track.clips[id] = { kind: 'drums', beats: 4, hits: [{ beat: 0.25, note, velocity: 120 }] };
  studio.tracks = [track];
  studio.arrangement = [
    { id: 'a', sceneId: 'open', repeats: 1 },
    { id: 'b', sceneId: 'rest', repeats: 15 },
    { id: 'c', sceneId: 'final', repeats: 1 },
  ];
  const project = makeProject(
    'Long song',
    patch,
    { ...emptyPhrase(), bpm: 60 },
    defaultMidiSettings(),
    undefined,
    studio,
  );
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const desk = page.getByRole('dialog', { name: 'Project desk' });
  await desk
    .getByLabel('Import project JSON')
    .setInputFiles({
      name: 'long.chromaforge.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(project)),
    });
  await expect(desk).toHaveCount(0);
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  const box = page.locator('.studio-exports');
  await box.locator('summary').click();
  await box.getByLabel('Effects tail').selectOption('2');
  // An interrupted render must free its graph and permit an immediate retry.
  await box.getByRole('button', { name: 'Render WAV', exact: true }).click();
  await box.getByRole('button', { name: 'Cancel export', exact: true }).click();
  await expect(box.getByRole('button', { name: 'Render WAV', exact: true })).toBeEnabled();
  for (const format of ['master', 'track']) {
    await box.getByLabel('File to export').selectOption(format);
    const downloading = page.waitForEvent('download', { timeout: 55000 });
    await box.getByRole('button', { name: 'Render WAV', exact: true }).click();
    const file = await downloading,
      handle = await open((await file.path())!);
    try {
      const h = Buffer.alloc(58);
      await handle.read(h, 0, h.length, 0);
      const floating = format === 'track',
        width = floating ? 4 : 2,
        offset = floating ? 58 : 44,
        rate = h.readUInt32LE(24);
      expect(h.toString('ascii', 0, 4)).toBe('RIFF');
      expect(h.readUInt16LE(20)).toBe(floating ? 3 : 1);
      expect(rate).toBe(44100);
      expect((await handle.stat()).size).toBe(offset + 490 * rate * width * 2);
      const rms = async (seconds: number) => {
        const bytes = Buffer.alloc(Math.ceil(rate * 0.42) * width * 2);
        await handle.read(bytes, 0, bytes.length, offset + Math.floor(seconds * rate) * width * 2);
        let power = 0;
        for (let i = 0; i < bytes.length; i += width) {
          const v = floating ? bytes.readFloatLE(i) : bytes.readInt16LE(i) / 32768;
          power += v * v;
        }
        return Math.sqrt(power / (bytes.length / width));
      };
      expect(await rms(0.23)).toBeGreaterThan(0.005);
      expect(await rms(240)).toBeLessThan(0.00001);
      expect(await rms(484.23)).toBeGreaterThan(0.005);
      expect(await rms(489)).toBeLessThan(0.00001);
    } finally {
      await handle.close();
    }
    await dismissWavReceipt(page, file.suggestedFilename());
  }
});
