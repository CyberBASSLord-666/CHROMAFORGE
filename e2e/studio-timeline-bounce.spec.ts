import { test, expect, type Page } from '@playwright/test';
import { dismissWavReceipt } from './wav-receipt';
import { readFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';
import { FACTORY_PRESETS, makeProject } from '../src/model';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyPhrase } from '../src/loop/phrase';
import { emptyStudio, newTrack } from '../src/studio/model';

async function openBounce(page: Page) {
  const patch = FACTORY_PRESETS[0],
    studio = emptyStudio();
  studio.scenes = [{ id: 's', name: 'One bar', bars: 1 }];
  studio.arrangement = [{ id: 'a', sceneId: 's', repeats: 1 }];
  studio.tracks = ['Late kick', 'Opening snare'].map((name, i) => {
    const track = newTrack('drums', name, patch);
    track.clips.s = {
      kind: 'drums',
      beats: 4,
      hits: [{ beat: i ? 0 : 2, note: i ? 38 : 36, velocity: 120 }],
    };
    return track;
  });
  const project = makeProject(
    'Direct bounce',
    patch,
    { ...emptyPhrase(), bpm: 120 },
    defaultMidiSettings(),
    undefined,
    studio,
  );
  await page.goto('/?workspace=legacy');
  const nav = (name: string) => page.getByRole('button', { name, exact: true });
  await nav('Project').click();
  const desk = page.getByRole('dialog', { name: 'Project desk' });
  await desk.getByLabel('Import project JSON').setInputFiles({
    name: 'bounce.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(project)),
  });
  await expect(desk).toHaveCount(0);
  await nav('Studio').click();
  const pane = page.locator('.studio-exports');
  await pane.locator('summary').click();
  await pane.getByLabel('File to export').selectOption('track');
  await pane.getByLabel('Stem track').selectOption({ label: 'Late kick' });
  await pane.getByLabel('Effects tail').selectOption('0');
  return { pane, desk, nav };
}

test('direct bounce captures only the chosen Studio track, creates an undoable muted take and restores audio after saving and reloading', async ({
  page,
}) => {
  const { pane, desk, nav } = await openBounce(page);
  // Abort immediately once React publishes the in-progress state, independently
  // of the speed of the native OfflineAudioContext on the test machine.
  await pane.evaluate((el) => {
    const button = (text: string) =>
      Array.from(el.querySelectorAll('button')).find((x) => x.textContent === text);
    const observer = new MutationObserver(() => {
      const b = button('Cancel export');
      if (b) {
        observer.disconnect();
        b.click();
      }
    });
    observer.observe(el, { childList: true, subtree: true });
    button('Bounce to Timeline')!.click();
  });
  await expect(pane.getByRole('status')).toHaveText('Export cancelled.');
  await pane.getByRole('button', { name: 'Bounce to Timeline' }).click();
  await expect(pane.getByRole('status')).toContainText('Open Timeline and unmute');
  await nav('Timeline').click();
  const editor = page.getByRole('region', { name: 'Timeline editor' });
  await expect(editor.getByLabel('Timeline track').locator('option:checked')).toHaveText(
    'Late kick · bounce',
  );
  await editor.getByRole('button', { name: 'Undo timeline edit' }).click();
  await expect(editor.getByLabel('Timeline track').locator('option:checked')).toHaveText(
    'No tracks yet',
  );
  await editor.getByRole('button', { name: 'Redo timeline edit' }).click();
  await nav('Project').click();
  const downloading = page.waitForEvent('download');
  await desk.getByRole('button', { name: 'Export project bundle', exact: true }).click();
  const archive = unzipSync(await readFile((await (await downloading).path())!));
  const saved = JSON.parse(Buffer.from(archive['project.json']).toString());
  expect(saved.studio.tracks.map((t: { mute: boolean }) => t.mute)).toEqual([false, false]);
  expect(saved.timeline.tracks).toHaveLength(1);
  expect(saved.version).toBe(6);
  expect(saved.timeline.tracks[0].studioPrint).toBe(true);
  const output = saved.timeline.tracks[0],
    asset = saved.timeline.assets[0];
  expect(output.mute).toBe(true);
  expect(output.takes[0].startBeat).toBe(0);
  expect(asset.duration).toBe(2);
  const wav = Buffer.from(archive['audio/' + asset.id + '.wav']);
  const power = (a: number, b: number) => {
    let energy = 0;
    for (let frame = a; frame < b; frame += 8) energy += wav.readFloatLE(58 + frame * 8) ** 2;
    return energy;
  };
  expect(power(500, 9000)).toBeLessThan(0.000001);
  expect(power(45200, 54000)).toBeGreaterThan(0.1);
  await desk.getByRole('button', { name: 'Save project', exact: true }).click();
  await expect(page.getByText('Project saved on this device.', { exact: true })).toBeVisible();
  await page.reload();
  await nav('Timeline').click();
  await expect(
    editor.getByRole('button', { name: 'Select range on take Late kick · bounce.wav' }),
  ).toBeVisible();
  await editor.locator('summary').filter({ hasText: 'Session & track settings' }).click();
  const mute = editor.getByRole('button', { name: 'Mute track', exact: true });
  await expect(mute).toHaveAttribute('aria-pressed', 'true');
  await mute.click();
  await expect(mute).toHaveAttribute('aria-pressed', 'false');
});

