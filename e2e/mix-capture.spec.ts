import { test, expect, type Page, type Locator, type TestInfo } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { FACTORY_PRESETS, makeProject, type Project } from '../src/model';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyStudio, newTrack } from '../src/studio/model';
import { arrangementEndBeat } from '../src/studio/conductor';
import { dismissWavReceipt } from './wav-receipt';
import { toneAmplitude } from './tone-amplitude';

function project() {
  const rate = 16000, frames = rate * 15, wav = Buffer.alloc(44 + frames * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36);
  wav.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++) wav.writeInt16LE(Math.round(32767 * 0.12 * Math.sin(2 * Math.PI * 440 * i / rate)), 44 + 2 * i);
  const studio = emptyStudio();
  studio.scenes[0].bars = 8;
  const track = newTrack('sample', 'Capture tone', FACTORY_PRESETS[0]);
  track.id = 'capture-tone';
  track.clips[studio.scenes[0].id] = { kind: 'sample', assetId: 'tone-440' };
  studio.tracks = [track];
  studio.assets = [{ id: 'tone-440', name: '440 Hz reference', mime: 'audio/wav', data: wav.toString('base64') }];
  studio.arrangement = [{ id: 'original', sceneId: studio.scenes[0].id, repeats: 1 }];
  studio.automation = [{ target: 'gain', trackId: track.id, points: [{ beat: 0, value: 0.8, curve: 'hold' }] }];
  return makeProject('Mixer performance', FACTORY_PRESETS[0], { ...emptyPhrase(), bpm: 120 }, defaultMidiSettings(), undefined, studio);
}
async function open(page: Page, input = project()) {
  await page.addInitScript((p) => {
    localStorage.setItem('chromaforge.last-session', 'mix-capture');
    localStorage.setItem('chromaforge.session.v1.mix-capture', JSON.stringify({ project: p, time: Date.now() }));
  }, input);
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  return page.getByRole('region', { name: 'Multitrack studio' });
}
async function downloaded(page: Page, action: Locator, wav = false) {
  const [file] = await Promise.all([page.waitForEvent('download'), action.click()]);
  const data = await readFile((await file.path())!);
  if (wav) await dismissWavReceipt(page, file.suggestedFilename());
  return data;
}
async function attachEvidence(info: TestInfo, name: string, evidence: { body: string | Buffer; contentType: string }) {
  const path = info.outputPath(name);
  await writeFile(path, evidence.body);
  await info.attach(name, { path, contentType: evidence.contentType });
}
async function exported(page: Page): Promise<Project> {
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const desk = page.getByRole('dialog', { name: 'Project desk' });
  const data = await downloaded(page, desk.getByRole('button', { name: 'Export JSON', exact: true }));
  await desk.getByRole('button', { name: 'Close dialog', exact: true }).click();
  return JSON.parse(data.toString('utf8'));
}
async function level(control: Locator, tens: number) {
  await control.focus();
  await control.press('Home');
  for (let i = 0; i < tens; i++) await control.press('PageUp');
  await expect(control).toHaveValue(String(tens * 10));
}
function measureTone(wav: Buffer, seconds: number, duration = 0.06) {
  expect([wav.readUInt16LE(20), wav.readUInt16LE(22), wav.readUInt16LE(34)]).toEqual([1, 2, 16]);
  expect(wav.toString('ascii', 36, 40)).toBe('data');
  const rate = wav.readUInt32LE(24), count = Math.round(duration * rate);
  const start = Math.round(seconds * rate);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(start + count).toBeLessThanOrEqual(wav.readUInt32LE(40) / 4);
  const samples = Float64Array.from({ length: count }, (_, i) => wav.readInt16LE(44 + (start + i) * 4) / 32768);
  return { amplitude: toneAmplitude(samples, 440, rate), frequencyHz: 440, channel: 0,
    sampleRate: rate, startFrame: start, frameCount: count,
    requestedStartSeconds: seconds, requestedDurationSeconds: duration };
}

