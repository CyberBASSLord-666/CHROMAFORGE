import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { recording } from './wav-spectrum';

function tone(name: string, hz: number) {
  const rate = 16000,
    frames = 9600,
    size = 2 * frames;
  const data = Buffer.alloc(44 + size);
  data.write('RIFF', 0);
  data.writeUInt32LE(data.length - 8, 4);
  data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(rate, 24);
  data.writeUInt32LE(rate * 2, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write('data', 36);
  data.writeUInt32LE(size, 40);
  for (let i = 0; i < frames; ++i)
    data.writeInt16LE(Math.round(20000 * Math.sin((2 * Math.PI * hz * i) / rate)), 44 + i * 2);
  return { name, mimeType: 'audio/wav', buffer: data };
}
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
async function openEditor(page: Page, existing = false) {
  await button(page, 'Sound design').click();
  await button(page, existing ? 'Edit sample instrument' : 'Build a sample instrument').click();
  return page.getByRole('dialog', { name: 'Sample instrument editor' });
}

test('builds velocity zones and alternates from WAVs, records both layers, and restores the complete project', async ({
  page,
}) => {
  await page.goto('./?workspace=legacy');
  const editor = await openEditor(page);
  await editor.getByLabel('Instrument name').fill('Found percussion');
  await editor
    .getByLabel('Zone WAV files')
    .setInputFiles([tone('Soft_A3_v1-63.wav', 330), tone('Firm_A3_v64-127.wav', 660)]);
  await expect(editor.getByLabel('Root key')).toHaveValue('57');
  await expect(editor.getByLabel('Highest velocity')).toHaveValue('63');
  await editor.getByLabel('Alternate take WAV files').setInputFiles(tone('Dry_A3.wav', 490));
  await expect(editor.getByRole('list', { name: 'Recordings in this zone' })).toContainText(
    'Dry_A3.wav',
  );
  await editor.getByRole('button', { name: 'Remove take Dry_A3.wav' }).click();
  await expect(editor.getByRole('list', { name: 'Recordings in this zone' })).not.toContainText(
    'Dry_A3.wav',
  );
  await editor.getByRole('button', { name: 'Undo edit' }).click();
  await editor.getByLabel('Editing zone').selectOption('1');
  await expect(editor.getByLabel('Lowest velocity')).toHaveValue('64');
  await editor.getByLabel('Lowest key').selectOption('57');
  await editor.getByLabel('Highest key').selectOption('57');
  await editor.getByLabel('Test key').selectOption('58');
  await expect(editor.getByText('No zone plays this key and velocity.')).toBeVisible();
  await expect(editor.getByRole('button', { name: 'Listen to mapped note' })).toBeDisabled();
  await editor.getByLabel('Test key').selectOption('57');
  await editor.getByRole('button', { name: 'Listen to mapped note' }).click();
  await expect(editor.getByRole('status')).toContainText('Auditioned A3');
  await editor.getByRole('button', { name: 'Use instrument' }).click();
  await expect(editor.getByRole('status')).toContainText('Instrument applied');
  await editor.getByRole('button', { name: 'Close dialog' }).click();
  await expect(page.getByText('Recordings ready to play', { exact: true })).toBeVisible();
  await button(page, 'Performance').click();
  await page.getByRole('slider', { name: 'Attack velocity' }).fill('45');
  await button(page, 'Record WAV').click();
  for (const velocity of ['45', '45', '114']) {
    const fader = page.getByRole('slider', { name: 'Attack velocity' });
    await fader.fill(velocity);
    await fader.blur();
    await page.keyboard.down('h');
    await expect(page.getByTestId('synth-voice-count')).toHaveText('1 voice');
    await page.waitForTimeout(240);
    await page.keyboard.up('h');
    await page.waitForTimeout(90);
  }
  const audio = await recording(page, button(page, 'Finish WAV'));
  for (const hz of [330, 490, 660])
    expect(audio(hz), 'recorded frequency ' + hz).toBeGreaterThan(0.002);
  await button(page, 'Project').click();
  const desk = page.getByRole('dialog', { name: 'Project desk' });
  await desk.getByLabel('Session name').fill('Found percussion session');
  await desk.getByRole('button', { name: 'Save project', exact: true }).click();
  await expect(desk.getByRole('button', { name: /Found percussion session/ })).toBeVisible();
  const [projectDownload] = await Promise.all([
    page.waitForEvent('download'),
    desk.getByRole('button', { name: 'Export JSON' }).click(),
  ]);
  const json = await readFile((await projectDownload.path())!, 'utf8');
  const instrument = JSON.parse(json).sampleInstruments[0];
  expect(instrument.samples).toHaveLength(3);
  expect(instrument.zones.map((zone: { sampleIds: string[] }) => zone.sampleIds.length)).toEqual([
    2, 1,
  ]);
  await page.reload();
  await openEditor(page, true);
  await expect(editor.getByLabel('Instrument name')).toHaveValue('Found percussion');
  await editor.getByRole('button', { name: 'Close dialog' }).click();
  await page
    .getByRole('group', { name: 'Instrument source' })
    .getByLabel('Sound source')
    .selectOption('');
  await button(page, 'Project').click();
  await desk.getByLabel('Import project JSON').setInputFiles({
    name: 'song.chromaforge.json',
    mimeType: 'application/json',
    buffer: Buffer.from(json),
  });
  await desk.getByRole('button', { name: 'Discard changes' }).click();
  await expect(desk).toHaveCount(0);
  await openEditor(page, true);
  await expect(editor.getByRole('list', { name: 'Recordings in this zone' })).toContainText(
    'Dry_A3.wav',
  );
});

test('transfers an instrument file, keeps a draft after rejected imports, and fits a small touch display', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('./?workspace=legacy');
  const editor = await openEditor(page);
  await editor.getByRole('button', { name: 'Open Kiln Bells example' }).click();
  await expect(editor.getByLabel('Instrument name')).toHaveValue('Kiln Bells');
  await expect(editor.getByLabel('Editing zone').locator('option')).toHaveCount(8);
  const [exampleDownload] = await Promise.all([
    page.waitForEvent('download'),
    editor.getByRole('link', { name: 'Download example instrument' }).click(),
  ]);
  expect(
    JSON.parse(await readFile((await exampleDownload.path())!, 'utf8')).instrument.samples,
  ).toHaveLength(16);
  await editor.getByRole('button', { name: 'Undo edit' }).click();
  await editor.getByLabel('Zone WAV files').setInputFiles(tone('Bottle_D4.wav', 293.66));
  await expect(editor.getByLabel('Root key')).toHaveValue('62');
  await editor.getByLabel('Instrument name').fill('Bottle bells');
  await editor.getByRole('slider', { name: 'Trim start' }).fill('10');
  await editor.getByRole('slider', { name: 'Trim end' }).fill('90');
  await editor.getByRole('slider', { name: 'Zone level' }).fill('-3');
  await editor.getByRole('checkbox', { name: 'Loop while held' }).check();
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    editor.getByRole('button', { name: 'Download instrument' }).click(),
  ]);
  const contents = await readFile((await file.path())!);
  expect(file.suggestedFilename()).toBe('Bottle-bells.chromainstrument.json');
  await editor
    .getByLabel('Zone WAV files')
    .setInputFiles({ name: 'empty.wav', mimeType: 'audio/wav', buffer: Buffer.from('invalid') });
  await expect(editor.getByRole('alert')).toBeVisible();
  await expect(editor.getByLabel('Root key')).toHaveValue('62');
  await editor.getByRole('button', { name: 'Remove zone' }).click();
  await expect(editor.getByRole('button', { name: 'Use instrument' })).toBeDisabled();
  await editor.getByLabel('Open sample instrument file').setInputFiles({
    name: file.suggestedFilename(),
    mimeType: 'application/json',
    buffer: contents,
  });
  await expect(editor.getByLabel('Root key')).toHaveValue('62');
  await expect(editor.getByRole('list', { name: 'Recordings in this zone' })).toContainText(
    'Bottle_D4.wav',
  );
  await expect(editor.getByRole('slider', { name: 'Trim start' })).toHaveValue('10');
  await expect(editor.getByRole('slider', { name: 'Trim end' })).toHaveValue('90');
  await expect(editor.getByRole('slider', { name: 'Zone level' })).toHaveValue('-3');
  await expect(editor.getByRole('checkbox', { name: 'Loop while held' })).toBeChecked();
  expect(await editor.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy();
  await editor.getByLabel('Close dialog').click();
  await expect(editor.getByRole('group', { name: 'Unapplied changes' })).toBeVisible();
  await editor.getByRole('button', { name: 'Keep editing' }).click();
  await editor.getByRole('button', { name: 'Use instrument' }).click();
  await editor.getByLabel('Close dialog').click();
  await expect(button(page, 'Edit sample instrument')).toBeVisible();
});

