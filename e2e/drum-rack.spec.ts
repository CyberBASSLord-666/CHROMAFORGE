import { expect, test } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { installSimulatedInput } from './sim-midi-input';
import { dismissWavReceipt } from './wav-receipt';

function tone(hz: number, seconds: number) {
  const rate = 16000, frames = Math.floor(rate * seconds);
  const wave = Buffer.alloc(44 + 2 * frames);
  wave.write('RIFF'); wave.writeUInt32LE(wave.length - 8, 4); wave.write('WAVEfmt ', 8);
  wave.writeUInt32LE(16, 16); wave.writeUInt16LE(1, 20); wave.writeUInt16LE(1, 22);
  wave.writeUInt32LE(rate, 24); wave.writeUInt32LE(rate * 2, 28); wave.writeUInt16LE(2, 32);
  wave.writeUInt16LE(16, 34); wave.write('data', 36); wave.writeUInt32LE(2 * frames, 40);
  for (let i = 0; i < frames; i++)
    wave.writeInt16LE(Math.round(10000 * Math.sin(i * 2 * Math.PI * hz / rate) * Math.min(1, i / 160, (frames - i) / 160)), 44 + 2 * i);
  return wave;
}
function soundAt(wav: Buffer, seconds: number, length = 0.15) {
  const rate = wav.readUInt32LE(24), float = wav.readUInt16LE(20) === 3;
  const offset = wav.indexOf('data', 36) + 8, frameSize = wav.readUInt16LE(32);
  let energy = 0, previous = 0;
  const zeros: number[] = [];
  let lowReal = 0, lowImag = 0, highReal = 0, highImag = 0;
  const frames = Math.round(length * rate);
  for (let i = 0; i < frames; i++) {
    const p = offset + (Math.round(seconds * rate) + i) * frameSize;
    const sample = float ? wav.readFloatLE(p) : wav.readInt16LE(p) / 32768;
    energy += sample * sample;
    if (i && previous <= 0 && sample > 0) zeros.push(i - 1 - previous / (sample - previous));
    const t = 2 * Math.PI * i / rate;
    lowReal += sample * Math.cos(295 * t); lowImag += sample * Math.sin(295 * t);
    highReal += sample * Math.cos(713 * t); highImag += sample * Math.sin(713 * t);
    previous = sample;
  }
  return {
    rms: Math.sqrt(energy / frames),
    hz: zeros.length > 1 ? (zeros.length - 1) * rate / (zeros.at(-1)! - zeros[0]) : 0,
    low: 2 * Math.hypot(lowReal, lowImag) / frames,
    high: 2 * Math.hypot(highReal, highImag) / frames,
  };
}

