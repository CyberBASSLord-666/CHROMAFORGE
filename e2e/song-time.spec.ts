import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { unzipSync } from 'fflate';
import { FACTORY_PRESETS, makeProject } from '../src/model';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyPhrase } from '../src/loop/phrase';
import { emptyStudio, newTrack } from '../src/studio/model';
import { dismissWavReceipt } from './wav-receipt';

const button = (view: Page | Locator, name: string) => view.getByRole('button', { name, exact: true });
const checksum = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

// Eight half-second pitches provide an audible source position at 120 BPM.
const audioHz = (beat: number) => 610 + 100 * Math.floor(beat);
function positionalAudio() {
  const rate = 16000, frames = rate * 4, out = Buffer.alloc(44 + frames * 2);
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
  out.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++) {
    const f = audioHz(2 * i / rate);
    out.writeInt16LE(Math.round(6000 * Math.sin(2 * Math.PI * f * i / rate)), 44 + 2 * i);
  }
  return out;
}

function score() {
  const patch = { ...FACTORY_PRESETS[0], osc1: 'sine' as const, osc2: 'sine' as const,
    tune1: 0, tune2: 0, mix: 0, detune: 0, filterAmount: 0, cutoff: 16000, sub: 0,
    noise: 0, drive: 0, chorus: 0, delay: 0, reverb: 0, lfoDepth: 0,
    attack: 0.002, release: 0.01, sustain: 1, volume: 0.7 };
  const studio = emptyStudio(), track = newTrack('synth', 'A4 landmark', patch);
  const phrase = emptyPhrase();
  const note = { id: 'landmark', source: 'keys', note: 69 };
  phrase.layers = [{ id: 'line', events: [
    { beat: 5, event: { type: 'noteOn', ...note, velocity: 0.9 } },
    { beat: 5.9, event: { type: 'noteOff', ...note } },
  ] }];
  const sceneId = studio.scenes[0].id;
  track.clips[sceneId] = { kind: 'synth', phrase };
  studio.tracks = [track];
  studio.arrangement = [{ id: 'song', sceneId, repeats: 1 }];
  studio.locators = [{ id: 'landmark', name: 'Hear A4', beat: 5 }];
  const project = makeProject('Song time soundcheck', patch, emptyPhrase(), defaultMidiSettings(), undefined, studio);
  project.timeline.lengthBeats = 8;
  return project;
}

async function openArrange(page: Page) {
  await button(page, 'Studio').click();
  await button(page, 'Arrange').click();
  return page.getByRole('region', { name: 'Song clip editor' });
}
async function range(editor: Locator, start: number, end: number) {
  await editor.getByLabel('Song range end beat').fill(String(end));
  await editor.getByLabel('Song range start beat').fill(String(start));
  await editor.getByLabel('Song range start beat').press('Tab');
}
async function master(page: Page) {
  const pane = page.locator('.studio-exports');
  if ((await pane.getAttribute('open')) === null) await pane.locator('summary').click();
  await pane.getByLabel('Effects tail').selectOption('0');
  const [file] = await Promise.all([page.waitForEvent('download'), button(pane, 'Render WAV').click()]);
  const wav = await readFile((await file.path())!);
  await dismissWavReceipt(page, file.suggestedFilename());
  return wav;
}

// Measure an actual channel of the downloaded PCM in a 100 ms window.
// Every source and probe frequency has an integral cycle count in that window.
function amplitude(wav: Buffer, atBeat: number, hz: number) {
  expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
  expect(wav.readUInt16LE(34)).toBe(16);
  const rate = wav.readUInt32LE(24), stride = wav.readUInt16LE(32);
  const start = Math.round(atBeat * 0.5 * rate), length = Math.round(rate * 0.1);
  let re = 0, im = 0;
  const data = wav.indexOf('data', 36) + 8;
  for (let i = 0; i < length; i++) {
    const sample = wav.readInt16LE(data + stride * (start + i)) / 32768;
    re += sample * Math.cos(2 * Math.PI * hz * i / rate);
    im += sample * Math.sin(2 * Math.PI * hz * i / rate);
  }
  return 2 * Math.hypot(re, im) / length;
}

