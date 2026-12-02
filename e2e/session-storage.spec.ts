import { expect, test, type Page } from '@playwright/test';
import { FACTORY_PRESETS, makeProject } from '../src/model';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyStudio, newTrack } from '../src/studio/model';

function largeProject() {
  const studio = emptyStudio(),
    t = newTrack('sample', 'Imported stem', FACTORY_PRESETS[0]);
  // A real, silent PCM WAV, five seconds at 44.1 kHz stereo. Its base64
  // representation exercises the large-project path before Web Storage fills.
  const pcmBytes = 5 * 44100 * 4,
    file = Buffer.alloc(44 + pcmBytes);
  file.write('RIFF');
  file.writeUInt32LE(file.length - 8, 4);
  file.write('WAVEfmt ', 8);
  file.writeUInt32LE(16, 16);
  file.writeUInt16LE(1, 20);
  file.writeUInt16LE(2, 22);
  file.writeUInt32LE(44100, 24);
  file.writeUInt32LE(44100 * 4, 28);
  file.writeUInt16LE(4, 32);
  file.writeUInt16LE(16, 34);
  file.write('data', 36);
  file.writeUInt32LE(pcmBytes, 40);
  studio.assets = [
    {
      id: 'sample-a',
      name: 'Five seconds.wav',
      mime: 'audio/wav',
      data: file.toString('base64'),
    },
  ];
  t.clips[studio.scenes[0].id] = { kind: 'sample', assetId: 'sample-a' };
  studio.tracks = [t];
  return makeProject(
    'Live set A',
    FACTORY_PRESETS[0],
    emptyPhrase(),
    defaultMidiSettings(),
    undefined,
    studio,
  );
}
async function openDesk(page: Page) {
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  return page.getByRole('dialog', { name: 'Project desk' });
}
async function payloadIndex(page: Page) {
  return await page.evaluate(() => {
    const id = localStorage.getItem('chromaforge.last-session')!;
    const raw = localStorage.getItem('chromaforge.session.v1.' + id)!;
    return { size: raw.length, id, ...JSON.parse(raw) } as {
      id: string;
      size: number;
      revision: string;
      backend: string;
      previous?: string;
      name: string;
    };
  });
}
test('large project revision commits before index, survives reload, and recovers a previous durable revision', async ({
  page,
}) => {
  await page.goto('/?workspace=legacy');
  let desk = await openDesk(page);
  const p = largeProject();
  await desk.getByLabel('Import project JSON').setInputFiles({
    name: 'studio.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(p)),
  });
  await expect(desk).not.toBeVisible();
  desk = await openDesk(page);
  await desk.getByRole('button', { name: 'Save project', exact: true }).click();
  await expect(desk.getByRole('button', { name: /Live set A/ })).toBeVisible();
  const a = await payloadIndex(page);
  expect(a.backend).toBe('indexeddb-v1');
  expect(a.size).toBeLessThan(512);
  await desk.getByLabel('Session name').fill('Live set B');
  await desk.getByRole('button', { name: 'Save project', exact: true }).click();
  await expect(desk.getByRole('button', { name: /Live set B/ })).toBeVisible();
  const b = await payloadIndex(page);
  expect(b.previous).toBe(a.revision);
  await page.reload();
  desk = await openDesk(page);
  await expect(desk.getByLabel('Session name')).toHaveValue('Live set B');
  // Simulate a metadata quota failure *after* IndexedDB accepted the next payload.
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) {
      if (k.startsWith('chromaforge.session.v1.'))
        throw new DOMException('Forced index quota', 'QuotaExceededError');
      return original.call(this, k, v);
    };
  });
  await desk.getByLabel('Session name').fill('Failed edit');
  await desk.getByRole('button', { name: 'Save project', exact: true }).click();
  await expect(page.getByText(/Save failed.*Forced index quota/)).toBeVisible();
  expect((await payloadIndex(page)).revision).toBe(b.revision);
  await page.reload();
  await expect((await openDesk(page)).getByLabel('Session name')).toHaveValue(
    'Live set B',
  );
  // Aborting the payload write also leaves the active pointer untouched.
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function (value, key) {
      const request = original.call(this, value, key);
      this.transaction.abort();
      return request;
    };
  });
  desk = page.getByRole('dialog', { name: 'Project desk' });
  await desk.getByLabel('Session name').fill('Interrupted write');
  await desk.getByRole('button', { name: 'Save project', exact: true }).click();
  await expect(page.getByText(/Save failed/)).toBeVisible();
  expect((await payloadIndex(page)).revision).toBe(b.revision);
  // Simulate loss of the active IndexedDB record, leaving the prior commit intact.
  await page.evaluate(
    ({ id, revision }) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('chromaforge-projects');
        open.onsuccess = () => {
          const db = open.result,
            tx = db.transaction('revisions', 'readwrite');
          tx.objectStore('revisions').delete(JSON.stringify([id, revision]));
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onabort = () => reject(tx.error);
        };
        open.onerror = () => reject(open.error);
      }),
    b,
  );
  await page.reload();
  await expect(
    page.getByText(/Restored the previous saved revision/),
  ).toBeVisible();
  await expect((await openDesk(page)).getByLabel('Session name')).toHaveValue(
    'Live set A',
  );
});
