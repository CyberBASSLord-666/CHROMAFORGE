import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { demoSongs } from '../src/studio/demoCatalog';
import { readMidi } from '../src/composer/midiImport';

for (const demo of demoSongs)
  test(
    'Studio library imports and renders ' + demo.title + ' section by section',
    async ({ page }) => {
      await page.goto('/?workspace=legacy');
      await page.getByRole('button', { name: 'Studio', exact: true }).click();
      await page.getByRole('button', { name: 'Import MIDI song', exact: true }).click();
      const modal = page.getByRole('dialog', { name: 'Import MIDI song' });
      await modal.getByRole('button', { name: 'Browse demo songs' }).click();
      await modal.getByRole('searchbox', { name: 'Search demo songs' }).fill(demo.title);
      const sourceDownload = page.waitForEvent('download');
      await modal.getByRole('link', { name: 'Download ' + demo.title + ' MIDI' }).click();
      const source = await sourceDownload;
      expect(source.suggestedFilename()).toBe(demo.title + '.mid');
      const bytes = await readFile((await source.path())!);
      expect(bytes).toEqual(
        await readFile(new URL('../public/examples/' + demo.id + '.mid', import.meta.url)),
      );
      const original = readMidi(bytes);
      await modal.getByRole('button', { name: 'Preview ' + demo.title, exact: true }).click();
      await expect(
        modal.getByRole('heading', { name: demo.title + '.mid', exact: true }),
      ).toBeVisible();
      await expect(modal.getByRole('checkbox', { checked: true })).toHaveCount(demo.trackCount);
      await modal.getByRole('button', { name: 'Import selected tracks' }).click();
      const exports = page.locator('.studio-exports');
      await exports.locator('summary').click();
      await exports.getByLabel('Effects tail').selectOption('0');
      const download = page.waitForEvent('download');
      await exports.getByRole('button', { name: 'Render WAV', exact: true }).click();
      const wav = await readFile((await (await download).path())!);
      expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
      const rate = wav.readUInt32LE(24),
        n = wav.readUInt32LE(40) / 4;
      expect(Math.abs(n / rate - demo.seconds)).toBeLessThan(0.001);
      const frameAt = (beat: number) => {
        let prev = 0,
          bpm = 120,
          time = 0;
        for (const mark of original.tempos) {
          if (mark.beat > beat) break;
          time += ((mark.beat - prev) * 60) / bpm;
          prev = mark.beat;
          bpm = mark.bpm;
        }
        return Math.round((time + ((beat - prev) * 60) / bpm) * rate);
      };
      let peak = 0;
      const levels = demo.sectionBeats.map((beat, section) => {
        const first = frameAt(beat),
          end = Math.min(n, frameAt(demo.sectionBeats[section + 1] ?? original.beats));
        let sum = 0;
        for (let frame = first; frame < end; frame++)
          for (let ch = 0; ch < 2; ch++) {
            const v = wav.readInt16LE(44 + 4 * frame + ch * 2) / 32768;
            sum += v * v;
            peak = Math.max(Math.abs(v), peak);
          }
        const rms = Math.sqrt(sum / (2 * (end - first)));
        expect(rms, demo.sections[section]).toBeGreaterThan(0.004);
        return rms.toFixed(4);
      });
      expect(peak).toBeLessThan(32767 / 32768);
      console.info(
        demo.title +
          ' ' +
          (n / rate).toFixed(3) +
          ' s · section RMS ' +
          levels.join(', ') +
          ' · peak ' +
          peak.toFixed(4),
      );
    },
  );
