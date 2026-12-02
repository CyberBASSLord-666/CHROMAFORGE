import { expect, test } from '@playwright/test';
import { Track, finishMidi, PPQ, ascii } from '../src/loop/smf';
import { TRACK_LIMIT } from '../src/studio/trackLimit';
import { readFile } from 'node:fs/promises';

test('replacing or closing a pending MIDI read never imports the stale file', async ({ page }) => {
  await page.addInitScript(() => {
    const native = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = async function () {
      if (this.name === 'slow.mid')
        await new Promise<void>((resolve) =>
          Object.assign(window, { finishSlowMidiRead: resolve }),
        );
      return native.call(this);
    };
  });
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  const launch = page.getByRole('button', { name: 'Import MIDI song', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Import MIDI song', exact: true });
  const bytes = await readFile(
    new URL('../public/examples/midnight-switchboard.mid', import.meta.url),
  );
  const slow = { name: 'slow.mid', mimeType: 'audio/midi', buffer: bytes };
  const input = dialog.getByLabel('MIDI song file', { exact: true });
  await launch.click();
  await input.setInputFiles(slow);
  await expect(dialog.getByRole('status')).toHaveText('Reading slow.mid…');
  await input.setInputFiles({
    name: 'damaged.mid',
    mimeType: 'audio/midi',
    buffer: Buffer.from('invalid bytes'),
  });
  await expect(dialog.getByRole('alert')).toContainText('damaged.mid');
  const resolveRead = () =>
    page.evaluate(async () => {
      (window as unknown as { finishSlowMidiRead: () => void }).finishSlowMidiRead();
      await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
    });
  await resolveRead();
  await expect(dialog.getByRole('button', { name: 'Import selected tracks' })).toHaveCount(0);
  await expect(dialog.getByRole('alert')).toContainText('damaged.mid');
  await input.setInputFiles(slow);
  await expect(dialog.getByRole('status')).toHaveText('Reading slow.mid…');
  await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await resolveRead();
  await launch.click();
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Import selected tracks' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Try example song', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Midnight Switchboard.mid' })).toBeVisible();
  await expect(dialog.getByRole('checkbox', { checked: true })).toHaveCount(5);
});

test('a full MIDI selection fits a small screen and makes room for a later part', async ({
  page,
}) => {
  const tracks = Array.from({ length: TRACK_LIMIT + 1 }, (_, n) => {
    const track = new Track();
    track.meta(0, 3, ascii('Part ' + (n + 1)));
    track.event(0, [0x90, 60, 96]); track.event(PPQ, [0x80, 60, 0]);
    return track.finish(PPQ);
  });
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  await page.getByRole('button', { name: 'Import MIDI song', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Import MIDI song' });
  await panel.getByLabel('MIDI song file', { exact: true }).setInputFiles({
    name: 'Large song.midi',
    mimeType: 'audio/midi',
    buffer: Buffer.from(finishMidi(tracks)),
  });
  await expect(panel.getByText(`${TRACK_LIMIT} of ${TRACK_LIMIT + 1} selected · maximum ${TRACK_LIMIT}`)).toBeVisible();
  const next = panel.getByRole('button', { name: 'Next parts' });
  while (await next.isEnabled()) await next.click();
  await expect(panel.getByRole('checkbox')).toBeDisabled();
  await panel.getByRole('button', { name: 'Previous parts' }).click();
  await panel.getByRole('checkbox').first().uncheck();
  await panel.getByRole('button', { name: 'Next parts' }).click();
  await panel.getByRole('checkbox').check();
  await expect(panel.getByText(`${TRACK_LIMIT} of ${TRACK_LIMIT + 1} selected · maximum ${TRACK_LIMIT}`)).toBeVisible();
  await panel.getByRole('button', { name: /Edit sound for/ }).click();
  const mapping = panel.getByRole('combobox', { name: /Instrument for/ });
  await mapping.selectOption('drums');
  await expect(panel.getByText('General MIDI percussion', { exact: true }).first()).toBeVisible();
  await mapping.selectOption('synth');
  await expect(panel.getByRole('combobox', { name: /Sound for/ })).toBeVisible();
  const dimensions = await panel.evaluate((el) => ({
    inner: el.scrollWidth,
    available: el.clientWidth,
    page: document.documentElement.scrollWidth,
  }));
  expect(dimensions.inner).toBeLessThanOrEqual(dimensions.available);
  expect(dimensions.page).toBe(320);
});

test('production worker preview downloads the original example and a cancelled conversion leaves an empty Studio available', async ({
  page,
  browserName,
}) => {
  await page.addInitScript(() => {
    const intercepted = new WeakSet<Worker>();
    const original = Worker.prototype.postMessage,
      terminate = Worker.prototype.terminate;
    const state = { hold: true, reads: 0, builds: 0, stops: 0, afterTransfer: -1 };
    Object.assign(window, { midiWorkerCheck: state });
    Worker.prototype.postMessage = function (
      value: unknown,
      transfer?: Transferable[] | StructuredSerializeOptions,
    ) {
      const msg = value as { type?: string; bytes?: ArrayBuffer };
      if (msg?.type === 'read' && msg.bytes instanceof ArrayBuffer) {
        intercepted.add(this);
        state.reads++;
        original.call(this, value, transfer as StructuredSerializeOptions);
        state.afterTransfer = msg.bytes.byteLength;
        return;
      }
      if (intercepted.has(this) && msg.type === 'build') {
        state.builds++;
        if (state.hold) return;
      }
      original.call(this, value, transfer as StructuredSerializeOptions);
    };
    Worker.prototype.terminate = function () {
      if (intercepted.has(this)) state.stops++;
      terminate.call(this);
    };
  });
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  const launch = page.getByRole('button', { name: 'Import MIDI song', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Import MIDI song' });
  await launch.click();
  const realWorker = page.waitForEvent('worker');
  await dialog.getByRole('button', { name: 'Try example song' }).click();
  expect((await realWorker).url()).toMatch(/songImportWorker/);
  await expect(dialog.getByRole('heading', { name: 'Midnight Switchboard.mid' })).toBeVisible();
  await dialog.getByText('Supported MIDI files and example', { exact: true }).click();
  const filename = 'Midnight Switchboard.mid';
  const link = dialog.getByRole('link', { name: 'Download example MIDI', exact: true });
  await expect(link).toHaveAttribute('download', filename);
  const [file] = await Promise.all([page.waitForEvent('download'), link.click()]);
  // The Linux WebKit download delegate can replace the space with an underscore.
  const allowedFilenames = browserName === 'webkit' ? [filename, 'Midnight_Switchboard.mid'] : [filename];
  expect(allowedFilenames).toContain(file.suggestedFilename());
  const source = await readFile(
    new URL('../public/examples/midnight-switchboard.mid', import.meta.url),
  );
  expect(await readFile((await file.path())!)).toEqual(source);
  await dialog.getByRole('button', { name: 'Import selected tracks' }).click();
  await expect(dialog.getByRole('button', { name: 'Preparing tracks…' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Close dialog' }).click();
  expect(await page.evaluate(() => (window as any).midiWorkerCheck)).toMatchObject({
    reads: 1,
    builds: 1,
    stops: 1,
    afterTransfer: 0,
  });
  await page.evaluate(() => {
    (window as any).midiWorkerCheck.hold = false;
  });
  await launch.click();
  await dialog.getByRole('button', { name: 'Try example song' }).click();
  await dialog.getByRole('button', { name: 'Import selected tracks' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Play arrangement', exact: true })).toBeVisible();
});
