import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { FACTORY_PRESETS, makeProject } from '../src/model';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyStudio, newTrack } from '../src/studio/model';
import { defaultClipFollow, defaultClipLaunch } from '../src/studio/clipLaunch';
import { readMidi } from '../src/composer/midiImport';

function project(follow = false) {
  const studio = emptyStudio(), track = newTrack('synth', 'Launch keys', FACTORY_PRESETS[0]);
  track.id = 'keys';
  studio.scenes = [{ id: 'a', name: 'First', bars: 1 }, { id: 'b', name: 'Reply', bars: 1 }];
  for (const [id, note] of [['a', 60], ['b', 64]] as const)
    track.clips[id] = { kind: 'synth', phrase: { ...emptyPhrase(), bars: 1, layers: [{ id: 'part', events: [
      { beat: 0, event: { type: 'noteOn', note, velocity: .85, source: 'part', id } },
      { beat: 3.5, event: { type: 'noteOff', note, source: 'part', id } },
    ] }] } };
  if (follow) {
    track.clips.a.launch = { ...defaultClipLaunch, follow: { ...defaultClipFollow, afterBeats: 1 } };
    track.clips.b.launch = { ...defaultClipLaunch, legato: true, follow: { ...defaultClipFollow, action: 'stop', afterBeats: 1 } };
  }
  studio.tracks = [track];
  return makeProject('Launch controls', FACTORY_PRESETS[0], { ...emptyPhrase(), bpm: 240 }, defaultMidiSettings(), undefined, studio);
}