test('independent drum WAV pads play from MIDI and a phone, transfer with the song and print their pitches in master and stem', async ({page, browser}, info) => {
  test.setTimeout(90000);
  await installSimulatedInput(page, 'Studio rack controller');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('./?workspace=legacy');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Start audio').click();
  await button('Connect MIDI').click();
  const midi = page.getByRole('dialog',{ name:'MIDI connections' });
  await expect(midi.getByLabel('Input device')).toHaveValue('test:keyboard');
  await midi.getByRole('button', { name:'Close dialog' }).click();
  await button('Studio').click();
  const studio = page.getByRole('region', {name:'Multitrack studio'});
  await studio.getByLabel('New track type').selectOption('drums');
  await studio.getByRole('button',{name:'Add track',exact:true}).click();
  const rack = studio.locator('details.drum-rack');
  await rack.locator('summary').click();
  const upload = rack.getByLabel('Load drum pad sample file');
  const lower = tone(295, 1.15), upper = tone(356.5, 0.65);
  await upload.setInputFiles({ name:'Copper.wav', mimeType:'audio/wav', buffer:lower });
  await expect(rack.getByText('MIDI 36 uses Copper.wav.', { exact: true })).toBeVisible();
  await rack.getByLabel('Choke group').selectOption('3');
  await rack.getByRole('button',{name:'Pad 36 step 1',exact:true}).click();
  // A key outside the original four lanes must be writable without dropping the old rhythm.
  await rack.getByLabel('Drum pad MIDI key').selectOption('62');
  await upload.setInputFiles({ name:'Glass.wav', mimeType:'audio/wav', buffer:upper });
  await expect(rack.getByText('MIDI 62 uses Glass.wav.', { exact: true })).toBeVisible();
  await rack.getByLabel('Choke group').selectOption('3');
  await rack.getByLabel('Pad tuning in semitones').selectOption('12');
  await rack.getByRole('button',{name:'Pad 62 step 5',exact:true}).click();
  await upload.setInputFiles({ name:'broken.wav', mimeType:'audio/wav', buffer:Buffer.from('broken') });
  await expect(rack.getByRole('alert')).toBeVisible();
  await expect(rack.getByLabel('Sound for selected pad').locator('option:checked')).toHaveText('Glass.wav');
  await rack.getByRole('button', { name:'Arm drum pad MIDI' }).click();
  await expect(rack.getByRole('button', { name:'Disarm drum pad MIDI' })).toHaveAttribute('aria-pressed','true');
  await button('Record WAV').click();
  await page.evaluate(async () => {
    window.chromaforgeTestMidi.message([0x90, 36, 110]);
    await new Promise(r => setTimeout(r, 340));
    window.chromaforgeTestMidi.message([0x80, 36, 0]);
    window.chromaforgeTestMidi.message([0x90, 62, 110]);
    await new Promise(r => setTimeout(r, 310));
    window.chromaforgeTestMidi.message([0x80, 62, 0]);
  });
  await expect(rack.getByLabel('Drum pad MIDI key')).toHaveValue('62');
  const [played] = await Promise.all([page.waitForEvent('download'), button('Finish WAV').click()]);
  const livePath = info.outputPath('live-drum-rack.wav');
  await played.saveAs(livePath);
  await dismissWavReceipt(page, played.suggestedFilename());
  const captured = await readFile(livePath);
  const liveWindows = Array.from({ length: Math.floor((captured.length - 44) / (4 * captured.readUInt32LE(24)) / 0.075) },
    (_, i) => soundAt(captured, i * 0.075, 0.075));
  for (const hz of [295, 713])
    expect(liveWindows.some(w => Math.abs(w.hz - hz) < 19 && w.rms > 0.01)).toBe(true);
  await rack.getByRole('button',{name:'Play drum pad 36',exact:true}).focus();
  await page.keyboard.press('5');
  await expect(rack.getByLabel('Drum pad MIDI key')).toHaveValue('62');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await studio.getByRole('button', {name:'Arrange',exact:true}).click();
  await studio.getByRole('button', {name:'Add to arrangement',exact:true}).click();
  await button('Project').click();
  const desk = page.getByRole('dialog',{name:'Project desk'});
  const [projectFile] = await Promise.all([page.waitForEvent('download'), desk.getByRole('button',{name:'Export JSON',exact:true}).click()]);
  const portable = info.outputPath('two-pad-kit.chromaforge.json');
  await projectFile.saveAs(portable);
  const project = JSON.parse(await readFile(portable,'utf8'));
  expect(project.studio.tracks[0].drumRack.map((pad: {note: number}) => pad.note)).toEqual([36,62]);
  expect(project.studio.assets.map((a: {data: string}) => a.data)).toEqual([lower.toString('base64'),upper.toString('base64')]);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const restored = await context.newPage();
    await restored.goto(page.url());
    await restored.getByRole('button',{name:'Project',exact:true}).click();
    await restored.getByLabel('Import project JSON').setInputFiles(portable);
    await expect(restored.getByRole('dialog',{name:'Project desk'})).toBeHidden();
    await restored.getByRole('button',{name:'Studio',exact:true}).click();
    await restored.getByText('Export song', {exact:true}).click();
    await restored.getByLabel('Effects tail').selectOption('0');
    const metrics: Record<string, unknown> = { liveWindows };
    for (const mix of ['master','track']) {
      if (mix === 'track') {
        await restored.getByLabel('File to export').selectOption('track');
        await restored.getByLabel('Stem track').selectOption(project.studio.tracks[0].id);
      }
      const [file] = await Promise.all([restored.waitForEvent('download'), restored.getByRole('button',{ name:'Render WAV',exact:true }).click()]);
      const path = info.outputPath('drum-rack-' + mix + '.wav');
      await file.saveAs(path);
      await dismissWavReceipt(restored, file.suggestedFilename());
      const wav = await readFile(path);
      const sounds = [soundAt(wav, 0.04), soundAt(wav, 60/project.phrase.bpm + 0.04)];
      for (const [i,sound] of sounds.entries()) {
        expect(sound.rms).toBeGreaterThan(0.01);
        expect(Math.abs(sound.hz - [295,713][i])).toBeLessThan(10);
      }
      // The 1.15-second low sample would still be ringing during the high one.
      // Group 3 has to choke it, and the +12-semitone pad has to sound at 713 Hz.
      expect(sounds[1].low).toBeLessThan(sounds[1].high * 0.025);
      metrics[mix] = sounds;
    }
    await writeFile(info.outputPath('drum-rack-audio.json'), JSON.stringify(metrics,null,2));
  } finally { await context.close(); }
});
