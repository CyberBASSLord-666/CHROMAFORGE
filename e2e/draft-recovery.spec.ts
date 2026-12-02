import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { FACTORY_PRESETS, makeProject } from '../src/model';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyStudio, newTrack } from '../src/studio/model';
import { encodeWav } from '../src/audio/wav';

async function openDesk(page: Page) {
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  return page.getByRole('dialog', { name: 'Project desk' });
}
const region = (page: Page) => page.getByRole('region', { name: 'Draft recovery' });
const row = (page: Page, name: string) =>
  region(page).getByRole('group', { name: 'Draft ' + name, exact: true });
async function checkpoint(page: Page) {
  await expect(region(page).getByRole('status')).toHaveText(/Draft saved/);
}
test('two tabs editing one named session recover independently; restore preserves current edits and save updates only the source session', async ({
  page,
  context,
}) => {
  await page.goto('/?workspace=legacy');
  let desk = await openDesk(page);
  await desk.getByLabel('Session name').fill('Stage original');
  await desk.getByRole('button', { name: 'Save project', exact: true }).click();
  await expect(desk.getByRole('button', { name: /Stage original/ })).toBeVisible();
  const second = await context.newPage();
  await second.goto('/?workspace=legacy');
  const other = await openDesk(second);
  await desk.getByLabel('Session name').fill('First edit');
  await other.getByLabel('Session name').fill('Second edit');
  await Promise.all([checkpoint(page), checkpoint(second)]);
  await page.reload();
  desk = await openDesk(page);
  await expect(desk.getByLabel('Session name')).toHaveValue('Stage original');
  await expect(row(page, 'First edit')).toBeVisible();
  await expect(row(page, 'Second edit')).toBeVisible();
  await desk.getByLabel('Session name').fill('Third working take');
  await row(page, 'First edit').getByRole('button', { name: 'Restore draft' }).click();
  await expect(desk).toHaveCount(0);
  desk = await openDesk(page);
  await expect(desk.getByLabel('Session name')).toHaveValue('First edit');
  await expect(desk.getByRole('button', { name: /Stage original/ })).toBeVisible();
  await expect(row(page, 'Third working take')).toBeVisible();
  await desk.getByRole('button', { name: 'Save project', exact: true }).click();
  await expect(desk.getByRole('button', { name: /First edit/ })).toBeVisible();
  await expect(desk.getByRole('button', { name: /Stage original/ })).toHaveCount(0);
  await row(page, 'Third working take').getByRole('button', { name: 'Discard draft' }).click();
  await row(page, 'Third working take').getByRole('button', { name: 'Keep draft' }).click();
  await expect(row(page, 'Third working take')).toBeVisible();
  await row(page, 'Third working take').getByRole('button', { name: 'Discard draft' }).click();
  await row(page, 'Third working take').getByRole('button', { name: 'Confirm discard' }).click();
  await expect(row(page, 'Third working take')).toHaveCount(0);
  await page.reload();
  desk = await openDesk(page);
  await expect(desk.getByLabel('Session name')).toHaveValue('First edit');
  await expect(row(page, 'First edit')).toHaveCount(0);
  await expect(row(page, 'Second edit')).toBeVisible();
});
test('anonymous drafts survive immediate reload with IndexedDB blocked, retaining their source session ID', async ({
  page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(window, 'indexedDB', { get: () => undefined, configurable: true }),
  );
  await page.goto('/?workspace=legacy');
  let desk = await openDesk(page);
  await desk.getByLabel('Session name').fill('Unsaved sketch');
  await page.reload();
  desk = await openDesk(page);
  const draft = row(page, 'Unsaved sketch');
  await expect(draft).toContainText('This session');
  await expect(region(page).getByRole('status')).toContainText('Small-draft fallback');
  await draft.getByRole('button', { name: 'Restore draft' }).click();
  await expect(desk).toHaveCount(0);
  desk = await openDesk(page);
  await expect(desk.getByLabel('Session name')).toHaveValue('Unsaved sketch');
  await checkpoint(page);
  await desk.getByRole('button', { name: 'New session', exact: true }).click();
  await desk.getByRole('button', { name: 'Discard changes', exact: true }).click();
  await expect(desk).toHaveCount(0);
  await page.reload();
  desk = await openDesk(page);
  await expect(desk.getByLabel('Session name')).toHaveValue('Untitled session');
  await expect(row(page, 'Unsaved sketch')).toHaveCount(0);
});
test('large sample-backed checkpoint survives reload and restores all bytes, phrase, instrument and controller preferences', async ({
  page,
}) => {
  const studio = emptyStudio(),
    track = newTrack('sample', 'Sample take', FACTORY_PRESETS[3]);
  const pcm = new Int16Array(44100 * 5 * 2);
  for (let i = 0; i < pcm.length; i++) pcm[i] = Math.round(5000 * Math.sin(i * 0.021));
  const wav = Buffer.from(await encodeWav([pcm.buffer], 44100).arrayBuffer());
  studio.assets = [
    { id: 'live-take', name: 'Take.wav', mime: 'audio/wav', data: wav.toString('base64') },
  ];
  track.clips[studio.scenes[0].id] = { kind: 'sample', assetId: 'live-take' };
  studio.tracks = [track];
  const phrase = emptyPhrase();
  phrase.bpm = 161;
  const p = makeProject(
    'Imported set',
    FACTORY_PRESETS[3],
    phrase,
    defaultMidiSettings(),
    undefined,
    studio,
  );
  p.controller.velocity = 76;
  await page.goto('/?workspace=legacy');
  let desk = await openDesk(page);
  await desk.getByLabel('Import project JSON').setInputFiles({
    name: 'set.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(p)),
  });
  await expect(desk).toHaveCount(0);
  desk = await openDesk(page);
  await desk.getByLabel('Session name').fill('Amp check');
  await checkpoint(page);
  await page.reload();
  desk = await openDesk(page);
  await row(page, 'Amp check').getByRole('button', { name: 'Restore draft' }).click();
  await expect(desk).toHaveCount(0);
  desk = await openDesk(page);
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    desk.getByRole('button', { name: 'Export JSON' }).click(),
  ]);
  expect(JSON.parse(await readFile((await file.path())!, 'utf8'))).toEqual({
    ...p,
    name: 'Amp check',
  });
});

