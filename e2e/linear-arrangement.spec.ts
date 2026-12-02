import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';
import { makeProject, FACTORY_PRESETS } from '../src/model';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyPhrase } from '../src/loop/phrase';
import { emptyStudio, newTrack } from '../src/studio/model';
import { installSimulatedInput } from './sim-midi-input';

function calibrationWav() {
  const rate = 16000,
    n = rate / 2,
    out = Buffer.alloc(44 + n * 2);
  out.write('RIFF');
  out.writeUInt32LE(out.length - 8, 4);
  out.write('WAVEfmt ', 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(rate, 24);
  out.writeUInt32LE(rate * 2, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write('data', 36);
  out.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++)
    out.writeInt16LE(Math.round(7000 * Math.sin((i * 2 * Math.PI * 997) / rate)), 44 + i * 2);
  return { name: 'Reference.wav', mimeType: 'audio/wav', buffer: out };
}
const action = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
async function openEditor(page: Page) {
  await action(page, 'Studio').click();
  await action(page, 'Arrange').click();
  return page.getByRole('region', { name: 'Song clip editor' });
}
async function setCursor(page: Page, n: number) {
  const input = page.getByLabel('Song cursor beat');
  await input.fill(String(n));
  await input.press('Enter');
}
async function readMaster(page: Page) {
  const pane = page.locator('.studio-exports');
  await pane.locator('summary').click();
  await pane.getByLabel('Effects tail').selectOption('0');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    pane.getByRole('button', { name: 'Render WAV', exact: true }).click(),
  ]);
  const bytes = await readFile((await download.path())!);
  expect(bytes.toString('ascii', 0, 4)).toBe('RIFF');
  return bytes;
}
function signal(wav: Buffer, from: number, hz?: number) {
  const data = wav.indexOf('data', 36) + 8,
    rate = wav.readUInt32LE(24),
    stride = wav.readUInt16LE(32);
  let energy = 0,
    re = 0,
    im = 0;
  const count = Math.floor(0.12 * rate);
  for (let i = 0; i < count; i++) {
    const sample = wav.readInt16LE(data + (Math.round(from * rate) + i) * stride) / 32768;
    energy += sample * sample;
    if (hz) {
      const phase = (2 * Math.PI * hz * i) / rate;
      re += sample * Math.cos(phase);
      im += sample * Math.sin(phase);
    }
  }
  return hz ? (Math.hypot(re, im) * 2) / count : Math.sqrt(energy / count);
}

