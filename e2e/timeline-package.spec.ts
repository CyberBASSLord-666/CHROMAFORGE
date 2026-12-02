import { test, expect } from '@playwright/test';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { zipSync, unzipSync } from 'fflate';
import { makeProject, FACTORY_PRESETS, exportProject } from '../src/model';
import { emptyPhrase } from '../src/loop/phrase';
import { emptyTimeline, addTimelineTake } from '../src/timeline/model';
import { defaultMidiSettings } from '../src/midi/settings';
test('a three-minute stereo take survives a portable package transfer between two independent browser profiles', async ({
  page,
  browser,
}) => {
  test.setTimeout(120000);
  const rate = 24000,
    frames = rate * 180,
    buffer = Buffer.alloc(44 + frames * 4),
    digest = (b: Buffer) => createHash('sha256').update(b).digest('hex');
  buffer.write('RIFF');
  buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(2, 22);
  buffer.writeUInt32LE(rate, 24);
  buffer.writeUInt32LE(rate * 4, 28);
  buffer.writeUInt16LE(4, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(frames * 4, 40);
  // A quiet bed with a strong distinct ending. The tail must survive the transfer exactly.
  for (let pos = 44; pos < buffer.length; pos += 4) {
    buffer.writeInt16LE((pos >> 3) % 1003, pos);
    buffer.writeInt16LE(-((pos >> 4) % 483), pos + 2);
  }
  const id = digest(buffer),
    name = 'Three minute transfer';
  const timeline = addTimelineTake(
    emptyTimeline(),
    null,
    {
      id,
      name: 'Room.wav',
      bytes: buffer.length,
      frames,
      channels: 2,
      sampleRate: rate,
      duration: 180,
    },
    0,
  );
  const p = makeProject(
    name,
    FACTORY_PRESETS[0],
    emptyPhrase(),
    defaultMidiSettings(),
    undefined,
    undefined,
    undefined,
    timeline,
  );
  const doc = Buffer.from(exportProject(p)),
    manifest = Buffer.from(
      JSON.stringify({
        format: 'chromaforge.package',
        version: 1,
        projectSha256: digest(doc),
        audio: [id],
      }),
    );
  const scratch = await mkdtemp(join(tmpdir(), 'cf-package-')),
    path = join(scratch, 'room.chromaforge');
  const ctx = await browser.newContext({
    baseURL: test.info().project.use.baseURL,
  });
  try {
    await writeFile(
      path,
      zipSync(
        {
          'manifest.json': manifest,
          'project.json': doc,
          ['audio/' + id + '.wav']: buffer,
        },
        { level: 0 },
      ),
    );
    await page.goto('/?workspace=legacy');
    const project = page.getByRole('button', { name: 'Project', exact: true });
    await project.click();
    await page.getByLabel('Import portable project bundle').setInputFiles(path);
    await expect(
      page.getByRole('dialog', { name: 'Project desk' }),
    ).not.toBeVisible({ timeout: 30000 });
    await project.click();
    await expect(page.getByLabel('Session name')).toHaveValue(name);
    await page
      .getByRole('button', { name: 'Save project', exact: true })
      .click();
    await expect(
      page.getByRole('button', { name: new RegExp(name) }),
    ).toBeVisible();
    await page.reload();
    await project.click();
    await expect(page.getByLabel('Session name')).toHaveValue(name);
    const saving = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export project bundle' }).click();
    const saved = await saving;
    const out = join(scratch, 'export.chromaforge');
    await saved.saveAs(out);
    const restored = unzipSync(await readFile(out));
    expect(digest(Buffer.from(restored['audio/' + id + '.wav']))).toBe(id);
    const second = await ctx.newPage();
    await second.goto('/?workspace=legacy');
    await second.getByRole('button', { name: 'Project', exact: true }).click();
    await second
      .getByLabel('Import portable project bundle')
      .setInputFiles(out);
    await expect(
      second.getByRole('dialog', { name: 'Project desk' }),
    ).not.toBeVisible({ timeout: 30000 });
    await second.getByRole('button', { name: 'Project', exact: true }).click();
    await expect(second.getByLabel('Session name')).toHaveValue(name);
  } finally {
    await ctx.close();
    await rm(scratch, { recursive: true, force: true });
  }
});