test('an aborted IndexedDB transaction and full fallback preserve the last checkpoint; retry persists the latest edit', async ({
  page,
}) => {
  await page.goto('/?workspace=legacy');
  const desk = await openDesk(page);
  await desk.getByLabel('Session name').fill('Committed draft');
  await checkpoint(page);
  await page.evaluate(() => {
    const originalPut = IDBObjectStore.prototype.put,
      originalSet = Storage.prototype.setItem;
    IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
      const req = originalPut.call(this, value, key);
      if (this.transaction.db.name === 'chromaforge-recovery' && this.name === 'drafts')
        this.transaction.abort();
      return req;
    };
    Storage.prototype.setItem = function (k: string, v: string) {
      if (k.startsWith('chromaforge.draft.v1.'))
        throw new DOMException('Quota reached', 'QuotaExceededError');
      return originalSet.call(this, k, v);
    };
    Object.assign(window, {
      restoreDraftWrites: () => {
        IDBObjectStore.prototype.put = originalPut;
        Storage.prototype.setItem = originalSet;
      },
    });
  });
  await desk.getByLabel('Session name').fill('Next edit');
  await expect(region(page).getByRole('alert')).toContainText('Quota reached');
  const committed = await page.evaluate(
    () =>
      new Promise<string>((resolve, reject) => {
        const req = indexedDB.open('chromaforge-recovery');
        req.onsuccess = () => {
          const db = req.result,
            tx = db.transaction(['drafts', 'projects'], 'readonly'),
            read = tx.objectStore('drafts').getAll();
          read.onsuccess = () => {
            const data = tx.objectStore('projects').get(read.result[0].key);
            data.onsuccess = () => {
              db.close();
              resolve(JSON.parse(data.result).name);
            };
          };
          tx.onabort = () => reject(tx.error);
        };
      }),
  );
  expect(committed).toBe('Committed draft');
  await page.evaluate(() =>
    (window as Window & { restoreDraftWrites: () => void }).restoreDraftWrites(),
  );
  await region(page).getByRole('button', { name: 'Retry draft storage' }).click();
  await checkpoint(page);
  await page.reload();
  await openDesk(page);
  await expect(row(page, 'Next edit')).toBeVisible();
});