test('edit MIDI and audio on one ruler, undo, reopen the portable song and render both sources in their actual positions', async ({
  page,
  browser,
}, info) => {
  test.setTimeout(90000);
  await page.goto('/?workspace=legacy');
  const p = makeProject(
    'Shared ruler',
    { ...FACTORY_PRESETS[0], release: 0.035, delay: 0, reverb: 0 },
    { ...emptyPhrase(), bpm: 120 },
    defaultMidiSettings(),
  );
  p.timeline.lengthBeats = 8;
  await action(page, 'Project').click();
  await page.getByLabel('Import project JSON').setInputFiles({
    name: 'start.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(p)),
  });
  await expect(page.getByRole('dialog', { name: 'Project desk' })).toBeHidden();
  const editor = await openEditor(page);
  await editor.getByRole('button', { name: 'Place clip at cursor' }).click();
  await editor.locator('summary').filter({ hasText: 'Source notes' }).click();
  await editor.getByRole('button', { name: 'Add source note' }).click();
  await expect(
    editor.getByRole('combobox', { name: 'Source note', exact: true }).locator('option:checked'),
  ).toContainText('C4');
  await editor.getByLabel('Region length').fill('2');
  await editor.getByRole('button', { name: 'Apply region edit' }).click();
  await editor.getByRole('button', { name: 'Duplicate after region' }).click();
  await expect(editor.getByLabel('Region start beat')).toHaveValue('2');
  await action(page, 'Undo Studio edit').click();
  await expect(editor.getByLabel('Selected song region').locator('option')).toHaveCount(1);
  await setCursor(page, 4);
  await editor.getByLabel('Audio file for arrangement').setInputFiles(calibrationWav());
  await expect(
    editor.getByRole('button', { name: 'Audio lane Reference', exact: true }),
  ).toBeVisible();
  await editor.getByLabel('Region start beat').fill('5');
  await editor.getByRole('button', { name: 'Apply region edit' }).click();
  await expect(editor.getByLabel('Selected song region').locator('option:checked')).toContainText(
    'beat 5',
  );
  await editor.getByRole('button', { name: 'Undo audio edit' }).click();
  await expect(editor.getByLabel('Region start beat')).toHaveValue('4');
  await editor.getByRole('button', { name: 'Redo audio edit' }).click();
  await setCursor(page, 5);
  await editor.locator('summary').filter({ hasText: 'Song locators' }).click();
  await editor.getByLabel('New locator name').fill('Break');
  await editor.getByRole('button', { name: 'Add locator', exact: true }).click();
  await setCursor(page, 1);
  await editor.getByRole('button', { name: 'Go to locator', exact: true }).click();
  await expect(editor.getByLabel('Song cursor beat')).toHaveValue('5');
  await editor.getByRole('button', { name: 'Play from cursor' }).click();
  await expect(action(page, 'Stop studio')).toBeEnabled();
  await action(page, 'Stop studio').click();
  await action(page, 'Project').click();
  const [bundle] = await Promise.all([
    page.waitForEvent('download'),
    action(page, 'Export project bundle').click(),
  ]);
  const bytes = await readFile((await bundle.path())!);
  const files = unzipSync(bytes),
    doc = JSON.parse(Buffer.from(files['project.json']).toString());
  expect(doc.studio.tracks[0].regions[0]).toMatchObject({ startBeat: 0, lengthBeats: 2 });
  expect(doc.timeline.tracks[0].sections[0].startBeat).toBeCloseTo(5);
  expect(files['audio/' + doc.timeline.assets[0].id + '.wav']).toBeDefined();
  const context = await browser.newContext({
    baseURL: info.project.use.baseURL,
    viewport: { width: 390, height: 844 },
  });
  try {
    const second = await context.newPage();
    await second.goto('/?workspace=legacy');
    await action(second, 'Project').click();
    await second.getByLabel('Import portable project bundle').setInputFiles({
      name: 'song.chromaforge',
      mimeType: 'application/octet-stream',
      buffer: bytes,
    });
    await expect(second.getByRole('dialog', { name: 'Project desk' })).toBeHidden();
    const fresh = await openEditor(second);
    await expect(fresh.getByLabel('Selected song region').locator('option')).toHaveCount(2);
    expect(await fresh.evaluate((el) => el.scrollWidth <= el.clientWidth + 2)).toBe(true);
    const mix = await readMaster(second);
    expect(signal(mix, 0.13)).toBeGreaterThan(0.001);
    expect(signal(mix, 2.15, 997)).toBeLessThan(0.004);
    expect(signal(mix, 2.62, 997)).toBeGreaterThan(0.04);
  } finally {
    await context.close();
  }
});

test('the populated song editor fits phones, tablets, laptops and wide displays', async ({
  page,
}) => {
  await page.goto('/?workspace=legacy');
  await action(page, 'Studio').click();
  await action(page, 'Load demo').click();
  await action(page, 'Arrange').click();
  const panel = page.getByRole('region', { name: 'Song clip editor' });
  await expect(panel.getByRole('combobox', { name: 'Selected song region' })).toBeVisible();
  for (const width of [320, 360, 390, 540, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 850 });
    await expect
      .poll(
        () =>
          panel.evaluate((e) =>
            Math.max(
              e.scrollWidth - e.clientWidth,
              document.documentElement.scrollWidth - document.documentElement.clientWidth,
            ),
          ),
        { message: 'Song editor overflow at ' + width + ' CSS pixels' },
      )
      .toBeLessThanOrEqual(1);
  }
});