test('pointer and keyboard gates release, toggle stops, and launch controls survive a named save and reload', async ({ page }) => {
  await page.addInitScript(p => {
    if (localStorage.getItem('chromaforge.last-session')) return;
    localStorage.setItem('chromaforge.last-session', 'launch-controls');
    localStorage.setItem('chromaforge.session.v1.launch-controls', JSON.stringify({ time: Date.now(), project: p }));
  }, project());
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  const studio = page.getByRole('region', { name: 'Multitrack studio' });
  await studio.getByRole('button', { name: 'Edit Launch keys in First', exact: true }).click();
  const settings = studio.locator('.studio-clip .clip-launch-preferences');
  const openSettings = async () => {
    // A different source remounts its settings panel with <details> closed.
    if (await settings.getAttribute('open') === null) await settings.locator('summary').click();
  };
  await openSettings();
  await settings.getByRole('combobox', { name: 'Launch mode', exact: true }).selectOption('gate');
  await settings.getByRole('combobox', { name: 'Launch grid', exact: true }).selectOption('0');
  await settings.getByLabel('Legato:', { exact: false }).check();
  const gate = studio.getByRole('button', { name: 'Launch Launch keys in First', exact: true });
  await gate.scrollIntoViewIfNeeded();
  const box = (await gate.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(gate.locator('..')).toHaveClass(/is-playing/);
  await page.mouse.up();
  await expect(gate.locator('..')).not.toHaveClass(/is-playing/);
  await gate.focus();
  await page.keyboard.down('Space');
  await expect(gate.locator('..')).toHaveClass(/is-playing/);
  await page.keyboard.up('Space');
  await expect(gate.locator('..')).not.toHaveClass(/is-playing/);
  // Losing focus while held must release even if no key-up reaches the button.
  await gate.focus(); await page.keyboard.down('Enter');
  await expect(gate.locator('..')).toHaveClass(/is-playing/);
  await page.keyboard.press('Tab');
  await expect(gate.locator('..')).not.toHaveClass(/is-playing/);
  await page.keyboard.up('Enter');
  await studio.getByRole('button', { name: 'Stop studio', exact: true }).click();
  await studio.getByRole('button', { name: 'Edit Launch keys in Reply', exact: true }).click();
  await openSettings();
  await settings.getByRole('combobox', { name: 'Launch mode', exact: true }).selectOption('toggle');
  await settings.getByRole('combobox', { name: 'Launch grid', exact: true }).selectOption('1');
  const toggle = studio.getByRole('button', { name: 'Launch Launch keys in Reply', exact: true });
  await toggle.click(); await expect(toggle.locator('..')).toHaveClass(/is-playing/);
  await toggle.click(); await expect(toggle.locator('..')).not.toHaveClass(/is-playing/);
  await studio.getByRole('button', { name: 'Stop studio', exact: true }).click();
  await studio.getByRole('button', { name: 'Edit Launch keys in First', exact: true }).click();
  await openSettings();
  await settings.getByLabel('Follow actions', { exact: true }).check();
  await settings.getByLabel('After beats', { exact: true }).fill('1.5');
  await settings.getByRole('combobox', { name: 'Action B', exact: true }).selectOption('stop');
  await settings.getByLabel('Random seed', { exact: true }).fill('178');
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const desk = page.getByRole('dialog', { name: 'Project desk' });
  await desk.getByLabel('Session name').fill('Saved launch performance');
  await desk.getByRole('button', { name: 'Save project', exact: true }).click();
  await expect(desk.getByRole('button', { name: /Saved launch performance/ })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  await studio.getByRole('button', { name: 'Edit Launch keys in First', exact: true }).click();
  await openSettings();
  await expect(settings.getByRole('combobox', { name: 'Launch mode', exact: true })).toHaveValue('gate');
  await expect(settings.getByRole('combobox', { name: 'Launch grid', exact: true })).toHaveValue('0');
  await expect(settings.getByLabel('Legato:', { exact: false })).toBeChecked();
  await expect(settings.getByLabel('After beats', { exact: true })).toHaveValue('1.5');
  await expect(settings.getByLabel('Random seed', { exact: true })).toHaveValue('178');
  await studio.getByRole('button', { name: 'Edit Launch keys in Reply', exact: true }).click();
  await openSettings();
  await expect(settings.getByRole('combobox', { name: 'Launch mode', exact: true })).toHaveValue('toggle');
  await expect(settings.getByRole('combobox', { name: 'Launch grid', exact: true })).toHaveValue('1');
});

test('automatic follow launches preserve legato timing when captured and exported as MIDI', async ({ page }) => {
  await page.addInitScript(p => {
    localStorage.setItem('chromaforge.last-session', 'follow-controls');
    localStorage.setItem('chromaforge.session.v1.follow-controls', JSON.stringify({ time: Date.now(), project: p }));
  }, project(true));
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  const studio = page.getByRole('region', { name: 'Multitrack studio' }), capture = studio.locator('.scene-capture');
  await capture.locator('summary').click();
  await capture.getByRole('button', { name: 'Arm scene capture', exact: true }).click();
  const first = studio.getByRole('button', { name: 'Launch Launch keys in First', exact: true });
  const second = studio.getByRole('button', { name: 'Launch Launch keys in Reply', exact: true });
  await first.click();
  await expect(capture.getByRole('status')).toContainText('3 actions');
  await expect(second.locator('..')).not.toHaveClass(/is-playing/);
  await capture.getByRole('button', { name: 'Finish scene capture', exact: true }).click();
  await expect(capture.getByRole('status')).toContainText('3 slot/scene actions');
  await capture.getByRole('button', { name: 'Append captured take', exact: true }).click();
  await studio.getByRole('button', { name: 'Arrange', exact: true }).click();
  const exp = page.locator('.studio-exports');
  await exp.locator('summary').click();
  await exp.getByLabel('File to export').selectOption('midi');
  const [file] = await Promise.all([
    page.waitForEvent('download'), exp.getByRole('button', { name: 'Export arrangement MIDI', exact: true }).click(),
  ]);
  const midi = readMidi(await readFile((await file.path())!));
  expect(midi.parts.flatMap(p => p.messages).filter(m => m.kind === 9 && m.b > 0).map(m => [m.beat, m.a]))
    .toEqual([[0, 60], [1, 64]]);
  expect(midi.parts.flatMap(p => p.messages).filter(m => m.kind === 8 || m.kind === 9 && !m.b).map(m => [m.beat, m.a]))
    .toEqual([[1, 60], [2, 64]]);
});

test('Repeat releases on keyboard focus loss while the current pass continues, and Jump plus scene rules persist with undo', async ({ page }) => {
  await page.addInitScript(p => {
    if (localStorage.getItem('chromaforge.last-session')) return;
    localStorage.setItem('chromaforge.last-session', 'repeat-scene-controls');
    localStorage.setItem('chromaforge.session.v1.repeat-scene-controls', JSON.stringify({ time: Date.now(), project: p }));
  }, project());
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  const studio = page.getByRole('region', { name: 'Multitrack studio' });
  await studio.getByRole('button', { name: 'Edit Launch keys in First', exact: true }).click();
  const settings = studio.locator('.studio-clip .clip-launch-preferences'), sceneSettings = studio.locator('.scene-follow-settings');
  await settings.locator('summary').click();
  await settings.getByRole('combobox', { name: 'Launch mode', exact: true }).selectOption('repeat');
  await settings.getByRole('combobox', { name: 'Launch grid', exact: true }).selectOption('1');
  const capture = studio.locator('.scene-capture');
  await capture.locator('summary').click();
  await capture.getByRole('button', { name: 'Arm scene capture', exact: true }).click();
  const launch = studio.getByRole('button', { name: 'Launch Launch keys in First', exact: true });
  await launch.focus(); await page.keyboard.down('Space');
  await expect.poll(() => capture.getByRole('status').textContent(), { intervals: [20] })
    .toBe('Recording · 3 actions');
  await page.keyboard.press('Tab'); await page.keyboard.up('Space');
  await expect(launch.locator('..')).toHaveClass(/is-playing/);
  const settledCount = await capture.getByRole('status').textContent();
  // More than two launch intervals verifies focus loss stops repetition rather
  // than merely skipping one queued press.
  await page.waitForTimeout(600);
  await expect(capture.getByRole('status')).toHaveText(settledCount!);
  await capture.getByRole('button', { name: 'Finish scene capture', exact: true }).click();
  await capture.getByRole('button', { name: 'Discard scene take', exact: true }).click();
  await expect(studio.locator('.studio-mode')).toHaveText('Stopped');
  await expect(studio.getByRole('button', { name: 'Stop studio', exact: true })).toBeDisabled();
  await settings.getByLabel('Follow actions', { exact: true }).check();
  await settings.getByRole('combobox', { name: 'Action A', exact: true }).selectOption('jump');
  await settings.getByRole('combobox', { name: 'Jump target A', exact: true }).selectOption('b');
  await sceneSettings.locator('summary').click();
  await sceneSettings.getByLabel('Enable scene follow actions', { exact: true }).check();
  await sceneSettings.getByRole('combobox', { name: 'Scene Action A', exact: true }).selectOption('jump');
  await sceneSettings.getByRole('combobox', { name: 'Scene Jump target A', exact: true }).selectOption('b');
  await sceneSettings.getByLabel('Scene After beats', { exact: true }).fill('6');
  await studio.getByRole('button', { name: 'Undo Studio edit', exact: true }).click();
  await expect(sceneSettings.getByLabel('Scene After beats', { exact: true })).toHaveValue('4');
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const desk = page.getByRole('dialog', { name: 'Project desk' });
  await desk.getByLabel('Session name').fill('Repeat and follow set');
  await desk.getByRole('button', { name: 'Save project', exact: true }).click();
  await expect(desk.getByRole('button', { name: /Repeat and follow set/ })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  await studio.getByRole('button', { name: 'Edit Launch keys in First', exact: true }).click();
  await settings.locator('summary').click(); await sceneSettings.locator('summary').click();
  await expect(settings.getByRole('combobox', { name: 'Launch mode', exact: true })).toHaveValue('repeat');
  await expect(settings.getByRole('combobox', { name: 'Jump target A', exact: true })).toHaveValue('b');
  await expect(sceneSettings.getByRole('combobox', { name: 'Scene Jump target A', exact: true })).toHaveValue('b');
  await expect(sceneSettings.getByLabel('Scene After beats', { exact: true })).toHaveValue('4');
});
