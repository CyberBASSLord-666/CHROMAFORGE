import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
type Inputs = {
  calls: number;
  tracks: MediaStreamTrack[];
  slow: boolean;
  reject: boolean;
};
declare global {
  interface Window {
    __micTest?: Inputs;
  }
}
test('explicit microphone capture handles denial and cancellation, records PCM, releases hardware and preserves sample edits', async ({
  page,
}) => {
  // Browser-generated tone replaces the physical microphone, but the real
  // acquisition, worklet, WAV encoder, decoder, waveform and storage run.
  await page.addInitScript(() => {
    const state: Inputs = { calls: 0, tracks: [], slow: false, reject: true };
    window.__micTest = state;
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: async () => {
        state.calls++;
        if (state.reject) {
          state.reject = false;
          throw new DOMException('Denied', 'NotAllowedError');
        }
        const ctx = new AudioContext(),
          tone = ctx.createOscillator(),
          destination = ctx.createMediaStreamDestination();
        tone.type = 'sine';
        tone.frequency.value = 330;
        tone.connect(destination);
        tone.start();
        await ctx.resume();
        const track = destination.stream.getAudioTracks()[0];
        state.tracks.push(track);
        if (state.slow) await new Promise((r) => setTimeout(r, 600));
        return destination.stream;
      },
    });
  });
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  const studio = page.getByRole('region', { name: 'Multitrack studio' }),
    button = (name: string) =>
      studio.getByRole('button', { name, exact: true });
  await studio.getByLabel('New track type').selectOption('sample');
  await button('Add track').click();
  expect(await page.evaluate(() => window.__micTest!.calls)).toBe(0);
  await button('Record microphone').click();
  await expect(page.getByText(/Microphone access was denied/)).toBeVisible();
  await page.evaluate(() => (window.__micTest!.slow = true));
  await button('Record microphone').click();
  await button('Cancel mic take').click();
  await expect
    .poll(() =>
      page.evaluate(() => window.__micTest!.tracks.map((t) => t.readyState)),
    )
    .toEqual(['ended']);
  await page.evaluate(() => (window.__micTest!.slow = false));
  await button('Record microphone').click();
  await expect(button('Stop + use take')).toBeVisible();
  await page.waitForTimeout(380);
  await button('Stop + use take').click();
  await expect(studio.locator('.studio-sample > p')).toHaveText(/Mic .*\.wav/);
  await expect
    .poll(() =>
      page.evaluate(() => window.__micTest!.tracks.map((t) => t.readyState)),
    )
    .toEqual(['ended', 'ended']);
  const edit = studio.getByRole('region', { name: 'Sample editor' });
  await expect(edit.getByText(/s selected of/)).toBeVisible();
  for (const [name, n] of [
    ['Trim start (%)', '10'],
    ['Trim end (%)', '85'],
    ['Clip gain (%)', '120'],
    ['Transpose (semitones)', '-7'],
  ]) {
    const field = edit.getByLabel(name);
    await field.fill(n);
    await field.press('Enter');
    await expect(field).toHaveValue(n);
  }
  await edit.getByRole('button', { name: 'Reverse sample' }).click();
  await expect(
    edit.getByRole('img', { name: /10% to 85% · reversed/ }),
  ).toBeVisible();
  await button('Record microphone').click();
  await expect(button('Stop + use take')).toBeVisible();
  await button('Mixer').click();
  await expect
    .poll(() =>
      page.evaluate(() => window.__micTest!.tracks.map((t) => t.readyState)),
    )
    .toEqual(['ended', 'ended', 'ended']);
  const master = studio.getByLabel('Studio master gain');
  await master.press('End');
  await expect(master).toHaveValue('150');
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const saving = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export JSON' }).click();
  const data = JSON.parse(
      await readFile((await (await saving).path())!, 'utf8'),
    ),
    asset = data.studio.assets[0];
  expect(data.studio.masterGain).toBe(1.5);
  expect(data.studio.tracks[0].clips[data.studio.scenes[0].id]).toMatchObject({
    kind: 'sample',
    assetId: asset.id,
    trimStart: 0.1,
    trimEnd: 0.85,
    reverse: true,
    gain: 1.2,
    transpose: -7,
  });
  const wave = Buffer.from(asset.data, 'base64');
  expect(wave.toString('ascii', 0, 4)).toBe('RIFF');
  expect(wave.readUInt16LE(22)).toBe(1);
  expect(wave.readUInt16LE(34)).toBe(16);
  expect(wave.readUInt32LE(40)).toBe(wave.length - 44);
  let peak = 0;
  for (let i = 44; i < wave.length; i += 2)
    peak = Math.max(peak, Math.abs(wave.readInt16LE(i)));
  expect(peak).toBeGreaterThan(200);
});