test('the Glasshouse arrangement keeps every masthead control onscreen around the compact breakpoint', async ({
  page,
}) => {
  // Keep the release soundcheck's actual project, preset and track labels without bundling its recordings.
  const patch = { ...FACTORY_PRESETS[0], name: 'Glasshouse · struck bells' },
    studio = emptyStudio();
  const ids = ['Kiln Bells · lead', 'Pulse bass', 'Wide suspended keys', 'Broken kick and hats'];
  studio.tracks = ids.map((name, i) => newTrack(i === 3 ? 'drums' : 'synth', name, patch));
  const song = makeProject(
    'Glasshouse at Dusk',
    patch,
    { ...emptyPhrase(), bpm: 132 },
    defaultMidiSettings(),
    undefined,
    studio,
  );
  await page.goto('/?workspace=legacy');
  await action(page, 'Project').click();
  await page.getByLabel('Import project JSON').setInputFiles({
    name: 'Glasshouse-at-Dusk.chromaforge.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(song)),
  });
  await expect(page.getByRole('dialog', { name: 'Project desk' })).toBeHidden();
  const editor = await openEditor(page);
  await expect(
    editor.getByRole('button', { name: 'MIDI lane Kiln Bells · lead', exact: true }),
  ).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  for (const [width, height] of [
    [568, 320],
    [720, 360],
    [721, 360],
    [740, 360],
    [759, 360],
    [780, 360],
    [781, 360],
    [800, 360],
    [880, 360],
    [881, 360],
    [900, 360],
    [959, 360],
    [960, 360],
    [961, 360],
    [1050, 360],
    [1051, 360],
    [740, 900],
    [1024, 768],
  ]) {
    await page.setViewportSize({ width, height });
    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const viewport = document.documentElement.clientWidth;
            const controls = Array.from(
              document.querySelectorAll<HTMLButtonElement>('header.mast button'),
            );
            return {
              width: document.documentElement.scrollWidth,
              clipped: controls
                .filter((el) => {
                  const r = el.getBoundingClientRect();
                  return (
                    !r.width ||
                    r.right + window.scrollX > viewport + 0.5 ||
                    r.left + window.scrollX < -0.5
                  );
                })
                .map((el) => el.innerText),
              controls: controls.length,
            };
          }),
        { message: 'Masthead bounds at ' + width + ' × ' + height },
      )
      .toEqual({ width, clipped: [], controls: 6 });
  }
  await page.setViewportSize({ width: 740, height: 360 });
  await action(page, 'Learn').click();
  await expect(page.getByRole('dialog', { name: 'Learn CHROMAFORGE' })).toBeVisible();
});