test('opens an SFZ with local WAVs, reports unsupported mappings, and delivers an SFZ and real sample files in a ZIP', async ({
  page,
}) => {
  await page.goto('./?workspace=legacy');
  const editor = await openEditor(page);
  await editor.getByText('SFZ instrument exchange', { exact: true }).click();
  const upload = (text: string) =>
    editor.getByLabel('SFZ map file').setInputFiles({
      name: 'Found bells.sfz',
      mimeType: 'text/plain',
      buffer: Buffer.from(text),
    });
  await upload('<region> sample=bell.wav cutoff=2500');
  await expect(editor.getByRole('alert')).toContainText('Unsupported SFZ opcode cutoff');
  await expect(editor.getByRole('button', { name: 'Choose SFZ recordings' })).toBeDisabled();
  await upload(
    '<global> pitch_keycenter=60 lovel=1 hivel=127\n<region> lokey=36 hikey=60 volume=-6 sample=bell.wav',
  );
  await expect(editor.getByRole('button', { name: 'Choose SFZ recordings' })).toBeEnabled();
  await editor.getByLabel('SFZ WAV recordings').setInputFiles(tone('bell.wav', 440));
  await expect(editor.getByLabel('Instrument name')).toHaveValue('Found bells');
  await expect(editor.getByLabel('Lowest key')).toHaveValue('36');
  await expect(editor.getByRole('slider', { name: 'Zone level' })).toHaveValue('-6');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    editor.getByRole('button', { name: 'Download SFZ package' }).click(),
  ]);
  const { unzipSync } = await import('fflate');
  const files = unzipSync(await readFile((await download.path())!));
  expect(Object.keys(files).sort()).toEqual(['Found-bells.sfz', 'samples/01-bell.wav']);
  expect(new TextDecoder().decode(files['Found-bells.sfz'])).toContain(
    'sample=samples/01-bell.wav',
  );
  expect(Buffer.from(files['samples/01-bell.wav'])).toEqual(tone('bell.wav', 440).buffer);
});