test('replacing a session while a rendered stem is being stored cannot add the stem to the new project', async ({
  page,
}) => {
  const { pane, desk, nav } = await openBounce(page);
  await page.evaluate(() => {
    const original = Blob.prototype.arrayBuffer;
    Blob.prototype.arrayBuffer = async function () {
      if (this.size > 200000) {
        Blob.prototype.arrayBuffer = original;
        document.documentElement.dataset.bounceRead = 'waiting';
        await new Promise<void>((resolve) =>
          window.addEventListener('resume-bounce-read', () => resolve(), { once: true }),
        );
        document.documentElement.dataset.bounceRead = 'released';
      }
      return original.call(this);
    };
  });
  await pane.getByRole('button', { name: 'Bounce to Timeline' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-bounce-read', 'waiting');
  await nav('Project').click();
  await desk.getByLabel('Session name').fill('Replace pending bounce');
  await desk.getByRole('button', { name: 'New session', exact: true }).click();
  await desk.getByRole('button', { name: 'Discard changes', exact: true }).click();
  await expect(desk).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event('resume-bounce-read')));
  await expect(page.locator('html')).toHaveAttribute('data-bounce-read', 'released');
  await nav('Timeline').click();
  const editor = page.getByRole('region', { name: 'Timeline editor' });
  await expect(editor.getByLabel('Timeline track').locator('option:checked')).toHaveText(
    'No tracks yet',
  );
  await expect(editor.getByRole('button', { name: 'Undo timeline edit' })).toBeDisabled();
});

test('a muted print with an effects tail keeps the master WAV at its original frame count after save and reopen', async ({
  page,
}) => {
  const { pane, desk, nav } = await openBounce(page);
  async function masterFrames() {
    await pane.getByLabel('File to export').selectOption('master');
    await pane.getByLabel('Effects tail').selectOption('0');
    const downloading = page.waitForEvent('download');
    await pane.getByRole('button', { name: 'Render WAV', exact: true }).click();
    const file = await downloading,
      bytes = await readFile((await file.path())!);
    await dismissWavReceipt(page, file.suggestedFilename());
    return bytes.readUInt32LE(40) / bytes.readUInt16LE(32);
  }
  const original = await masterFrames();
  expect(original).toBe(2 * 44100);
  await pane.getByLabel('File to export').selectOption('track');
  await pane.getByLabel('Effects tail').selectOption('4');
  await pane.getByRole('button', { name: 'Bounce to Timeline', exact: true }).click();
  await expect(pane.getByRole('status')).toContainText('Open Timeline and unmute');
  expect(await masterFrames()).toBe(original);
  await nav('Project').click();
  await desk.getByRole('button', { name: 'Save project', exact: true }).click();
  await expect(page.getByText('Project saved on this device.', { exact: true })).toBeVisible();
  await page.reload();
  await nav('Studio').click();
  await pane.locator('summary').click();
  expect(await masterFrames()).toBe(original);
});