test('maximum-length song and device labels fit the active controls and saved project desk', async ({
  page,
}) => {
  const long = 'W'.repeat(96),
    device = 'Test USB MIDI keyboard ' + long.repeat(2);
  await installSimulatedInput(page, device);
  const patch = { ...FACTORY_PRESETS[0], name: long },
    studio = emptyStudio();
  studio.scenes[0].name = long;
  studio.tracks = [newTrack('synth', long, patch)];
  const project = makeProject(
    long,
    patch,
    { ...emptyPhrase(), bpm: 132 },
    defaultMidiSettings(),
    undefined,
    studio,
  );
  await page.goto('/?workspace=legacy');
  await action(page, 'Project').click();
  await page
    .getByLabel('Import project JSON')
    .setInputFiles({
      name: 'wide.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(project)),
    });
  await expect(page.getByRole('dialog', { name: 'Project desk' })).toBeHidden();
  await openEditor(page);
  await action(page, 'Connect MIDI').click();
  await page
    .getByRole('dialog', { name: 'MIDI connections' })
    .getByRole('button', { name: 'Close dialog' })
    .click();
  await action(page, 'Start audio').click();
  await page.evaluate(() => window.chromaforgeTestMidi.message([0xb0, 1, 63]));
  await expect(page.getByRole('button', { name: device, exact: true })).toBeAttached();
  await page.evaluate(() => document.fonts.ready);
  for (const [width, height] of [
    [280, 360],
    [299, 360],
    [320, 568],
    [541, 800],
    [721, 360],
    [740, 360],
    [781, 800],
    [900, 800],
    [1050, 360],
    [1051, 800],
    [1200, 800],
  ]) {
    await page.setViewportSize({ width, height });
    const off = await page.evaluate(() => {
      const vw = document.documentElement.clientWidth;
      return [
        ...document.querySelectorAll<HTMLElement>(
          '.mast button,.command-bar button,.studio-toolbar button,.studio-toolbar select',
        ),
      ]
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && (r.left + scrollX < -0.5 || r.right + scrollX > vw + 0.5);
        })
        .map((el) => el.getAttribute('aria-label') || el.innerText);
    });
    expect(off, 'Active controls at ' + width + '×' + height).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
  await page.setViewportSize({ width: 280, height: 640 });
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const desk = page.getByRole('dialog', { name: 'Project desk' });
  await desk.getByRole('button', { name: 'Save project' }).click();
  await expect(desk.locator('.session-row').filter({ hasText: long }).first()).toBeVisible();
  await desk.locator('summary').filter({ hasText: 'Live WAV recording settings' }).click();
  await desk.getByLabel('Recording precision').selectOption('pcm24');
  expect(await desk.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
});

test('an audio-only song can play and export before a MIDI scene exists', async ({ page }) => {
  await page.goto('/?workspace=legacy');
  const editor = await openEditor(page);
  await editor.getByLabel('Audio file for arrangement').setInputFiles(calibrationWav());
  await expect(
    editor.getByRole('button', { name: 'Audio lane Reference', exact: true }),
  ).toBeVisible();
  await action(page, 'Play arrangement').click();
  await expect(action(page, 'Stop studio')).toBeEnabled();
  await action(page, 'Stop studio').click();
  expect(signal(await readMaster(page), 0.12, 997)).toBeGreaterThan(0.04);
});

test('the replayable shared-ruler lesson advances on five completed musical actions', async ({
  page,
}) => {
  await page.goto('/?workspace=legacy');
  await action(page, 'Learn').click();
  const lib = page.getByRole('dialog', { name: 'Learn CHROMAFORGE' });
  await lib
    .getByRole('button', { name: 'Start lesson: Arrange MIDI and audio together', exact: true })
    .click();
  const coach = page.getByRole('region', { name: 'Lesson coach' });
  await coach.getByRole('button', { name: 'Show Arrange', exact: true }).click();
  const editor = page.getByRole('region', { name: 'Song clip editor' });
  await editor.getByRole('button', { name: 'Place clip at cursor' }).click();
  await expect(coach.getByRole('heading', { name: 'Write your first note' })).toBeVisible();
  await editor.locator('summary').filter({ hasText: 'Source notes' }).click();
  await editor.getByRole('button', { name: 'Add source note' }).click();
  await expect(coach.getByRole('heading', { name: 'Put a recording beside it' })).toBeVisible();
  await setCursor(page, 2);
  await editor.getByLabel('Audio file for arrangement').setInputFiles(calibrationWav());
  await expect(coach.getByRole('heading', { name: 'Hear the two parts' })).toBeVisible();
  await setCursor(page, 0);
  await editor.getByRole('button', { name: 'Play from cursor' }).click();
  await expect(coach.getByRole('heading', { name: 'Download your stereo mix' })).toBeVisible();
  await action(page, 'Stop studio').click();
  await readMaster(page);
  await page
    .getByRole('dialog', { name: 'Your WAV recording' })
    .getByRole('button', { name: 'Close dialog' })
    .click();
  await expect(coach).toContainText('5 of 5 steps practiced.');
});

