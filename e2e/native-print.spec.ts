import { test, expect } from '@playwright/test';
import { unzipSync, strFromU8 } from 'fflate';
import { readFile } from 'node:fs/promises';
import { encodeWav } from '../src/audio/wav';
import { startPrintFixture } from './native-print-server';

test('desktop print carries native parameters into the portable project and retrieves the exact WAV', async ({
  page,
  baseURL,
}) => {
  const key = 'browser-acceptance-token-for-print';
  const input = Buffer.from(
    await encodeWav([new Int16Array(4410 * 2).fill(1200).buffer], 44100).arrayBuffer(),
  );
  const output = Buffer.from(
    await encodeWav([new Int16Array(4410 * 2).fill(600).buffer], 44100).arrayBuffer(),
  );
  const fixture = await startPrintFixture(baseURL!, key, output);
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(fixture.origin + '/?workspace=legacy#native=' + key);
    await page.getByRole('button', { name: 'Timeline', exact: true }).click();
    expect(new URL(page.url()).hash).toBe('');
    const panel = page.locator('details.native-print');
    await panel.locator(':scope > summary').click();
    await panel
      .getByLabel('Input WAV')
      .setInputFiles({ name: 'Dry.wav', mimeType: 'audio/wav', buffer: input });
    await panel.locator('.native-params > summary').click();
    await panel.getByRole('slider', { name: 'Gain' }).fill('0.5');
    await panel.getByRole('button', { name: 'Render plug-in WAV' }).click();
    await expect(panel.getByRole('status').last()).toContainText('Print ready');
    expect(fixture.requests).toContain('GET /native/v1/plugin');
    expect(fixture.prints).toHaveLength(1);
    const [print] = fixture.prints;
    expect(print.headers.authorization).toBe('Bearer ' + key);
    expect(print.headers['content-type']).toBe('audio/wav');
    expect(JSON.parse(String(print.headers['x-chromaforge-parameters']))).toEqual({ gain: 0.5 });
    expect(print.body).toEqual(input);
    await panel.getByRole('button', { name: 'Place print at cursor' }).click();
    await expect(panel.getByRole('button', { name: 'Added to timeline' })).toBeDisabled();
    await panel.getByRole('button', { name: 'Reset plug-in parameters' }).click();
    await panel.getByLabel('Recall settings from a print').selectOption({ index: 1 });
    await expect(panel.getByRole('slider', { name: 'Gain' })).toHaveValue('0.5');
    await panel.getByRole('button', { name: 'Open printed WAV' }).click();
    const receipt = page.getByRole('dialog', { name: 'Your WAV recording' });
    const download = page.waitForEvent('download');
    await receipt.getByRole('link', { name: 'Download WAV', exact: true }).click();
    expect(await readFile((await (await download).path())!)).toEqual(output);
    await receipt.getByRole('button', { name: 'Close dialog' }).click();
    await page.getByRole('button', { name: 'Project', exact: true }).click();
    const save = page.waitForEvent('download');
    await page.getByRole('button', { name: /Export JSON/ }).click();
    const portable = JSON.parse(await readFile((await (await save).path())!, 'utf8'));
    const project = JSON.parse(
      strFromU8(unzipSync(Buffer.from(portable.archive, 'base64'))['project.json']),
    );
    expect(project.timeline.tracks[0].takes[0].nativePrint).toMatchObject({
      id: 'print-test-gain',
      parameters: { gain: 0.5 },
    });
    expect(JSON.stringify(project)).not.toContain(key);
  } finally {
    await fixture.close();
  }
});
test('web edition explains how to open the companion, without trying a local network port', async ({
  page,
}) => {
  const traffic: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/native/v1/')) traffic.push(request.url());
  });
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: 'Timeline', exact: true }).click();
  await page.locator('details.native-print > summary').click();
  await expect(page.getByRole('link', { name: 'Download desktop package' })).toBeVisible();
  expect(traffic).toEqual([]);
});
