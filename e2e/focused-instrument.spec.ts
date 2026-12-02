import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { FACTORY_PRESETS, makeProject, parseProject } from '../src/model';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyStudio, newTrack } from '../src/studio/model';
import { readWavLayout } from '../src/audio/wavInfo';
import { readFile as readMidi } from '../tests/read-midi';

const shelf = (page: Page) => page.getByRole('dialog', { name: 'Your sketches', exact: true });
const output = (page: Page) => page.locator('#focus-export');
const coach = (page: Page) => page.getByRole('region', { name: 'Lesson coach' });
const lessonLibrary = (page: Page) => page.getByRole('dialog', { name: 'Learn CHROMAFORGE' });

function legacyProject() {
  const studio = emptyStudio();
  studio.tracks = [newTrack('synth', 'Existing lead', FACTORY_PRESETS[1])];
  return makeProject('Existing song to keep', FACTORY_PRESETS[1], emptyPhrase(),
    defaultMidiSettings(), undefined, studio);
}

async function seedLegacy(page: Page, project = legacyProject()) {
  const draftId = JSON.stringify(['legacy-kept', 'legacy-writer']);
  const records = {
    'chromaforge.last-session': 'legacy-kept',
    'chromaforge.session.v1.legacy-kept': JSON.stringify({ time: 1, project }),
    ['chromaforge.draft.v1.' + draftId]: JSON.stringify({
      entry: { key: draftId, sessionId: 'legacy-kept', name: project.name,
        time: 2, revision: 'legacy-revision', backend: 'local' },
      json: JSON.stringify(project),
    }),
  };
  await page.addInitScript((values) => {
    // Seed once. A reload must inspect what the application actually preserved.
    if (sessionStorage.getItem('focused-e2e-seeded')) return;
    sessionStorage.setItem('focused-e2e-seeded', '1');
    sessionStorage.setItem('chromaforge.draft-session.v1', 'legacy-kept');
    for (const [key, value] of Object.entries(values)) localStorage.setItem(key, value);
  }, records);
  return project;
}

async function legacyState(page: Page) {
  return page.evaluate(() => ({
    local: Object.fromEntries(Object.keys(localStorage).filter(key =>
      key === 'chromaforge.last-session' || key.startsWith('chromaforge.session.v1.') ||
      key.startsWith('chromaforge.draft.v1.')).sort().map(key => [key, localStorage.getItem(key)])),
    draftSelection: sessionStorage.getItem('chromaforge.draft-session.v1'),
  }));
}

async function downloadSketch(page: Page, parent: Locator = output(page)) {
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    parent.getByRole('button', { name: 'Export sketch', exact: true }).click(),
  ]);
  expect(file.suggestedFilename()).toMatch(/\.json$/);
  const path = await file.path();
  expect(path).not.toBeNull();
  return { path: path!, project: parseProject(await readFile(path!, 'utf8')) };
}

async function exportSketch(page: Page, parent: Locator = output(page)) {
  return (await downloadSketch(page, parent)).project;
}

async function reloadWithEdits(page: Page) {
  const accept = async (dialog: import('@playwright/test').Dialog) => {
    expect(dialog.type()).toBe('beforeunload');
    await dialog.accept();
  };
  page.on('dialog', accept);
  try { await page.reload(); }
  finally { page.off('dialog', accept); }
}

async function playNote(page: Page) {
  await page.keyboard.down('a');
  await expect(page.getByRole('button', { name: 'Play C3', exact: true })).toHaveClass(/lit/);
  await page.keyboard.up('a');
}

async function recordPhrase(page: Page) {
  const looper = page.getByRole('region', { name: 'Phrase looper', exact: true });
  await looper.getByRole('combobox', { name: 'Loop length' }).selectOption('1');
  await looper.getByRole('button', { name: 'Record', exact: true }).click();
  await expect(looper.locator('.cf-loop-state')).toHaveText('Recording');
  await playNote(page);
  await looper.getByRole('button', { name: 'Stop phrase', exact: true }).click();
  await expect(looper.getByRole('img', { name: /Phrase piano roll, 1 recorded note,/ })).toBeVisible();
  return looper;
}

