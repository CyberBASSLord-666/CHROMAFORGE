import { expect, test } from '@playwright/test';
import { FACTORY_PRESETS, makeProject } from '../src/model';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';

test('a command shortcut during saved-project restoration opens once and hands off to the mounted workspace', async ({
  page,
}) => {
  const patch = FACTORY_PRESETS.find((p) => p.name === 'Glass Orchard')!;
  const project = makeProject('Slow storage', patch, emptyPhrase(), defaultMidiSettings());
  await page.goto('./?workspace=legacy');
  await expect(page.getByRole('button', { name: 'Start audio', exact: true })).toBeVisible();
  await page.evaluate(async (data) => {
    const id = 'startup-study',
      revision = 'first';
    await new Promise<void>((resolve, reject) => {
      const opening = indexedDB.open('chromaforge-projects', 1);
      opening.onupgradeneeded = () => opening.result.createObjectStore('revisions');
      opening.onerror = () => reject(opening.error);
      opening.onsuccess = () => {
        const db = opening.result,
          tx = db.transaction('revisions', 'readwrite');
        tx.objectStore('revisions').put(JSON.stringify(data), JSON.stringify([id, revision]));
        tx.onabort = () => reject(tx.error);
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
      };
    });
    localStorage.setItem(
      'chromaforge.session.v1.' + id,
      JSON.stringify({
        backend: 'indexeddb-v1',
        name: data.name,
        time: Date.now(),
        revision,
      }),
    );
    localStorage.setItem('chromaforge.last-session', id);
    sessionStorage.setItem('chromaforge.draft-session.v1', id);
  }, project);
  await page.addInitScript(() => {
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (...args) {
      const request = open.apply(this, args);
      if (args[0] === 'chromaforge-projects') {
        // Hold the real database result until the test has sent the shortcut.
        request.addEventListener(
          'success',
          (event) => {
            event.stopImmediatePropagation();
            document.documentElement.dataset.restoreHeld = 'yes';
            window.addEventListener(
              'resume-project-read',
              () => request.dispatchEvent(new Event('success')),
              { once: true },
            );
          },
          { once: true },
        );
      }
      return request;
    };
  });
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-restore-held', 'yes');
  await expect(page.getByRole('heading', { name: 'Opening CHROMAFORGE' })).toBeVisible();
  await page.keyboard.press('Control+k');
  await page.keyboard.press('Meta+k');
  await page.evaluate(() => {
    window.dispatchEvent(new Event('resume-project-read'));
  });
  const palette = page.getByRole('dialog', { name: 'Find a command' });
  await expect(palette.getByRole('searchbox')).toBeFocused();
  await palette.getByRole('button', { name: 'Close dialog' }).click();
  await expect(
    page.getByRole('button', { name: /Browse presets, current preset Glass Orchard/ }),
  ).toHaveCount(1);
  await expect(palette).toHaveCount(0);
  await page.keyboard.press('Control+Shift+k');
  await expect(palette).toHaveCount(0);
  await page.keyboard.press('Meta+k');
  await expect(palette.getByRole('searchbox')).toBeFocused();
});