test('two mapped layers sound together in a live take and a restored Studio master', async ({page}) => {
  const { FACTORY_PRESETS, makeProject } = await import('../src/model');
  const { applyUserInstrument } = await import('../src/model/userInstrument');
  const { readInstrumentFile } = await import('../src/design/instrumentFiles');
  const { defaultMidiSettings } = await import('../src/midi/settings');
  const { emptyPhrase } = await import('../src/loop/phrase');
  const { emptyStudio, newTrack } = await import('../src/studio/model');
  await page.goto('./?workspace=legacy');
  const editor = await openEditor(page);
  await editor.getByLabel('Zone WAV files').setInputFiles(tone('Body_A3.wav', 327));
  await expect(editor.getByLabel('Playback layer')).toHaveValue('1');
  await editor.getByLabel('Layer WAV files').setInputFiles(tone('Air_A3.wav', 719));
  await expect(editor.getByLabel('Playback layer')).toHaveValue('2');
  await expect(editor.locator('[aria-live="polite"]')).toContainText(/Body_A3.wav.*layer 1.*Air_A3.wav.*layer 2/);
  await editor.getByLabel('Loop while held').check();
  await editor.getByLabel('After key or pedal release').selectOption('continuous');
  await editor.getByLabel('Loop start', {exact:true}).fill('0.2');
  await editor.getByLabel('Loop end', {exact:true}).fill('0.75');
  const [file] = await Promise.all([page.waitForEvent('download'), editor.getByRole('button',{name:'Download instrument',exact:true}).click()]);
  const instrument = await readInstrumentFile(new Blob([new Uint8Array(await readFile((await file.path())!))]));
  expect(instrument.zones[1]).toMatchObject({layer:2,loop:true,loopMode:'continuous',loopStart:0.2,loopEnd:0.75});
  await editor.getByRole('button', {name:'Use instrument',exact:true}).click();
  await expect(editor.getByRole('status')).toContainText('Instrument applied');
  await button(page,'Close dialog').click();
  await button(page,'Performance').click();
  await button(page,'Record WAV').click();
  await page.keyboard.down('h');
  await expect(page.getByTestId('synth-voice-count')).toHaveText('1 voice');
  await page.waitForTimeout(430);
  await page.keyboard.up('h');
  const live = await recording(page,button(page,'Finish WAV'));
  for (const hz of [327,719]) expect(live(hz),'live shared attack '+hz).toBeGreaterThan(0.002);

  const patch = applyUserInstrument(FACTORY_PRESETS[0],instrument);
  const phrase = emptyPhrase();
  phrase.bars=1;
  phrase.layers=[{id:'stack',events:[
    {beat:0,event:{type:'noteOn',source:'keys',note:57,id:'n',velocity:.85}},
    {beat:1,event:{type:'noteOff',source:'keys',note:57,id:'n'}},
  ]}];
  const studio=emptyStudio(), scene=studio.scenes[0];
  scene.bars=1;
  const track = newTrack('synth','Two-layer tone',patch);
  track.clips[scene.id]={kind:'synth',phrase};
  studio.tracks=[track];
  studio.arrangement=[{id:'scene',sceneId:scene.id,repeats:1}];
  const project=makeProject('Sample layers',patch,phrase,defaultMidiSettings(),undefined,studio);
  await button(page, 'Project').click();
  const desk = page.getByRole('dialog', { name: 'Project desk' });
  await desk.getByLabel('Import project JSON').setInputFiles({
    name: 'Layered sampler.chromaforge.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(project)),
  });
  await Promise.race([
    desk.waitFor({ state: 'hidden' }),
    desk.getByRole('button', { name: 'Discard changes' }).waitFor({ state: 'visible' }),
  ]);
  if (await desk.isVisible()) await desk.getByRole('button', { name: 'Discard changes' }).click();
  await expect(desk).toBeHidden();
  await button(page,'Studio').click();
  const panel=page.locator('.studio-exports');
  if (!(await panel.evaluate(el => (el as HTMLDetailsElement).open)))
    await panel.locator('summary').click();
  await expect(panel).toHaveJSProperty('open', true);
  const render=panel.getByRole('button', {name:'Render WAV',exact:true});
  await expect(render).toBeVisible();
  await expect(render).toBeEnabled();
  const master=await recording(page,render);
  for (const hz of [327,719]) expect(master(hz,0,0.5),'offline shared attack '+hz).toBeGreaterThan(0.002);
});