test('the default workspace exposes the focused journey and an explicit legacy entrance', async ({ page }) => {
  await page.goto('/');
  const workflow = page.getByRole('navigation', { name: 'Instrument workflow' });
  await expect(workflow.getByRole('link')).toHaveCount(3);
  expect(await workflow.getByRole('link').evaluateAll(links => links.map(link => link.getAttribute('href'))))
    .toEqual(['#focus-play', '#focus-capture', '#focus-export']);
  await expect(page.getByRole('heading', { name: 'Find your sound.', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Keep the good part.', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Take it from here.', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Studio', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Timeline', exact: true })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Multitrack studio' })).toHaveCount(0);
  await expect(output(page).getByRole('button', { name: 'Render phrase WAV' })).toBeDisabled();
  await expect(output(page).getByRole('button', { name: 'Export MIDI', exact: true })).toBeDisabled();
  const link = page.getByRole('link', { name: 'Legacy workspace', exact: true });
  await expect(link).toBeVisible();
  expect(new URL((await link.getAttribute('href'))!, page.url()).searchParams.get('workspace')).toBe('legacy');
  await page.setViewportSize({ width: 360, height: 800 });
  await expect(workflow).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start audio', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test('a recalled phrase exports valid MIDI and reloads as an isolated sketch without changing legacy work', async ({ page }) => {
  await seedLegacy(page);
  await page.goto('/');
  const before = await legacyState(page);
  await expect(page.getByRole('textbox', { name: 'Sketch name', exact: true })).toHaveValue('Untitled sketch');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Audio ready', exact: true })).toBeVisible();
  await page.getByRole('spinbutton', { name: 'Tempo in BPM', exact: true }).fill('143');
  await page.getByRole('spinbutton', { name: 'Tempo in BPM', exact: true }).press('Tab');
  await page.getByRole('button', { name: 'Browse sounds', exact: true }).click();
  const sounds = page.getByRole('dialog', { name: 'Find a sound', exact: true });
  await sounds.getByRole('button', { name: 'All sounds', exact: true }).click();
  await sounds.getByRole('searchbox', { name: 'Find a sound', exact: true }).fill('Glass Orchard');
  await sounds.getByRole('button', { name: 'Load Glass Orchard', exact: true }).click();
  await sounds.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await playNote(page);
  await page.getByRole('button', { name: 'Capture last take', exact: true }).click();
  const capture = page.getByRole('dialog', { name: 'Capture last take', exact: true });
  await capture.getByRole('combobox', { name: 'Capture length' }).selectOption('1');
  await capture.getByRole('button', { name: 'Open captured take', exact: true }).click();
  await expect(capture).toHaveCount(0);
  await expect(page.getByRole('img', { name: /Phrase piano roll, 1 recorded note,/ })).toBeVisible();
  await page.getByRole('textbox', { name: 'Sketch name', exact: true }).fill('Focused phrase');
  await page.getByRole('button', { name: 'Save sketch', exact: true }).click();
  await expect(page.getByText('Saved on this device', { exact: true })).toBeVisible();

  const original = await exportSketch(page);
  expect(original.name).toBe('Focused phrase');
  expect(original.patch.name).toBe('Glass Orchard');
  expect(original.phrase.bpm).toBe(143);
  expect(original.phrase.bars).toBe(1);
  expect(original.studio.tracks).toEqual([]);
  expect(original.timeline.tracks).toEqual([]);
  expect(original.phrase.layers.flatMap(layer => layer.events)
    .filter(item => item.event.type === 'noteOn').map(item => item.event.type === 'noteOn' && item.event.note)).toEqual([48]);

  const [midiFile] = await Promise.all([
    page.waitForEvent('download'),
    output(page).getByRole('button', { name: 'Export MIDI', exact: true }).click(),
  ]);
  expect(midiFile.suggestedFilename()).toBe('Focused-phrase-143bpm.mid');
  const midi = readMidi(await readFile((await midiFile.path())!));
  const messages = midi.tracks.flat();
  const note = messages.find(event => (event.status & 0xf0) === 0x90 && event.bytes[0] === 48 && event.bytes[1] > 0);
  const released = messages.find(event => (event.status & 0xf0) === 0x80 && event.bytes[0] === 48);
  expect(note).toBeDefined();
  expect(released).toBeDefined();
  expect(released!.tick).toBeGreaterThan(note!.tick);
  const tempo = messages.find(event => event.meta === 0x51)!;
  expect(tempo).toBeDefined();
  expect((tempo.bytes[0] << 16) | (tempo.bytes[1] << 8) | tempo.bytes[2]).toBe(Math.round(60000000 / 143));
  expect(await legacyState(page)).toEqual(before);

  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Sketch name', exact: true })).toHaveValue('Focused phrase');
  expect(await exportSketch(page)).toEqual(original);
  expect(await legacyState(page)).toEqual(before);
});

test('an unfinished sketch survives reload and restoring it keeps a durable copy until saved', async ({ page }) => {
  await seedLegacy(page);
  await page.goto('/');
  const beforeLegacy = await legacyState(page);
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await recordPhrase(page);
  const name = page.getByRole('textbox', { name: 'Sketch name', exact: true });
  await name.fill('Named sketch');
  await page.getByRole('button', { name: 'Save sketch', exact: true }).click();
  await expect(page.getByText('Saved on this device', { exact: true })).toBeVisible();
  const saved = await exportSketch(page);

  // Clearing the editable name is a normal intermediate state, not a malformed
  // project that may tear down the playing instrument.
  await name.fill('');
  await expect(page.getByRole('button', { name: 'Save sketch', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Audio ready', exact: true })).toBeVisible();
  await name.fill('Unfinished phrase');
  await page.getByRole('button', { name: 'Octave up', exact: true }).click();
  await page.getByRole('spinbutton', { name: 'Tempo in BPM', exact: true }).fill('174');
  await page.getByRole('spinbutton', { name: 'Tempo in BPM', exact: true }).press('Enter');
  await expect(page.getByText('Recovery draft saved · save your sketch to keep it', { exact: true })).toBeVisible();
  const unfinished = await exportSketch(page);
  expect(unfinished.controller.octave).toBe(saved.controller.octave + 1);
  expect(unfinished.phrase.bpm).toBe(174);
  expect(unfinished.phrase.layers).toEqual(saved.phrase.layers);

  await reloadWithEdits(page);
  await expect(name).toHaveValue('Named sketch');
  const recovery = page.getByRole('complementary', { name: 'Recover sketch', exact: true });
  await expect(recovery).toContainText('Unfinished phrase');
  expect(await exportSketch(page)).toEqual(saved);
  await recovery.getByRole('button', { name: 'Restore draft', exact: true }).click();
  await expect(name).toHaveValue('Unfinished phrase');
  // Reload immediately, without waiting for the next debounced draft write.
  // Restore must not remove the only durable copy during this transition.
  await reloadWithEdits(page);
  await expect(name).toHaveValue('Named sketch');
  await expect(recovery).toContainText('Unfinished phrase');
  await recovery.getByRole('button', { name: 'Restore draft', exact: true }).click();
  await expect(name).toHaveValue('Unfinished phrase');
  expect(await exportSketch(page)).toEqual(unfinished);
  await page.getByRole('button', { name: 'Save sketch', exact: true }).click();
  await expect(page.getByText('Saved on this device', { exact: true })).toBeVisible();
  await page.reload();
  await expect(name).toHaveValue('Unfinished phrase');
  await expect(recovery).toHaveCount(0);
  expect(await exportSketch(page)).toEqual(unfinished);
  expect(await legacyState(page)).toEqual(beforeLegacy);
});

test('a downloaded sketch reimports completely and Save and open preserves the edited predecessor', async ({ page }) => {
  await seedLegacy(page);
  await page.goto('/');
  const beforeLegacy = await legacyState(page);
  const phrase = emptyPhrase();
  phrase.bars = 1;
  phrase.bpm = 137;
  phrase.layers = [{ id: 'portable-layer', events: [
    { beat: .25, event: { source: 'keys', type: 'noteOn', id: 'one', note: 60, velocity: .8 } },
    { beat: 1.25, event: { source: 'keys', type: 'noteOff', id: 'one', note: 60 } },
  ] }];
  const portable = makeProject('Portable phrase', FACTORY_PRESETS[1], phrase, defaultMidiSettings());
  await page.getByRole('button', { name: 'Sketches', exact: true }).click();
  await shelf(page).getByLabel('Import sketch file').setInputFiles({
    name: 'portable-sketch.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(portable)),
  });
  await expect(shelf(page)).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Sketch name', exact: true })).toHaveValue(portable.name);
  await expect(page.getByRole('img', { name: /Phrase piano roll, 1 recorded note,/ })).toBeVisible();
  await page.getByRole('button', { name: 'Save sketch', exact: true }).click();
  await expect(page.getByText('Saved on this device', { exact: true })).toBeVisible();
  const file = await downloadSketch(page);
  expect(file.project).toEqual(portable);

  await page.getByRole('textbox', { name: 'Sketch name', exact: true }).fill('Portable with edits');
  await page.getByRole('slider', { name: 'Heat', exact: true }).press('ArrowRight');
  const edited = await exportSketch(page);
  expect(edited.patch.heat).not.toBe(portable.patch.heat);
  await page.getByRole('button', { name: 'Sketches', exact: true }).click();
  await shelf(page).getByLabel('Import sketch file').setInputFiles(file.path);
  const replacement = shelf(page).getByRole('group', { name: 'Unsaved sketch changes', exact: true });
  await expect(replacement).toContainText('Portable phrase');
  await replacement.getByRole('button', { name: 'Keep editing', exact: true }).click();
  expect(await exportSketch(page, shelf(page))).toEqual(edited);
  await shelf(page).getByLabel('Import sketch file').setInputFiles(file.path);
  await replacement.getByRole('button', { name: 'Save and open', exact: true }).click();
  await expect(shelf(page)).toHaveCount(0);
  expect(await exportSketch(page)).toEqual(portable);
  await page.getByRole('button', { name: 'Save sketch', exact: true }).click();
  await expect(page.getByText('Saved on this device', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Sketches', exact: true }).click();
  await expect(shelf(page).getByRole('button', { name: /^Portable phrase / })).toBeVisible();
  await shelf(page).getByRole('button', { name: /^Portable with edits / }).click();
  await expect(shelf(page)).toHaveCount(0);
  expect(await exportSketch(page)).toEqual(edited);
  expect(await legacyState(page)).toEqual(beforeLegacy);
});

test('three focused lessons follow real playing, saving and file handoff while retaining legacy progress', async ({ page }) => {
  const oldRun = { position: 1, marks: ['practiced', null], learned: [true, false] };
  await page.addInitScript((run) => {
    if (localStorage.getItem('chromaforge.learning.v1')) return;
    localStorage.setItem('chromaforge.learning.v1', JSON.stringify({
      version: 1, dismissed: true, active: 'timeline-record', path: 'takes',
      runs: { 'timeline-record': run },
    }));
  }, oldRun);
  await page.goto('/');
  await expect(coach(page)).toHaveCount(0);
  const learn = page.getByRole('button', { name: 'Learn', exact: true });
  await learn.click();
  await expect(lessonLibrary(page).getByRole('button', { name: /^(Start|Resume|Replay) lesson:/ })).toHaveCount(3);
  await expect(lessonLibrary(page).getByRole('button', { name: 'Studio', exact: true })).toHaveCount(0);
  await expect(lessonLibrary(page).getByRole('button', { name: 'Timeline', exact: true })).toHaveCount(0);
  await expect(lessonLibrary(page).getByRole('combobox', { name: 'Learning path' })).toHaveCount(0);
  await lessonLibrary(page).getByRole('button', { name: 'Start lesson: Play your first note', exact: true }).click();
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await expect(coach(page).getByRole('heading', { name: 'Play one note' })).toBeVisible();
  await playNote(page);
  await expect(coach(page).getByRole('heading', { name: 'Lesson complete' })).toBeVisible();
  await coach(page).getByRole('button', { name: 'Return to instrument', exact: true }).click();
  await expect(learn).toBeFocused();
  await learn.click();
  await lessonLibrary(page).getByRole('button', { name: 'Start lesson: Record a phrase', exact: true }).click();
  const looper = await recordPhrase(page);
  await expect(coach(page).getByRole('heading', { name: 'Hear the loop' })).toBeVisible();
  await looper.getByRole('button', { name: 'Play phrase', exact: true }).click();
  await expect(coach(page)).toContainText('2 of 2 steps practiced.');
  await looper.getByRole('button', { name: 'Stop phrase', exact: true }).click();
  await coach(page).getByRole('button', { name: 'Next lesson · Keep and export your idea', exact: true }).click();
  await coach(page).getByRole('button', { name: 'Show Sketches', exact: true }).click();
  await shelf(page).getByRole('textbox', { name: 'Sketch name', exact: true }).fill('Lesson handoff');
  await shelf(page).getByRole('button', { name: 'Save sketch', exact: true }).click();
  await expect(shelf(page).getByRole('button', { name: /^Lesson handoff/ })).toBeVisible();
  await shelf(page).getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(coach(page).getByRole('heading', { name: 'Render the sound', exact: true })).toBeVisible();
  await output(page).getByRole('button', { name: 'Render phrase WAV', exact: true }).click();
  const receipt = page.getByRole('dialog', { name: 'Your WAV recording', exact: true });
  const [wavFile] = await Promise.all([
    page.waitForEvent('download'),
    receipt.getByRole('link', { name: 'Download WAV', exact: true }).click(),
  ]);
  const bytes = await readFile((await wavFile.path())!);
  const layout = await readWavLayout(new Blob([new Uint8Array(bytes)]));
  expect(layout).toMatchObject({ format: 1, bits: 24, channels: 2, rate: 44100 });
  expect(layout!.seconds).toBeCloseTo(6, 4); // One 120 BPM bar and the four-second export tail.
  let peak = 0;
  for (let at = layout!.dataOffset; at < layout!.dataOffset + layout!.dataSize; at += 3)
    peak = Math.max(peak, Math.abs(bytes.readIntLE(at, 3)) / 8388608);
  expect(peak).toBeGreaterThan(1 / 32768);
  await receipt.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(coach(page).getByRole('heading', { name: 'Take the editable notes', exact: true })).toBeVisible();
  const [midi] = await Promise.all([
    page.waitForEvent('download'), output(page).getByRole('button', { name: 'Export MIDI', exact: true }).click(),
  ]);
  readMidi(await readFile((await midi.path())!));
  await coach(page).getByRole('button', { name: 'Show Sketches', exact: true }).click();
  await exportSketch(page, shelf(page));
  await shelf(page).getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(coach(page)).toContainText('4 of 4 steps practiced.');
  await expect.poll(() => page.evaluate(() =>
    JSON.parse(localStorage.getItem('chromaforge.learning.v1')!).runs['focused-handoff']?.learned))
    .toEqual([true, true, true, true]);
  const progress = await page.evaluate(() => JSON.parse(localStorage.getItem('chromaforge.learning.v1')!));
  expect(progress.runs['timeline-record']).toEqual(oldRun);
  expect(progress.runs['focused-handoff'].learned).toEqual([true, true, true, true]);
  await page.reload();
  await learn.click();
  await expect(lessonLibrary(page)).toContainText('3 of 3 lessons practiced');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('chromaforge.learning.v1')!).runs['timeline-record']))
    .toEqual(oldRun);
});

test('a legacy song is rejected without changing the sketch and remains available through the explicit legacy link', async ({ page }) => {
  const oldProject = await seedLegacy(page);
  await page.goto('/');
  const beforeLegacy = await legacyState(page);
  await page.getByRole('textbox', { name: 'Sketch name', exact: true }).fill('Keep my sketch');
  await page.getByRole('button', { name: 'Save sketch', exact: true }).click();
  await expect(page.getByText('Saved on this device', { exact: true })).toBeVisible();
  const before = await exportSketch(page);
  await page.getByRole('button', { name: 'Sketches', exact: true }).click();
  await shelf(page).getByLabel('Import sketch file').setInputFiles({
    name: 'existing-song.chromaforge.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(oldProject)),
  });
  await expect(shelf(page).getByRole('alert')).toContainText('Open it in the legacy workspace');
  await expect(shelf(page)).toBeVisible();
  await expect(shelf(page).getByRole('textbox', { name: 'Sketch name', exact: true })).toHaveValue('Keep my sketch');
  expect(await exportSketch(page, shelf(page))).toEqual(before);
  expect(await legacyState(page)).toEqual(beforeLegacy);
  await shelf(page).getByRole('button', { name: 'Close dialog', exact: true }).click();
  await page.getByRole('link', { name: 'Legacy workspace', exact: true }).click();
  await expect(page).toHaveURL(/\?workspace=legacy$/);
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const legacyDesk = page.getByRole('dialog', { name: 'Project desk', exact: true });
  await expect(legacyDesk.getByLabel('Session name')).toHaveValue(oldProject.name);
});
