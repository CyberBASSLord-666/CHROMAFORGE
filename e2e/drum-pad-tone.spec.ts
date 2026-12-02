import { expect, test } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { encodeWav } from '../src/audio/wav';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { FACTORY_PRESETS, makeProject } from '../src/model';
import { emptyStudio, newTrack } from '../src/studio/model';
import { dismissWavReceipt } from './wav-receipt';

function stereoBands(wav: Buffer, start: number, duration = .12) {
  const rate = wav.readUInt32LE(24), stride = wav.readUInt16LE(32), data = wav.indexOf('data', 36) + 8;
  const floating = wav.readUInt16LE(20) === 3, width = wav.readUInt16LE(34) / 8;
  const frames = Math.round(rate * duration), energy = [0, 0], real = [0, 0], imag = [0, 0];
  for (let i = 0; i < frames; i++) {
    const pos = data + (Math.round(rate * start) + i) * stride;
    for (let ch = 0; ch < 2; ch++) {
      const offset = pos + ch * width;
      const v = floating ? wav.readFloatLE(offset) : wav.readIntLE(offset, width) / 2 ** (8 * width - 1);
      energy[ch] += v * v;
      for (let k = 0; k < 2; k++) {
        const phase = 2 * Math.PI * [250,4000][k] * i / rate;
        real[k] += v * Math.cos(phase); imag[k] += v * Math.sin(phase);
      }
    }
  }
  const [left,right] = energy.map(v => Math.sqrt(v / frames));
  return { left, right, bandRatio: Math.hypot(real[1], imag[1]) / Math.max(.00001, Math.hypot(real[0], imag[0])) };
}
const isShaped = (v: ReturnType<typeof stereoBands>) => v.left > 0.012 && v.left > v.right * 3 && v.bandRatio < .12;
const isBright = (v: ReturnType<typeof stereoBands>) => v.right > 0.012 && v.right > v.left * 3 && v.bandRatio > .7;

test('per-pad pan and resonant low-pass persist and print to live capture, master, stem and freeze', async ({ page }, info) => {
  test.setTimeout(90000);
  const studio = emptyStudio(), track = newTrack('drums', 'Split kit', FACTORY_PRESETS[0]), scene = studio.scenes[0];
  const rate = 16000, frames = Math.floor(rate * .44);
  const interleaved = new Int16Array(frames * 2);
  for (let i = 0; i < frames; i++) {
    const sample = Math.round(5500 * (Math.sin(2 * Math.PI * 250 * i / rate) + Math.sin(2 * Math.PI * 4000 * i / rate)));
    interleaved[i * 2] = interleaved[i * 2 + 1] = sample;
  }
  const bytes = Buffer.from(await encodeWav([interleaved.buffer], rate).arrayBuffer());
  studio.assets = [{ id:'same-tone', mime:'audio/wav', name:'Two tones.wav', data:bytes.toString('base64') }];
  track.drumRack = [{note:36,assetId:'same-tone',gain:1}, {note:38,assetId:'same-tone',gain:1}];
  scene.bars = 1;
  track.clips[scene.id] = { kind:'drums', beats:4, hits:[{beat:.25,note:36,velocity:112},{beat:2.25,note:38,velocity:112}] };
  studio.tracks = [track]; studio.arrangement = [{id:'play', sceneId:scene.id,repeats:1}];
  const input = makeProject('Left and right kit', FACTORY_PRESETS[0], {...emptyPhrase(),bpm:120}, defaultMidiSettings(), undefined, studio);
  await page.goto('./?workspace=legacy');
  const button = (label: string) => page.getByRole('button',{name:label,exact:true});
  await button('Project').click();
  await page.getByLabel('Import project JSON').setInputFiles({name:'kit.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(input))});
  await expect(page.getByRole('dialog',{name:'Project desk'})).toBeHidden();
  await button('Studio').click();
  const rack = page.locator('.drum-rack');
  await rack.locator('summary').click();
  const edit = async (label: string, value: string) => {
    await rack.getByLabel(label,{exact:true}).fill(value);
    await rack.getByLabel(label,{exact:true}).press('Enter');
  };
  await edit('Pad pan (%)','-75');
  await rack.getByLabel('Enable pad low-pass filter').check();
  await edit('Pad cutoff (Hz)','600'); await edit('Pad resonance (dB)','6');
  await rack.getByLabel('Enable pad low-pass filter').uncheck();
  await rack.getByLabel('Enable pad low-pass filter').check();
  await expect(rack.getByLabel('Pad cutoff (Hz)')).toHaveValue('600');
  await rack.getByLabel('Drum pad MIDI key').selectOption('38');
  await edit('Pad pan (%)','75');
  await expect(rack.getByLabel('Enable pad low-pass filter')).not.toBeChecked();
  await button('Record WAV').click();
  await button('Play drum pad 36').click(); await page.waitForTimeout(500);
  await button('Play drum pad 38').click(); await page.waitForTimeout(500);
  const [take] = await Promise.all([page.waitForEvent('download'), button('Finish WAV').click()]);
  const live = await readFile((await take.path())!);
  await dismissWavReceipt(page,take.suggestedFilename());
  const seconds = (live.length - (live.indexOf('data',36) + 8)) / (live.readUInt32LE(24)*live.readUInt16LE(32));
  const windows = Array.from({length:Math.floor((seconds - .12) / .04)},(_,i) => stereoBands(live,.04*i));
  expect(windows.some(isShaped)).toBe(true); expect(windows.some(isBright)).toBe(true);
  await button('Project').click();
  const desk = page.getByRole('dialog',{name:'Project desk'});
  const [transfer] = await Promise.all([page.waitForEvent('download'),desk.getByRole('button',{name:'Export JSON'}).click()]);
  const project = JSON.parse(await readFile((await transfer.path())!,'utf8'));
  expect(project.studio.tracks[0].drumRack).toMatchObject([
    {note:36,pan:-.75,filter:{enabled:true,cutoff:600,resonance:6}}, {note:38,pan:.75}]);
  await desk.getByRole('button',{name:'Close dialog'}).click();
  await button('Arrange').click();
  const ex = page.locator('.studio-exports');
  if (await ex.getAttribute('open')===null) await ex.locator('summary').click();
  await ex.getByLabel('Effects tail').selectOption('0');
  const render = async (format: string) => {
    await ex.getByLabel('File to export').selectOption(format);
    const [wav] = await Promise.all([page.waitForEvent('download'),ex.getByRole('button',{name:'Render WAV',exact:true}).click()]);
    const raw = await readFile((await wav.path())!);
    await dismissWavReceipt(page,wav.suggestedFilename());
    const left = stereoBands(raw,.195), right = stereoBands(raw,1.195);
    expect(isShaped(left)).toBe(true); expect(isBright(right)).toBe(true);
    return {left,right};
  };
  const master = await render('master'), stem = await render('track');
  const freezer = page.locator('.track-freeze');
  await freezer.locator('summary').click();
  await freezer.getByRole('button',{name:'Freeze track',exact:true}).click();
  await expect(freezer.getByRole('button',{name:'Unfreeze track',exact:true})).toBeEnabled({timeout:30000});
  const frozen = await render('master');
  expect(frozen.left.left).toBeCloseTo(master.left.left,3);
  expect(frozen.right.right).toBeCloseTo(master.right.right,3);
  await writeFile(info.outputPath('per-pad-tone.json'),JSON.stringify({master,stem,frozen,liveShaped:windows.find(isShaped),liveBright:windows.find(isBright)},null,2));
});