test('a pasted phrase can have its own melody and be dragged independently on the grid', async ({
  page,
}) => {
  await page.goto('/?workspace=legacy');
  const editor = await openEditor(page);
  await editor.getByRole('button', { name: 'Place clip at cursor' }).click();
  const notes = editor.locator('summary').filter({ hasText: 'Source notes' });
  await notes.click();
  await editor.getByRole('button', { name: 'Add source note' }).click();
  await editor.getByRole('button', { name: 'Duplicate after region' }).click();
  await editor.getByRole('button', { name: 'Make source independent' }).click();
  await notes.click();
  const source = editor.getByRole('combobox', { name: 'Source note', exact: true });
  await source.selectOption({ label: 'C4 · beat 0' });
  await editor.getByLabel('Note number').fill('72');
  await editor.getByRole('button', { name: 'Apply note edit' }).click();
  await expect(source.locator('option:checked')).toHaveText('C5 · beat 0');
  const grid = editor.getByRole('button', { name: 'MIDI lane MIDI 1', exact: true });
  await grid.scrollIntoViewIfNeeded();
  const bounds = (await grid.boundingBox())!;
  const column = (beat: number) => bounds.x + (bounds.width * beat) / 16;
  await page.mouse.move(column(5), bounds.y + 20);
  await page.mouse.down();
  await page.mouse.move(column(9), bounds.y + 20, { steps: 5 });
  await page.mouse.up();
  await expect(editor.getByLabel('Region start beat')).toHaveValue('8');
  const picker = editor.getByRole('combobox', { name: 'Selected song region' });
  await picker.selectOption({ index: 0 });
  await notes.click();
  await expect(source.locator('option')).toHaveText(['New note', 'C4 · beat 0']);
});

test('ruler selects all-track time by dragging either way and by keyboard at phone width', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/?workspace=legacy');
  await action(page, 'Studio').click();
  await action(page, 'Arrange').click();
  const editor = page.getByRole('region', { name: 'Song clip editor' });
  const ruler = editor.getByRole('button', {
    name: 'Set song cursor on ruler',
  });
  await ruler.scrollIntoViewIfNeeded();
  const rect = await ruler.boundingBox();
  expect(rect).not.toBeNull();
  const { x, y, width, height } = rect!;
  await page.mouse.move(x + width * 0.625, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + width * 0.25, y + height / 2, { steps: 4 });
  await page.mouse.up();
  await expect(editor.getByLabel('Song range start beat')).toHaveValue('4');
  await expect(editor.getByLabel('Song range end beat')).toHaveValue('10');

  await ruler.focus();
  await ruler.press('ArrowRight');
  await ruler.press('Shift+ArrowRight');
  await ruler.press('Shift+ArrowRight');
  await expect(editor.getByLabel('Song cursor beat')).toHaveValue('1');
  await expect(editor.getByLabel('Song range start beat')).toHaveValue('1');
  await expect(editor.getByLabel('Song range end beat')).toHaveValue('3');
  await editor.getByLabel('Song range end beat').fill('0.5');
  await expect(
    editor.getByRole('button', { name: 'Insert silence', exact: true }),
  ).toBeDisabled();
  await editor.getByRole('button', { name: 'Place clip at cursor' }).click();
  const previous = editor.getByRole('button', { name: 'Previous edit', exact: true });
  const next = editor.getByRole('button', { name: 'Next edit', exact: true });
  await expect(previous).toBeDisabled();
  await next.click();
  await expect(editor.getByLabel('Song cursor beat')).toHaveValue('5');
  await expect(next).toBeDisabled();
  await ruler.focus();
  await ruler.press('Control+ArrowLeft');
  await expect(editor.getByLabel('Song cursor beat')).toHaveValue('1');
  await expect(previous).toBeDisabled();
});
