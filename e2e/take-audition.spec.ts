import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const rate = 16000,
  seconds = 4;
function sample(frame: number, channel: number, alternate: boolean) {
  return Math.round(
    (alternate ? 17000 : 8500) *
      Math.sin((2 * Math.PI * (channel ? 330 : 220) * (frame + 1)) / rate),
  );
}
function wave(alternate: boolean) {
  const frames = rate * seconds,
    data = Buffer.alloc(44 + frames * 4);
  data.write('RIFF');
  data.writeUInt32LE(data.length - 8, 4);
  data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(2, 22);
  data.writeUInt32LE(rate, 24);
  data.writeUInt32LE(rate * 4, 28);
  data.writeUInt16LE(4, 32);
  data.writeUInt16LE(16, 34);
  data.write('data', 36);
  data.writeUInt32LE(frames * 4, 40);
  for (let i = 0; i < frames; i++)
    for (let ch = 0; ch < 2; ch++) data.writeInt16LE(sample(i, ch, alternate), 44 + i * 4 + ch * 2);
  return data;
}
test('audition an uncomped source on a muted track from a keyboard cursor and held waveform, release and recover', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Timeline', exact: true }).click();
  const recorder = page.getByRole('region', { name: 'Timeline take recorder' });
  const editor = page.getByRole('region', { name: 'Timeline editor' });
  await editor.getByText('Session & track settings', { exact: true }).click();
  await editor.getByLabel('Session length in beats').fill('16');
  await editor.getByRole('button', { name: 'Set length' }).click();
  for (const [name, alternate] of [
    ['Previous.wav', false],
    ['Comp.wav', true],
  ] as const) {
    await recorder
      .getByLabel('Import timeline audio file')
      .setInputFiles({ name, mimeType: 'audio/wav', buffer: wave(alternate) });
    await expect(
      editor.getByLabel('Take lane', {exact: true}).getByRole('option').filter({ hasText: name }),
    ).toHaveCount(1);
  }
  await editor.getByLabel('Take lane', {exact: true}).selectOption({ label: '1 · Previous.wav' });
  await editor.getByRole('button', { name: 'Mute track', exact: true }).click();
  await editor.getByLabel('Cursor beat', { exact: true }).fill('1');
  await editor.getByRole('button', { name: 'Seek', exact: true }).click();
  const audition = editor.getByRole('region', { name: 'Audition selected take' });
  const status = audition.getByRole('status');
  const label = await status.innerText();
  const second = Number(/source ([\d.]+) s/.exec(label)![1]);
  const start = Math.round(second * rate);
  await page.evaluate(() => {
    const win = window as unknown as { takeProbes: { length: number; samples: number[][] }[] };
    win.takeProbes = [];
    const native = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      const b = this.buffer;
      if (b?.sampleRate === 16000 && b.numberOfChannels === 2 && b.length > 1450) {
        win.takeProbes.push({
          length: b.length,
          samples: [13, 205, 1281].map((i) => [b.getChannelData(0)[i], b.getChannelData(1)[i]]),
        });
      }
      return native.apply(this, args);
    };
  });
  const probes = () =>
    page.evaluate(
      () =>
        (window as unknown as { takeProbes: { length: number; samples: number[][] }[] }).takeProbes,
    );
  await audition.getByRole('button', { name: 'Audition take from cursor' }).press('Enter');
  await expect.poll(async () => (await probes()).length).toBe(1);
  const played = (await probes())[0];
  expect(played.length).toBe(rate * 3);
  for (const [n, frame] of [13, 205, 1281].entries())
    for (const ch of [0, 1])
      expect(played.samples[n][ch]).toBeCloseTo(sample(start + frame, ch, false) / 32768, 6);
  await page.keyboard.press('Escape');
  await expect(audition.getByRole('button', { name: 'Audition take from cursor' })).toBeVisible();
  await editor.getByRole('checkbox', { name: 'Scrub take lanes' }).check();
  const lane = editor.getByRole('button', { name: 'Scrub take Previous.wav', exact: true });
  await lane.scrollIntoViewIfNeeded();
  const rect = (await lane.boundingBox())!;
  await page.mouse.move(rect.x + rect.width * 0.15, rect.y + rect.height / 2);
  await page.mouse.down();
  try {
    await expect.poll(async () => (await probes()).length).toBeGreaterThan(1);
    await page.mouse.move(rect.x + rect.width * 0.3, rect.y + rect.height / 2, { steps: 8 });
    await expect.poll(async () => (await probes()).length).toBeGreaterThan(2);
  } finally {
    await page.mouse.up();
  }
  await expect(audition.getByRole('button', { name: 'Audition take from cursor' })).toBeVisible();
  await expect(editor.getByRole('button', { name: 'Mute track', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export timeline WAV', exact: true }).click(),
  ]);
  const data = await readFile((await download.path())!);
  const payload = data.indexOf('data', 36) + 8;
  expect(payload).toBeGreaterThanOrEqual(44);
  expect(data.length).toBeGreaterThan(100000);
  expect(data.subarray(payload).every((byte) => byte === 0)).toBe(true);
});