test('Latch takes over an existing envelope audibly, preserves the surrounding mix, exports the gestures and undoes the entire pass once', async ({ page }, info) => {
  const original = project(), region = await open(page, original);
  const button = (name: string) => region.getByRole('button', { name, exact: true });
  const panel = region.locator('.mix-capture');
  await panel.locator('summary').click();
  await page.getByRole('button', { name: 'Record WAV', exact: true }).click();
  await button('Arrange').click();
  await button('Play arrangement').click();
  await expect(region.getByText('Arrangement live', { exact: true })).toBeVisible();
  await page.waitForTimeout(320);
  await panel.getByRole('button', { name: 'Start mixer capture', exact: true }).click();
  await button('Mixer').click();
  const fader = region.getByRole('slider', { name: 'Capture tone level', exact: true });
  await level(fader, 2);
  await page.waitForTimeout(500);
  await level(fader, 6);
  await page.waitForTimeout(500);
  await panel.getByRole('button', { name: 'Finish mixer capture', exact: true }).click();
  await button('Stop studio').click();
  const live = await downloaded(page, page.getByRole('button', { name: 'Finish WAV', exact: true }), true);
  await attachEvidence(info, 'mixer-live.wav', { body: live, contentType: 'audio/wav' });
  await expect(fader).toHaveValue('72');
  await panel.getByRole('button', { name: 'Apply mixer take', exact: true }).click();
  const saved = await exported(page);
  await attachEvidence(info, 'mixer-captured-project.json', { body: JSON.stringify(saved, null, 2), contentType: 'application/json' });
  expect(saved.studio.tracks[0].gain).toBe(0.72);
  const lane = saved.studio.automation!.find((lane) => lane.target === 'gain')!;
  expect(lane.points[0]).toEqual(original.studio.automation![0].points[0]);
  expect(lane.points.at(-1)!.value).toBe(0.8);
  const quiet = lane.points.flatMap((point, i) => {
    const next = lane.points[i + 1];
    return point.value === 0.2 && next && (next.incomingValue ?? next.value) === 0.2 && next.beat - point.beat > 0.5
      ? [(point.beat + next.beat) / 2 / 2] : [];
  });
  expect(quiet.length, 'A sustained recorded 20% fader interval').toBeGreaterThan(0);
  const rate = live.readUInt32LE(24), frames = live.readUInt32LE(40) / 4;
  let onset = 0;
  while (onset < frames && Math.abs(live.readInt16LE(44 + onset * 4)) < 500) onset++;
  expect(onset).toBeLessThan(frames);
  const origin = onset / rate;
  const liveWindows = { baseline: measureTone(live, origin + 0.12), quiet: measureTone(live, origin + quiet[0]) };
  const baseline = liveWindows.baseline.amplitude;
  const liveRatio = liveWindows.quiet.amplitude / baseline;
  await attachEvidence(info, 'mixer-live-measurements.json', { contentType: 'application/json', body: JSON.stringify({
    estimator: 'least-squares sine/cosine with fitted DC', bpm: 120, sourceFrequencyHz: 440,
    onsetFrame: onset, onsetThresholdPcm16: 500, originSeconds: origin, quietSongSeconds: quiet[0],
    windows: liveWindows, quietToBaselineRatio: liveRatio,
  }, null, 2) });
  expect(baseline).toBeGreaterThan(0.02);
  expect(liveRatio).toBeGreaterThan(0.20);
  expect(liveRatio).toBeLessThan(0.30);

  const exp = page.locator('.studio-exports');
  await exp.locator('summary').click();
  await exp.getByLabel('WAV precision').selectOption('pcm16');
  await exp.getByLabel('Effects tail').selectOption('0');
  const rendered = await downloaded(page, exp.getByRole('button', { name: 'Render WAV', exact: true }), true);
  await attachEvidence(info, 'mixer-rendered.wav', { body: rendered, contentType: 'audio/wav' });
  const renderedWindows = { baseline: measureTone(rendered, 0.15), quiet: measureTone(rendered, quiet[0]),
    restored: measureTone(rendered, lane.points.at(-1)!.beat / 2 + 0.15) };
  const full = renderedWindows.baseline.amplitude;
  const quietRatio = renderedWindows.quiet.amplitude / full, restoredRatio = renderedWindows.restored.amplitude / full;
  await attachEvidence(info, 'mixer-rendered-measurements.json', { contentType: 'application/json', body: JSON.stringify({
    estimator: 'least-squares sine/cosine with fitted DC', bpm: 120, sourceFrequencyHz: 440,
    capturedEndBeat: lane.points.at(-1)!.beat, quietSongSeconds: quiet[0], windows: renderedWindows,
    quietToBaselineRatio: quietRatio, restoredToBaselineRatio: restoredRatio,
  }, null, 2) });
  expect(quietRatio).toBeCloseTo(0.25, 2);
  expect(restoredRatio).toBeCloseTo(1, 2);
  await button('Undo Studio edit').click();
  const undone = await exported(page);
  expect(undone.studio.automation).toEqual(original.studio.automation);
  expect(undone.studio.tracks).toEqual(original.studio.tracks);
  await button('Redo Studio edit').click();
  expect((await exported(page)).studio.automation).toEqual(saved.studio.automation);
});

test('Session launches and mixer gestures append at the same arrangement offset in one undoable edit', async ({ page }, info) => {
  const original = project(), region = await open(page, original);
  const button = (name: string) => region.getByRole('button', { name, exact: true });
  const scene = region.locator('.scene-capture'), mix = region.locator('.mix-capture');
  await scene.locator('summary').click();
  await mix.locator('summary').click();
  await button('Arm scene capture').click();
  await button('Launch Scene 1').click();
  await expect(region.getByText('Session live', { exact: true })).toBeVisible();
  await button('Start mixer capture').click();
  await button('Mixer').click();
  await level(region.getByRole('slider', { name: 'Capture tone level', exact: true }), 2);
  await page.waitForTimeout(450);
  await button('Finish scene and mixer capture').click();
  await expect(mix.getByText(/Use Append captured take/)).toBeVisible();
  await button('Append captured take').click();
  const saved = await exported(page), start = arrangementEndBeat(original.studio);
  await attachEvidence(info, 'joint-capture-project.json', { body: JSON.stringify(saved, null, 2), contentType: 'application/json' });
  const points = saved.studio.automation!.find((lane) => lane.target === 'gain')!.points;
  expect(points[0]).toEqual(original.studio.automation![0].points[0]);
  expect(points.slice(1).every((p) => p.beat >= start)).toBe(true);
  expect(points.some((p) => p.value === 0.2)).toBe(true);
  expect(points.at(-1)!.beat).toBeCloseTo(arrangementEndBeat(saved.studio), 5);
  await button('Undo Studio edit').click();
  const undone = await exported(page);
  expect(undone.studio.arrangement).toEqual(original.studio.arrangement);
  expect(undone.studio.automation).toEqual(original.studio.automation);
  await button('Redo Studio edit').click();
  const restored = await exported(page);
  expect(restored.studio.arrangement).toEqual(saved.studio.arrangement);
  expect(restored.studio.automation).toEqual(saved.studio.automation);
});
