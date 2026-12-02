import { expect, test } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { encodeWav } from '../src/audio/wav';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { FACTORY_PRESETS, makeProject } from '../src/model';
import { emptyStudio, newTrack } from '../src/studio/model';
import { dismissWavReceipt } from './wav-receipt';

function amplitudes(wav: Buffer, seconds: number, duration = .1) {
  const rate = wav.readUInt32LE(24), stride = wav.readUInt16LE(32), width = wav.readUInt16LE(34) / 8;
  const first = wav.indexOf('data', 36) + 8 + Math.round(seconds * rate) * stride;
  const n = Math.min(Math.round(duration * rate), Math.floor((wav.length - first) / stride));
  return [240, 480, 600].map(hz => {
    let re = 0, im = 0;
    for (let i = 0; i < n; i++) {
      const offset = first + i * stride;
      const v = wav.readUInt16LE(20) === 3 ? wav.readFloatLE(offset) : wav.readIntLE(offset, width) / 2 ** (8 * width - 1);
      const phase = 2 * Math.PI * hz * i / rate;
      re += v * Math.cos(phase); im += v * Math.sin(phase);
    }
    return 2 * Math.hypot(re, im) / n;
  });
}
const isOctave = (v: number[]) => v[1] > .02 && v[1] > 10 * Math.max(v[0],v[2]);

test('auditions independent granular pitch, prints a sustained texture to master, stem and frozen audio, restores the exact bypass', async ({page}, info) => {
  test.setTimeout(90000);
  const studio = emptyStudio(), track = newTrack('sample', 'Texture test', FACTORY_PRESETS[0]), scene = studio.scenes[0];
  scene.bars = 2;
  const rate = 16000, interleaved = new Int16Array(3 * rate * 2);
  for (let i = 0; i < 3 * rate; i++) {
    const f = i < 1.5 * rate ? 240 : 600;
    interleaved[2*i] = interleaved[2*i+1] = Math.round(8000 * Math.sin(2 * Math.PI * f * i / rate));
  }
  const source = Buffer.from(await encodeWav([interleaved.buffer], rate).arrayBuffer());
  studio.assets = [{id:'source', name:'Two notes.wav', mime:'audio/wav', data:source.toString('base64')}];
  track.clips[scene.id] = {kind:'sample',assetId:'source'};
  studio.tracks = [track]; studio.arrangement = [{id:'play',sceneId:scene.id,repeats:1}];
  const project = makeProject('Texture test',FACTORY_PRESETS[0],{...emptyPhrase(),bpm:120},defaultMidiSettings(),undefined,studio);
  const button = (name: string) => page.getByRole('button',{name,exact:true});
  await page.goto('./?workspace=legacy');
  await button('Project').click();
  await page.getByLabel('Import project JSON').setInputFiles({name:'texture.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))});
  await expect(page.getByRole('dialog',{name:'Project desk'})).toBeHidden();
  await button('Studio').click();
  async function render(kind: string) {
    await button('Arrange').click();
    const exports = page.locator('.studio-exports');
    if (await exports.getAttribute('open') === null) await exports.locator('summary').click();
    await exports.getByLabel('Effects tail').selectOption('0');
    await exports.getByLabel('File to export').selectOption(kind);
    const [file] = await Promise.all([page.waitForEvent('download'), exports.getByRole('button',{name:'Render WAV',exact:true}).click()]);
    const bytes = await readFile((await file.path())!);
    await dismissWavReceipt(page,file.suggestedFilename());
    return bytes;
  }
  const baseline = await render('master');
  expect(amplitudes(baseline,.45)[0]).toBeGreaterThan(.02);
  expect(amplitudes(baseline,2.2)[2]).toBeGreaterThan(.02);
  const editor = page.getByRole('region',{name:'Sample editor'}), controls = editor.locator('.sample-grains');
  async function openEditor() {
    await button('Session').click();
    if (await controls.getAttribute('open') === null) await controls.locator('summary').click();
  }
  await openEditor();
  await button('Granular mode').click();
  for (const [label,value] of [['Grain size (ms)','100'],['Grain spray (%)','0'],['Grain position (%)','25'],['Grain pitch (semitones)','12']]) {
    await controls.getByLabel(label,{exact:true}).fill(value);
    await controls.getByLabel(label,{exact:true}).press('Enter');
  }
  await button('Record WAV').click();
  await button('Audition sample').click();
  await page.waitForTimeout(650);
  await button('Stop sample preview').click();
  const [capture] = await Promise.all([page.waitForEvent('download'),button('Finish WAV').click()]);
  const live = await readFile((await capture.path())!);
  await dismissWavReceipt(page,capture.suggestedFilename());
  const seconds = (live.length-live.indexOf('data',36)-8) / (live.readUInt32LE(24)*live.readUInt16LE(32));
  const windows = Array.from({length:Math.floor((seconds-.1)/.04)},(_,i)=>amplitudes(live,i*.04));
  expect(windows.some(isOctave)).toBe(true);
  const master = await render('master'), stem = await render('track');
  for (const wav of [master,stem]) {
    expect(isOctave(amplitudes(wav,.45))).toBe(true);
    expect(isOctave(amplitudes(wav,2.2))).toBe(true);
    expect(Math.max(...amplitudes(wav,3.2))).toBeLessThan(.001);
  }
  const freeze = page.locator('.track-freeze');
  await freeze.locator('summary').click();
  await freeze.getByRole('button',{name:'Freeze track',exact:true}).click();
  await expect(freeze.getByRole('button',{name:'Unfreeze track',exact:true})).toBeEnabled({timeout:30000});
  const frozen = await render('master');
  expect(amplitudes(frozen,2.2)[1]).toBeCloseTo(amplitudes(master,2.2)[1],3);
  await freeze.getByRole('button',{name:'Unfreeze track',exact:true}).click();
  await openEditor();
  await button('Granular mode').click();
  await expect(controls.getByLabel('Grain pitch (semitones)')).toHaveValue('12');
  await expect(controls.getByLabel('Grain pitch (semitones)')).toBeDisabled();
  const bypass = await render('master');
  expect(bypass.equals(baseline)).toBe(true);
  await writeFile(info.outputPath('granular-pcm.json'),JSON.stringify({
    bandsHz:[240,480,600], live:windows.find(isOctave), originalAt2s:amplitudes(baseline,2.2),
    masterAt2s:amplitudes(master,2.2),stemAt2s:amplitudes(stem,2.2),frozenAt2s:amplitudes(frozen,2.2),bypassByteIdentical:true
  },null,2));
});
