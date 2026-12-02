import { expect, test, type Page } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { dismissWavReceipt } from './wav-receipt';

const rate = 44100,
  frames = 2 * rate,
  fade = Math.round(0.006 * rate);
const cases = [
  { name: 'stereo', channels: 2, pan: 0, safe: false },
  { name: 'mono-center', channels: 1, pan: 0, safe: false },
  { name: 'mono-left', channels: 1, pan: -1, safe: false },
  { name: 'mono-right', channels: 1, pan: 1, safe: false },
  { name: 'stereo-silent-edges', channels: 2, pan: 0, safe: true },
] as const;
type Fixture = (typeof cases)[number];

function stimulus(c: Fixture) {
  const bytes = Buffer.alloc(44 + frames * c.channels * 2);
  bytes.write('RIFF');
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(c.channels, 22);
  bytes.writeUInt32LE(rate, 24);
  bytes.writeUInt32LE(rate * c.channels * 2, 28);
  bytes.writeUInt16LE(c.channels * 2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(bytes.length - 44, 40);
  let state = 0x7ca14531;
  for (let i = 0; i < frames; i++)
    for (let ch = 0; ch < c.channels; ch++) {
      // Integer LCG, two independently modulated carriers, isolated channel silences,
      // and discontinuous boundaries exercise transfer across the complete source.
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      const t = i / rate;
      let v = Math.round(
        13700 *
          Math.sin(2 * Math.PI * ((ch ? 431 : 179) * t + (ch ? 148 : 213) * t * t) + ch * 0.59) +
          8400 * Math.sin(2 * Math.PI * (ch ? 1193 : 689) * t + 0.72) +
          (state / 0x100000000 - 0.5) * 5200,
      );
      if ((ch === 0 && i >= 24091 && i < 26501) || (ch === 1 && i >= 46257 && i < 48005)) v = 0;
      if (i === 0) v = ch ? -19733 : 16442;
      if (i === frames - 1) v = ch ? 18222 : -16000;
      if (c.safe && (i < fade || i >= frames - fade)) v = 0;
      bytes.writeInt16LE(v, 44 + 2 * (i * c.channels + ch));
    }
  return bytes;
}
async function render(page: Page, kind: 'mix' | 'track') {
  const panel = page.getByRole('region', { name: 'Timeline export' });
  await panel.getByLabel('Timeline export format').selectOption(kind);
  const [save] = await Promise.all([
    page.waitForEvent('download'),
    panel.getByRole('button', { name: 'Export timeline WAV' }).click(),
  ]);
  await dismissWavReceipt(page, save.suggestedFilename());
  return readFile((await save.path())!);
}
function wavData(raw: Buffer) {
  let pos = 12;
  while (pos + 8 <= raw.length) {
    const size = raw.readUInt32LE(pos + 4);
    if (raw.toString('ascii', pos, pos + 4) === 'data')
      return raw.subarray(pos + 8, pos + 8 + size);
    pos += 8 + size + (size % 2);
  }
  throw Error('Missing WAV data');
}
test('same-rate Timeline WAV transfer preserves independent channels and verifies both output formats against the source', async ({
  browser,
  baseURL,
}, info) => {
  test.setTimeout(90000);
  const archive = info.outputPath('neutrality');
  await mkdir(archive, { recursive: true });
  const failures: string[] = [];
  for (const c of cases) {
    const context = await browser.newContext({ baseURL });
    try {
      const page = await context.newPage();
      await page.goto('./?workspace=legacy');
      await page.getByRole('button', { name: 'Timeline', exact: true }).click();
      const source = stimulus(c);
      const input = page.getByRole('region', { name: 'Timeline take recorder' });
      await input
        .getByLabel('Import timeline audio file')
        .setInputFiles({ name: c.name + '.wav', mimeType: 'audio/wav', buffer: source });
      await expect(input.getByRole('status')).toContainText('added at beat');
      await page.getByText('Session & track settings', { exact: true }).click();
      await page.getByLabel('Session length in beats').fill('4');
      await page.getByRole('button', { name: 'Set length', exact: true }).click();
      await expect(page.getByLabel('Track gain', { exact: true })).toHaveValue('1');
      await expect(page.getByLabel('Track pan', { exact: true })).toHaveValue('0');
      if (c.pan !== 0) {
        await page.getByLabel('Track pan', { exact: true }).fill(String(c.pan));
        await page.getByRole('button', { name: 'Apply track settings', exact: true }).click();
      }
      await page.getByText('Project audio & storage', { exact: true }).click();
      const [original] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', { name: 'Download original WAV', exact: true }).click(),
      ]);
      await dismissWavReceipt(page, original.suggestedFilename());
      expect((await readFile((await original.path())!)).equals(source)).toBe(true);
      const stem = await render(page, 'track'),
        mix = await render(page, 'mix');
      await Promise.all(
        [
          ['source', source],
          ['stem', stem],
          ['mix', mix],
        ].map(([name, blob]) =>
          writeFile(join(archive, c.name + '-' + name + '.wav'), blob as Buffer),
        ),
      );
      const floats = wavData(stem),
        ints = wavData(mix);
      expect(stem.readUInt32LE(24)).toBe(rate);
      expect(mix.readUInt32LE(24)).toBe(rate);
      expect(stem.readUInt16LE(20)).toBe(3);
      expect(stem.readUInt16LE(34)).toBe(32);
      expect(mix.readUInt16LE(20)).toBe(1);
      expect(mix.readUInt16LE(34)).toBe(16);
      expect(floats.length).toBe(frames * 8);
      expect(ints.length).toBe(frames * 4);
      let floatErrors = 0,
        pcmErrors = 0;
      for (let i = 0; i < frames; i++)
        for (let ch = 0; ch < 2; ch++) {
          const src =
            source.readInt16LE(44 + 2 * (i * c.channels + (c.channels === 1 ? 0 : ch))) / 32768;
          const angle = ((c.pan + 1) * Math.PI) / 4;
          const level =
            c.channels === 2
              ? 1
              : c.pan === 1
                ? ch === 0
                  ? 0
                  : 1
                : ch === 0
                  ? Math.cos(angle)
                  : Math.sin(angle);
          const env = Math.min(i / fade, (frames - 1 - i) / fade, 1);
          const want = Math.fround(
            src * level * (env === 1 ? 1 : 0.5 - 0.5 * Math.cos(Math.PI * env)),
          );
          const sample = i * 2 + ch;
          if (floats.readFloatLE(sample * 4) !== want) floatErrors++;
          if (ints.readInt16LE(sample * 2) !== Math.round(want * 32768)) pcmErrors++;
        }
      if (floatErrors || pcmErrors)
        failures.push(
          c.name +
            ' · ' +
            floatErrors +
            ' float / ' +
            pcmErrors +
            ' PCM16 differing channel samples',
        );
    } finally {
      await context.close();
    }
  }
  expect(failures).toEqual([]);
});