test('existing tabs return to their own named or anonymous session when another tab saves a different song', async ({
  page,
  context,
}) => {
  await page.goto('/?workspace=legacy');
  let first = await openDesk(page);
  await first.getByLabel('Session name').fill('Stage A');
  await first.getByRole('button', { name: 'Save project', exact: true }).click();
  await expect(first.getByRole('button', { name: /Stage A/ })).toBeVisible();
  const other = await context.newPage();
  await other.goto('/?workspace=legacy');
  const second = await openDesk(other);
  await second.getByLabel('Session name').fill('Stage B');
  await second.getByRole('button', { name: 'Save as copy' }).click();
  await expect(second.getByRole('button', { name: /Stage B/ })).toBeVisible();
  await page.reload();
  first = await openDesk(page);
  await expect(first.getByLabel('Session name')).toHaveValue('Stage A');
  await first.getByRole('button', { name: 'New session', exact: true }).click();
  await expect(first).toHaveCount(0);
  first = await openDesk(page);
  await first.getByLabel('Session name').fill('Unsaved C');
  await checkpoint(page);
  await second.getByLabel('Session name').fill('Other tab update');
  await second.getByRole('button', { name: 'Save project', exact: true }).click();
  await expect(second.getByRole('button', { name: /Other tab update/ })).toBeVisible();
  await page.reload();
  first = await openDesk(page);
  await expect(first.getByLabel('Session name')).toHaveValue('Untitled session');
  await expect(row(page, 'Unsaved C')).toContainText('This session');
});

test('a control edit during a queued repeat save remains recoverable beside the original named snapshot', async ({
  page,
}) => {
  await page.goto('/?workspace=legacy');
  let desk = await openDesk(page);
  await desk.getByLabel('Session name').fill('Latency take');
  await desk.getByRole('button', { name: 'Save project', exact: true }).click();
  await expect(desk.getByRole('button', { name: /Latency take/ })).toBeVisible();
  await desk.getByRole('button', { name: 'Close dialog' }).click();
  const tempo = page.getByRole('spinbutton', { name: 'Tempo in BPM' }),
    original = await tempo.inputValue();
  await page.evaluate(
    () =>
      new Promise<void>((ready) => {
        const key = 'chromaforge.save.' + localStorage.getItem('chromaforge.last-session');
        void navigator.locks.request(
          key,
          () =>
            new Promise<void>((finish) => {
              Object.assign(window, { finishRepeatSave: finish });
              ready();
            }),
        );
      }),
  );
  await page.keyboard.press('Control+s');
  await expect
    .poll(() => page.evaluate(async () => (await navigator.locks.query()).pending?.length ?? 0))
    .toBeGreaterThan(0);
  await tempo.fill('157');
  await tempo.press('Enter');
  await expect(tempo).toHaveValue('157');
  await page.evaluate(() =>
    (window as Window & { finishRepeatSave: () => void }).finishRepeatSave(),
  );
  desk = await openDesk(page);
  await checkpoint(page);
  await page.reload();
  await expect(tempo).toHaveValue(original);
  desk = await openDesk(page);
  await row(page, 'Latency take').getByRole('button', { name: 'Restore draft' }).click();
  await expect(desk).toHaveCount(0);
  await expect(tempo).toHaveValue('157');
});
