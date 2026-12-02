import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { dismissWavReceipt } from './wav-receipt';
import { emptyStudio, newTrack } from '../src/studio/model';
import { FACTORY_PRESETS, makeProject } from '../src/model';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';

async function master(page: Page) {
  const box = page.locator('.studio-exports');
  if (!(await box.evaluate((node) => (node as HTMLDetailsElement).open)))
    await box.locator('summary').click();
  await box.getByLabel('Effects tail').selectOption('0');
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    box.getByRole('button', { name: 'Render WAV', exact: true }).click(),
  ]);
  const bytes = await readFile((await file.path())!);
  await dismissWavReceipt(page, file.suggestedFilename());
  expect(bytes.toString('ascii', 0, 4)).toBe('RIFF');
  return bytes;
}
test('freezing renders one phase-aligned performance, preserves mix and undo, and restores the editable source', async ({
  page,
}) => {
  test.setTimeout(90000);
  const studio = emptyStudio(),
    sc = studio.scenes[0];
  sc.bars = 1;
  const patch = { ...FACTORY_PRESETS[0], reverb: 0, delay: 0, chorus: 0, release: 0.15 };
  const track = newTrack('synth', 'Freeze probe', patch);
  track.pan = 0.33;
  track.gain = 0.65;
  const phrase = emptyPhrase();
  phrase.bars = 1;
  phrase.layers = [
    {
      id: 'touch',
      events: [
        { beat: 0.5, event: { type: 'noteOn', id: 'a', note: 57, velocity: 0.85, source: 'pad' } },
        { beat: 2.5, event: { type: 'noteOff', id: 'a', note: 57, source: 'pad' } },
      ],
    },
  ];
  track.clips[sc.id] = { kind: 'synth', phrase };
  studio.tracks = [track];
  studio.arrangement = [{ id: 'frame', sceneId: sc.id, repeats: 1 }];
  const project = makeProject(
    'Freeze check',
    patch,
    emptyPhrase(),
    defaultMidiSettings(),
    undefined,
    studio,
  );
  await page.addInitScript((p) => {
    const metrics = Object.assign(window, {
      freezeNodes: { main: 0, studioLive: 0, studioOffline: 0 },
    });
    window.AudioWorkletNode = new Proxy(window.AudioWorkletNode, {
      construct(target, args) {
        if (args[1] === 'chromaforge-instrument') {
          // A MixStem sets an eight-voice limit. The main playable instrument
          // starts asynchronously and uses its own worklet without this option.
          if (args[2]?.processorOptions?.voiceLimit === 8) {
            const kind = 'startRendering' in args[0] ? 'studioOffline' : 'studioLive';
            metrics.freezeNodes[kind]++;
          } else metrics.freezeNodes.main++;
        }
        return Reflect.construct(target, args);
      },
    });
    localStorage.setItem('chromaforge.last-session', 'freeze-check');
    localStorage.setItem(
      'chromaforge.session.v1.freeze-check',
      JSON.stringify({ time: Date.now(), project: p }),
    );
  }, project);
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  await page.getByRole('button', { name: 'Arrange', exact: true }).click();
  const before = await master(page);
  const view = page.locator('.track-freeze');
  await view.locator('summary').click();
  await view.getByRole('button', { name: 'Freeze track', exact: true }).click();
  await expect(view.getByRole('button', { name: 'Unfreeze track', exact: true })).toBeEnabled({
    timeout: 30000,
  });
  const nodes = () =>
    page.evaluate(
      () =>
        (
          window as Window & {
            freezeNodes: { main: number; studioLive: number; studioOffline: number };
          }
        ).freezeNodes,
    );
  const beforeFrozen = (await nodes()).studioOffline;
  expect(beforeFrozen).toBeGreaterThan(0);
  const frozen = await master(page);
  expect((await nodes()).studioOffline).toBe(beforeFrozen);
  function compare(actual: Buffer) {
    const start = before.indexOf('data', 36) + 8;
    expect(actual.length).toBe(before.length);
    let energy = 0,
      error = 0;
    for (let p = start; p < before.length; p += 2) {
      const a = before.readInt16LE(p),
        b = actual.readInt16LE(p);
      energy += a * a;
      error += (a - b) ** 2;
    }
    expect(energy).toBeGreaterThan(1e9);
    expect(Math.sqrt(error / energy)).toBeLessThan(0.001);
  }
  compare(frozen);
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await expect.poll(async () => (await nodes()).main).toBe(1);
  expect((await nodes()).studioLive).toBe(0);
  await page.getByRole('button', { name: 'Record WAV', exact: true }).click();
  await page.getByRole('button', { name: 'Play arrangement', exact: true }).click();
  await expect(page.getByText('Arrangement live', { exact: true })).toBeVisible();
  await page.waitForTimeout(800);
  const [live] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Finish WAV', exact: true }).click(),
  ]);
  const capture = await readFile((await live.path())!);
  await dismissWavReceipt(page, live.suggestedFilename());
  let livePeak = 0;
  const format = capture.readUInt16LE(20),
    bits = capture.readUInt16LE(34);
  for (let i = capture.indexOf('data', 36) + 8; i < capture.length; i += bits / 8) {
    const value =
      format === 3 ? capture.readFloatLE(i) : capture.readIntLE(i, bits / 8) / 2 ** (bits - 1);
    livePeak = Math.max(livePeak, Math.abs(value));
  }
  expect(livePeak).toBeGreaterThan(0.014);
  expect(await nodes()).toEqual({ main: 1, studioLive: 0, studioOffline: beforeFrozen });
  // The finite arrangement can finish while the recorded WAV is being saved.
  const transport = page.locator('.studio-transport');
  await expect(transport.getByText('Stopped', { exact: true })).toBeVisible();
  await expect(transport.getByRole('button', { name: 'Stop studio', exact: true })).toBeDisabled();
  const unfreeze = view.getByRole('button', { name: 'Unfreeze track', exact: true });
  await expect(unfreeze).toBeEnabled();
  await unfreeze.click();
  await expect(view.getByRole('button', { name: 'Freeze track', exact: true })).toBeEnabled();
  compare(await master(page));
  expect((await nodes()).studioOffline).toBeGreaterThan(beforeFrozen);
  await page.getByRole('button', { name: 'Undo Studio edit', exact: true }).click();
  await expect(view.getByRole('button', { name: 'Unfreeze track' })).toBeEnabled();
  await page.getByRole('button', { name: 'Redo Studio edit', exact: true }).click();
  await expect(view.getByRole('button', { name: 'Freeze track', exact: true })).toBeEnabled();
});
