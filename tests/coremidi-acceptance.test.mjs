import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { measureWave, sourceInfo, verifyPhrase } from '../e2e/platform/coremidi/acceptance.mjs';
import { encodeWav } from '../src/audio/wav.ts';

test('CoreMIDI fixture encodes notes, velocity-zero, channel selection, pedal and CC as exact MIDI 1 UMP words', async (t) => {
  const cc = process.env.CC || 'cc';
  if (spawnSync(cc, ['--version']).error) {
    t.skip('System C compiler unavailable');
    return;
  }
  const d = await mkdtemp(path.join(tmpdir(), 'cf-ump-')),
    output = path.join(d, 'source');
  try {
    const src = fileURLToPath(new URL('../e2e/platform/coremidi/source.c', import.meta.url));
    execFileSync(cc, [
      '-std=c11',
      '-Wall',
      '-Wextra',
      '-Werror',
      src,
      '-o',
      output,
      ...(process.platform === 'darwin'
        ? ['-fblocks','-framework', 'CoreMIDI', '-framework', 'CoreFoundation']
        : []),
    ]);
    assert.equal(
      execFileSync(output, ['--pack'], {
        encoding: 'utf8',
        input: '146 57 39\n146 64 0\n130 69 0\n178 64 127\n178 74 89\n',
      }),
      '20923927\n20924000\n20824500\n20b2407f\n20b24a59\n',
    );
    for (const bad of ['146 57 128', '32 1 2', '146 2 3 extra', '195 24 1'])
      assert.equal(spawnSync(output, ['--pack'], { input: bad }).status, 2);
  } finally {
    await rm(d, { recursive: true, force: true });
  }
});
test('release evidence checks validate actual MIDI project note identities, velocities and paired releases', () => {
  assert.deepEqual(sourceInfo('OK create -123 CHROMAFORGE CoreMIDI Fixture'), {
    uniqueId: -123,
    displayName: 'CHROMAFORGE CoreMIDI Fixture',
  });
  assert.throws(() => sourceInfo('OK 17'));
  const event = (type, v) => ({ event: { type, source: 'midi:source:3', ...v } });
  const project = {
    phrase: {
      layers: [
        {
          events: [
            event('noteOn', { note: 57, id: 'key', velocity: 39 / 127 }),
            event('sustain', { value: 1 }),
            event('noteOff', { note: 57, id: 'key' }),
            event('sustain', { value: 0 }),
          ],
        },
      ],
    },
  };
  assert.equal(verifyPhrase(project, [57], [39]).correctlyPairedReleases, 1);
  assert.throws(() => verifyPhrase(project, [57], [38]));
  project.phrase.layers[0].events[2].event.id = 'stuck';
  assert.throws(() => verifyPhrase(project, [57], [39]));
});
test('audio evidence rejects silence and measures the native-note frequencies in decoded stereo WAV', async () => {
  const rate = 44100,
    pcm = new Int16Array(rate * 2);
  const silent = Buffer.from(await encodeWav([pcm.buffer], rate).arrayBuffer());
  assert.throws(() => measureWave(silent, [69]), /audible/);
  for (let i = 0; i < rate; i++)
    pcm[i * 2] = pcm[i * 2 + 1] = Math.round(6000 * Math.sin((2 * Math.PI * 440 * i) / rate));
  const wave = measureWave(Buffer.from(await encodeWav([pcm.buffer], rate).arrayBuffer()), [69]);
  assert.equal(wave.frames, rate);
  assert.equal(wave.amplitudeByNote[0].hertz, 440);
  assert(wave.amplitudeByNote[0].maximum > 0.17);
});
