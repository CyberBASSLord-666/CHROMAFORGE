import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { unzipSync } from 'fflate';
import { emptyPhrase } from '../src/loop/phrase';
import { makeProject, FACTORY_PRESETS } from '../src/model';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyStudio, newTrack } from '../src/studio/model';
import { dismissWavReceipt } from './wav-receipt';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
async function arrange(page: Page) {
  await button(page, 'Studio').click();
  await button(page, 'Arrange').click();
  return page.getByRole('region', { name: 'Song clip editor' });
}
test('moves a recorded passage between two independent projects, renders its WAV and undoes both workspaces', async ({ page, browser }) => {
  test.setTimeout(100000);
  const snare = await readFile('public/multisamples/studio-room-kit/38-snare-1-1.wav');
  const kick = await readFile('public/multisamples/studio-room-kit/36-kick-1-1.wav');
  const studio = emptyStudio(), track = newTrack('sample', 'Studio kick', FACTORY_PRESETS[0]);
  studio.assets = [{ id: 'session-hit', name: 'Kick.wav', data: kick.toString('base64'), mime: 'audio/wav' }];
  track.clips[studio.scenes[0].id] = { kind: 'sample', assetId: 'session-hit' };
  studio.tracks = [track]; studio.arrangement = [{ id: 'intro', sceneId: studio.scenes[0].id, repeats: 1 }];
  const session = makeProject('Kit source', FACTORY_PRESETS[0], emptyPhrase(), defaultMidiSettings(), undefined, studio);
  await page.goto('./?workspace=legacy');
  await button(page, 'Project').click();
  await page.getByLabel('Import project JSON').setInputFiles({
    name: 'source.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(session)),
  });
  await expect(page.getByRole('dialog', {name: 'Project desk'})).toBeHidden();
  const source = await arrange(page);
  await source.getByLabel('Audio file for arrangement').setInputFiles({name:'Live snare.wav',mimeType:'audio/wav',buffer:snare});
  await expect(button(page, 'Audio lane Live snare')).toBeVisible();
  await source.getByLabel('Song range end beat').fill('1');
  await source.getByLabel('Song range start beat').fill('0');
  await button(page,'Copy time').click();
  await source.getByText('Exchange a passage between projects',{exact:true}).click();
  const saved = page.waitForEvent('download');
  await button(page,'Download passage').click();
  const original = await saved;
  expect(original.suggestedFilename()).toMatch(/\.chromapassage\.zip$/);
  const bytes = await readFile((await original.path())!);
  const members = unzipSync(bytes);
  const hash = createHash('sha256').update(snare).digest('hex');
  expect(Buffer.from(members['audio/' + hash + '.wav']).equals(snare)).toBeTruthy();
  const ctx = await browser.newContext();
  try {
    const target = await ctx.newPage();
    await target.goto(page.url());
    const dest = await arrange(target);
    await dest.getByText('Exchange a passage between projects',{exact:true}).click();
    await dest.getByLabel('Portable song passage file').setInputFiles({name:'Saved.chromapassage.zip',mimeType:'application/zip',buffer:bytes});
    await expect(dest.getByText(/Imported passage ready/)).toBeVisible();
    await expect(button(target, 'Audio lane Live snare')).toHaveCount(0);
    await button(target, 'Paste time at cursor').click();
    await expect(button(target, 'Audio lane Live snare')).toBeVisible();
    const exp=target.locator('.studio-exports');
    if (!await exp.getByRole('button',{name:'Render WAV'}).isVisible()) await exp.locator('summary').click();
    await exp.getByLabel('Effects tail').selectOption('0');
    const take=target.waitForEvent('download');
    await button(target, 'Render WAV').click();
    const wave=await take, pcm=await readFile((await wave.path())!);
    expect(pcm.toString('ascii',8,12)).toBe('WAVE');
    expect(pcm.readUInt16LE(34)).toBe(16);
    let peak=0;
    for(let at=pcm.indexOf('data',36)+8;at+1<pcm.length;at+=2) peak=Math.max(peak,Math.abs(pcm.readInt16LE(at)));
    expect(peak).toBeGreaterThan(1000);
    await dismissWavReceipt(target,wave.suggestedFilename());
    await button(target, 'Undo song time edit').click();
    await expect(button(target, 'Audio lane Live snare')).toHaveCount(0);
    await button(target, 'Redo song time edit').click();
    await expect(button(target, 'Audio lane Live snare')).toBeVisible();
    await expect(button(page,'Audio lane Live snare')).toBeVisible();
  } finally { await ctx.close(); }
});