test('whole-song time moves audible MIDI and the correct recorded samples together, with atomic undo and portable restore', async ({ page, browser }, info) => {
  test.setTimeout(100000);
  const setup = score(), audio = positionalAudio();
  await page.goto('/?workspace=legacy');
  await button(page, 'Project').click();
  await page.getByLabel('Import project JSON').setInputFiles({
    name: 'landmark.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(setup)),
  });
  await expect(page.getByRole('dialog', { name: 'Project desk' })).toBeHidden();
  const editor = await openArrange(page);
  await editor.getByLabel('Audio file for arrangement').setInputFiles({ name: 'Beat pitches.wav', mimeType: 'audio/wav', buffer: audio });
  await expect(button(editor, 'Audio lane Beat pitches')).toBeVisible();
  await range(editor, 1.5, 3.5);
  const original = await master(page);
  expect(amplitude(original, 5.25, 440)).toBeGreaterThan(0.006);
  expect(amplitude(original, 2.1, 810)).toBeGreaterThan(0.035);

  await button(editor, 'Insert silence').click();
  const inserted = await master(page);
  expect(amplitude(inserted, 2.1, 810)).toBeLessThan(0.0001);
  expect(amplitude(inserted, 3.65, 710)).toBeGreaterThan(0.035);
  expect(amplitude(inserted, 4.1, 810)).toBeGreaterThan(0.035);
  expect(amplitude(inserted, 7.25, 440)).toBeGreaterThan(0.006);
  await button(editor, 'Undo song time edit').click();
  expect(checksum(await master(page))).toBe(checksum(original));

  await button(editor, 'Duplicate time').click();
  const duplicated = await master(page);
  expect(amplitude(duplicated, 3.65, 710)).toBeGreaterThan(0.035);
  expect(amplitude(duplicated, 4.1, 810)).toBeGreaterThan(0.035);
  expect(amplitude(duplicated, 7.25, 440)).toBeGreaterThan(0.006);
  await button(editor, 'Undo song time edit').click();
  await button(editor, 'Delete time').click();
  const cut = await master(page);
  expect(amplitude(cut, 1.65, 910)).toBeGreaterThan(0.035);
  expect(amplitude(cut, 2.15, 1010)).toBeGreaterThan(0.035);
  expect(amplitude(cut, 3.25, 440)).toBeGreaterThan(0.006);
  await button(editor, 'Undo song time edit').click();
  await button(editor, 'Redo song time edit').click();

  await button(page, 'Project').click();
  const [file] = await Promise.all([page.waitForEvent('download'), button(page, 'Export project bundle').click()]);
  const bytes = await readFile((await file.path())!), entries = unzipSync(bytes);
  const saved = JSON.parse(Buffer.from(entries['project.json']).toString());
  expect(saved.studio.locators[0].beat).toBe(3);
  expect(saved.timeline.assets).toHaveLength(1);
  const sourceFile = Object.keys(entries).find((key) => key.startsWith('audio/') && key.endsWith('.wav'))!;
  expect(checksum(entries[sourceFile])).toBe(checksum(audio));
  const fresh = await browser.newContext({ baseURL: info.project.use.baseURL, viewport: {width: 320, height: 760} });
  try {
    const phone = await fresh.newPage();
    await phone.goto('/?workspace=legacy');
    await button(phone, 'Project').click();
    await phone.getByLabel('Import portable project bundle').setInputFiles({ name: 'edited.chromaforge', mimeType: 'application/octet-stream', buffer: bytes });
    await expect(phone.getByRole('dialog', { name: 'Project desk' })).toBeHidden();
    const phoneEditor = await openArrange(phone);
    await expect(button(phoneEditor, 'Insert silence')).toBeVisible();
    expect(await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    expect(checksum(await master(phone))).toBe(checksum(cut));
  } finally { await fresh.close(); }
  const files = { original, inserted, duplicated, cut };
  for (const [name, wav] of Object.entries(files)) await writeFile(info.outputPath(name + '.wav'), wav);
  await writeFile(info.outputPath('song-time.json'), JSON.stringify({
    beatsPerMinute: 120, selectionBeats: [1.5, 3.5], sourceHz: [610,710,810,910,1010,1110,1210,1310],
    a4: { before: amplitude(original,5.25,440), insert: amplitude(inserted,7.25,440), cut: amplitude(cut,3.25,440) },
    gap: amplitude(inserted,2.1,810), restoredSourceSHA256: checksum(audio),
    checksums: Object.fromEntries(Object.entries(files).map(([k,v]) => [k,checksum(v)]))
  }, null, 2));
});

test('the song clipboard moves recorded samples and notes to another beat, survives workspace changes, and clears on project replacement', async ({ page }, info) => {
  test.setTimeout(120000);
  const setup = score();
  const project = { name: 'clipboard.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(setup)) };
  await page.goto('/?workspace=legacy');
  await button(page, 'Project').click();
  await page.getByLabel('Import project JSON').setInputFiles(project);
  await expect(page.getByRole('dialog', { name: 'Project desk' })).toBeHidden();
  const editor = await openArrange(page);
  const paste = button(editor, 'Paste time at cursor');
  const cursor = editor.getByRole('spinbutton', { name: 'Song cursor beat', exact: true });
  const setCursor = async (beat: number) => {
    await cursor.fill(String(beat));
    await cursor.press('Enter');
  };
  const audio = positionalAudio();
  await editor.getByLabel('Audio file for arrangement').setInputFiles({ name: 'Beat pitches.wav', mimeType: 'audio/wav', buffer: audio });
  await expect(button(editor, 'Audio lane Beat pitches')).toBeVisible();
  await expect(paste).toBeDisabled();
  const original = await master(page);
  await button(page,'Learn').click();
  await button(page,'Start lesson: Reuse a passage anywhere').click();
  const coach = page.getByRole('region', { name: 'Lesson coach' });
  await range(editor, 4.5, 6.5);
  await button(editor, 'Copy time').click();
  await expect(coach.getByRole('heading', { name: 'Insert it at another beat' })).toBeVisible();
  await expect(button(editor, 'Undo song time edit')).toBeDisabled();
  await button(page.getByRole('region', {name: 'Multitrack studio'}), 'Mixer').click();
  await button(page.getByRole('region', {name: 'Multitrack studio'}), 'Arrange').click();
  await expect(editor.getByRole('group', { name: 'Song clipboard' })).toContainText('2 beats from beat 4.5 to 6.5');

  await setCursor(1.5);
  const ruler = button(editor, 'Set song cursor on ruler');
  await ruler.press('Control+v');
  await expect(coach.getByRole('heading', { name: 'Lift the inserted bar' })).toBeVisible();
  await expect(cursor).toHaveValue('3.5');
  const inserted = await master(page);
  expect(amplitude(inserted, 2.25, 440)).toBeGreaterThan(0.006);
  expect(amplitude(inserted, 2.25, 1110)).toBeGreaterThan(0.035);
  expect(amplitude(inserted, 7.25, 440)).toBeGreaterThan(0.006);
  await paste.click();
  const repeated = await master(page);
  expect(amplitude(repeated, 4.25, 440)).toBeGreaterThan(0.006);
  expect(amplitude(repeated, 4.25, 1110)).toBeGreaterThan(0.035);
  await button(editor, 'Undo song time edit').click();
  await button(editor, 'Undo song time edit').click();
  expect(checksum(await master(page))).toBe(checksum(original));

  await range(editor, 4.5, 6.5);
  await button(editor, 'Cut time').click();
  await expect(coach).toContainText('3 of 3 steps practiced.');
  const cut = await master(page);
  expect(amplitude(cut, 4.75, 1210)).toBeGreaterThan(0.035);
  expect(amplitude(cut, 4.75, 440)).toBeLessThan(0.001);
  await setCursor(2);
  await paste.click();
  const moved = await master(page);
  expect(moved.length).toBe(original.length);
  expect(amplitude(moved, 2.75, 1110)).toBeGreaterThan(0.035);
  expect(amplitude(moved, 2.75, 440)).toBeGreaterThan(0.006);
  expect(amplitude(moved, 5.25, 440)).toBeLessThan(0.001);
  await button(editor, 'Undo song time edit').click();
  expect(checksum(await master(page))).toBe(checksum(cut));
  await button(editor, 'Redo song time edit').click();
  expect(checksum(await master(page))).toBe(checksum(moved));
  await writeFile(info.outputPath('Clipboard-moved-song.wav'), moved);
  await writeFile(info.outputPath('clipboard-landmarks.json'), JSON.stringify({
    source: [4.5, 6.5], copyDestination: 1.5, cutDestination: 2,
    midiHz: 440, audioHz: 1110, sampleAtMovedBeat: 2.75,
    original: checksum(original), inserted: checksum(inserted),
    repeated: checksum(repeated), cut: checksum(cut), moved: checksum(moved),
  }, null, 2));
  await button(page, 'Project').click();
  const desk = page.getByRole('dialog', { name: 'Project desk' });
  await desk.getByLabel('Import project JSON').setInputFiles(project);
  await button(desk, 'Discard changes').click();
  await expect(desk).toBeHidden();
  await expect(paste).toBeDisabled();
  await expect(editor.getByRole('group', { name: 'Song clipboard' })).toContainText('Copy or cut a range');
});

test('the song-time lesson credits four completed commands and lets the musician replay it', async ({ page }) => {
  await page.goto('/?workspace=legacy');
  await button(page, 'Project').click();
  await page.getByLabel('Import project JSON').setInputFiles({name:'practice.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(score()))});
  await expect(page.getByRole('dialog', { name: 'Project desk' })).toBeHidden();
  await button(page, 'Learn').click();
  await button(page, 'Start lesson: Make room for a chorus').click();
  const coach = page.getByRole('region', { name: 'Lesson coach' });
  await button(coach, 'Show Arrange').click();
  const editor = page.getByRole('region', { name: 'Song clip editor' });
  await range(editor,4,5);
  await button(editor,'Insert silence').click();
  await expect(coach.getByRole('heading',{name:'Repeat a passage'})).toBeVisible();
  await range(editor,0,4);
  await button(editor,'Duplicate time').click();
  await expect(coach.getByRole('heading',{name:'Shorten the turnaround'})).toBeVisible();
  await range(editor,4,5);
  await button(editor,'Delete time').click();
  await expect(coach.getByRole('heading',{name:'Compare with the previous edit'})).toBeVisible();
  await button(editor,'Undo song time edit').click();
  await expect(coach).toContainText('4 of 4 steps practiced.');
  await button(page,'Learn').click();
  await button(page,'Replay lesson: Make room for a chorus').click();
  await expect(coach.getByRole('heading',{name:'Add a beat of breathing room'})).toBeVisible();
});

test('extend the Crest of Tidal Thread and render the portable practice score as stereo PCM24', async ({ page }, info) => {
  test.setTimeout(120000);
  await page.goto('/?workspace=legacy');
  await button(page, 'Browse demo songs').click();
  const demos = page.getByRole('dialog', { name: 'Demo songs' });
  await demos.getByRole('searchbox').fill('Tidal Thread');
  await button(demos, 'Open Tidal Thread in Studio').click();
  await expect(demos).toBeHidden();
  const studio = page.getByRole('region', {name: 'Multitrack studio'});
  await button(studio, 'Arrange').click();
  const editor = page.getByRole('region', { name: 'Song clip editor' });
  await range(editor,16,24);
  await button(editor, 'Duplicate time').click();
  await expect(button(editor, 'Undo song time edit')).toBeEnabled();
  await button(page,'Project').click();
  const desk = page.getByRole('dialog', { name: 'Project desk' });
  await desk.getByLabel('Session name').fill('Tidal Thread - Extended Crest');
  const [json] = await Promise.all([page.waitForEvent('download'), button(desk,'Export JSON').click()]);
  const projectPath = info.outputPath('Tidal-Thread-Extended-Crest.chromaforge.json');
  await json.saveAs(projectPath);
  const project = JSON.parse(await readFile(projectPath,'utf8'));
  expect(project.name).toBe('Tidal Thread - Extended Crest');
  expect(project.studio.tracks).toHaveLength(5);
  for (const track of project.studio.tracks) {
    const regions = track.regions as {sceneId:string;startBeat:number;lengthBeats:number}[];
    const crest = regions.find(r => r.startBeat === 16);
    expect(crest).toBeDefined();
    expect(regions.find(r => r.startBeat === 24)?.sceneId).toBe(crest!.sceneId);
    expect(regions.at(-1)!.startBeat + regions.at(-1)!.lengthBeats).toBe(56);
  }
  await desk.getByLabel('Import project JSON').setInputFiles(projectPath);
  await button(desk,'Discard changes').click();
  await expect(desk).toBeHidden();
  await openArrange(page);
  const exportPanel = page.locator('.studio-exports');
  if ((await exportPanel.getAttribute('open')) === null) await exportPanel.locator('summary').click();
  await exportPanel.getByLabel('WAV precision').selectOption('pcm24');
  await exportPanel.getByLabel('Effects tail').selectOption('2');
  const [render] = await Promise.all([page.waitForEvent('download',{timeout:90000}), button(exportPanel,'Render WAV').click()]);
  const audioPath = info.outputPath('Tidal-Thread-Extended-Crest.wav');
  await render.saveAs(audioPath);
  const wav = await readFile(audioPath);
  expect(wav.toString('ascii',0,4)).toBe('RIFF');
  expect([wav.readUInt16LE(22),wav.readUInt32LE(24),wav.readUInt16LE(34)]).toEqual([2,44100,24]);
  const offset = wav.indexOf('data',36), frames = wav.readUInt32LE(offset+4)/6;
  const duration = frames/44100, beatSeconds = 60/106;
  expect(duration).toBeCloseTo(56*beatSeconds+2,3);
  for (const startBeat of [0,8,16,24,32,40,48]) {
    let energy = 0;
    const start = Math.ceil((startBeat+0.125)*beatSeconds*44100), count = 8192;
    for (let i=0;i<count;i++) energy += (wav.readIntLE(offset+8+(i+start)*6,3)/8388608)**2;
    expect(Math.sqrt(energy/count)).toBeGreaterThan(0.01);
  }
});
