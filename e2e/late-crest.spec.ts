import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { parseProject } from '../src/model';

const button = (area: Page | Locator, name: string) => area.getByRole('button', { name, exact: true });
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const title = 'Tidal Thread - Late Crest';

async function addTempo(conductor: Locator, beat: number, bpm: number, rampTo?: number) {
  await button(conductor, 'New tempo marker').click();
  await conductor.getByLabel('Quarter-note position').fill(String(beat));
  await conductor.getByLabel('Tempo (BPM)', { exact: true }).fill(String(bpm));
  if (rampTo !== undefined)
    await conductor.getByRole('spinbutton', { name: /Ramp end BPM/ }).fill(String(rampTo));
  await button(conductor, 'Add tempo marker').click();
}

// Integrate the two linear-in-beats tempo changes independently of the synth clock.
function songSeconds(beat: number) {
  const ramp = (beats: number, startBpm: number, slope: number) =>
    60 * Math.log1p(beats * slope / startBpm) / slope;
  const rise = Math.min(8, Math.max(0, beat - 24));
  const fall = Math.min(8, Math.max(0, beat - 32));
  return 60 * Math.min(24, beat) / 106 + ramp(rise, 106, 1.5) +
    ramp(fall, 118, -1.5) + 60 * Math.max(0, beat - 40) / 106;
}

test('Late Crest moves a five-track section and renders its accelerating and easing tempo in a reopened project', async ({ page, browser }, info) => {
  test.setTimeout(120000);
  await page.goto('/?workspace=legacy');
  await button(page, 'Browse demo songs').click();
  const demos = page.getByRole('dialog', { name: 'Demo songs' });
  await demos.getByRole('searchbox').fill('Tidal Thread');
  await button(demos, 'Open Tidal Thread in Studio').click();
  await expect(demos).toBeHidden();
  const studio = page.getByRole('region', { name: 'Multitrack studio' });
  await button(studio, 'Arrange').click();
  const editor = studio.getByRole('region', { name: 'Song clip editor' });
  await editor.getByLabel('Song range end beat').fill('24');
  await editor.getByLabel('Song range start beat').fill('16');
  await button(editor, 'Cut time').click();
  const cursor = editor.getByLabel('Song cursor beat', { exact: true });
  await cursor.fill('32');
  await cursor.press('Enter');
  await button(editor, 'Paste time at cursor').click();
  await expect(cursor).toHaveValue('40');

  const conductor = studio.getByRole('region', { name: 'Studio conductor' });
  await addTempo(conductor, 40, 106);
  await addTempo(conductor, 32, 118, 106);
  await addTempo(conductor, 24, 106, 118);

  await button(page, 'Project').click();
  const desk = page.getByRole('dialog', { name: 'Project desk' });
  await desk.getByLabel('Session name').fill(title);
  const [scoreDownload] = await Promise.all([page.waitForEvent('download'), button(desk, 'Export JSON').click()]);
  const scorePath = info.outputPath('Tidal-Thread-Late-Crest.chromaforge.json');
  await scoreDownload.saveAs(scorePath);
  const scoreBytes = await readFile(scorePath);
  const project = parseProject(scoreBytes.toString('utf8'));
  expect(project.name).toBe(title);
  expect(project.studio.tracks).toHaveLength(5);
  const sceneNames = new Map(project.studio.scenes.map(s => [s.id, s.name]));
  const sequence = ['First light', 'Undertow', 'Still water', 'Crossing', 'Crest', 'Safe harbour'];
  for (const track of project.studio.tracks) {
    expect(track.regions?.map(r => [sceneNames.get(r.sceneId), r.startBeat, r.lengthBeats]))
      .toEqual(sequence.map((name, i) => [name, i * 8, 8]));
  }
  expect(project.studio.conductor?.tempo).toEqual([
    { beat: 0, bpm: 106 }, { beat: 24, bpm: 106, rampTo: 118 },
    { beat: 32, bpm: 118, rampTo: 106 }, { beat: 40, bpm: 106 },
  ]);

  const clean = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const reopened = await clean.newPage();
    await reopened.goto(page.url());
    await button(reopened, 'Project').click();
    const newDesk = reopened.getByRole('dialog', { name: 'Project desk' });
    await newDesk.getByLabel('Import project JSON').setInputFiles(scorePath);
    await expect(newDesk).toBeHidden();
    await button(reopened, 'Studio').click();
    await button(reopened.getByRole('region', { name: 'Multitrack studio' }), 'Arrange').click();
    const exports = reopened.locator('.studio-exports');
    if ((await exports.getAttribute('open')) === null) await exports.locator('summary').click();
    await exports.getByLabel('WAV precision').selectOption('pcm24');
    await exports.getByLabel('Effects tail').selectOption('2');
    const [render] = await Promise.all([
      reopened.waitForEvent('download', { timeout: 90000 }), button(exports, 'Render WAV').click(),
    ]);
    const wavPath = info.outputPath('Tidal-Thread-Late-Crest.wav');
    await render.saveAs(wavPath);
    const wav = await readFile(wavPath);
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
    expect([wav.readUInt16LE(20), wav.readUInt16LE(22), wav.readUInt16LE(34)]).toEqual([1, 2, 24]);
    const rate = wav.readUInt32LE(24);
    const dataAt = wav.indexOf('data', 36) + 8;
    const frames = wav.readUInt32LE(dataAt - 4) / 6;
    expect(rate).toBe(44100);
    expect(wav.length).toBe(dataAt + frames * 6);
    expect(Math.abs(frames - Math.ceil((songSeconds(48) + 2) * rate))).toBeLessThanOrEqual(1);
    const sections = sequence.map((name, i) => {
      const start = Math.floor(songSeconds(i * 8) * rate), end = Math.floor(songSeconds((i + 1) * 8) * rate);
      let sum = 0, side = 0, peak = 0;
      for (let frame = start; frame < end; frame++) {
        const at = dataAt + 6 * frame;
        const left = wav.readIntLE(at, 3) / 8388608, right = wav.readIntLE(at + 3, 3) / 8388608;
        sum += (left * left + right * right) / 2;
        side += ((left - right) / 2) ** 2;
        peak = Math.max(peak, Math.abs(left), Math.abs(right));
      }
      const rms = Math.sqrt(sum / (end - start)), sideRms = Math.sqrt(side / (end - start));
      expect(rms).toBeGreaterThan(0.01);
      expect(sideRms).toBeGreaterThan(0.0005);
      expect(peak).toBeLessThan(0.99);
      return { name, beat: i * 8, startSeconds: start / rate, rms, sideRms, peak };
    });
    await writeFile(info.outputPath('Late-Crest-measurements.json'), JSON.stringify({
      title, cut: [16, 24], pastedAtBeat: 32, tempo: project.studio.conductor!.tempo,
      rate, bits: 24, channels: 2, frames, seconds: frames / rate,
      scoreSHA256: sha256(scoreBytes), wavSHA256: sha256(wav), sections,
    }, null, 2) + '\n');
  } finally {
    await clean.close();
  }
});
