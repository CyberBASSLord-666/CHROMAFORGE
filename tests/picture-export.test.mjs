import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync, spawnSync } from 'node:child_process';

const supported = ['python3', 'ffmpeg', 'ffprobe'].every(
  (command) =>
    spawnSync(command, [command === 'python3' ? '--version' : '-version'], { stdio: 'ignore' })
      .status === 0,
);
test(
  'scored movie preserves every decoded video frame and every score sample, pads the short score and refuses overwrite',
  { skip: !supported },
  async () => {
    const dir = await mkdtemp(join(tmpdir(), 'chromaforge-film-'));
    try {
      const picture = 'e2e/fixtures/reference-cue.webm',
        wav = join(dir, 'score.wav'),
        film = join(dir, 'print.mkv');
      const run = (args) => execFileSync('ffmpeg', ['-v', 'error', ...args]);
      run([
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=731:duration=0.5:sample_rate=44100',
        '-c:a',
        'pcm_s24le',
        wav,
      ]);
      execFileSync('python3', ['scripts/score-picture.py', picture, wav, film]);
      const frames = (file) =>
        run(['-i', file, '-map', '0:v:0', '-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-']);
      assert.deepEqual(frames(film), frames(picture));
      const audio = (file) => run(['-i', file, '-map', '0:a:0', '-f', 'f32le', '-']);
      const source = audio(wav),
        printed = audio(film);
      assert.deepEqual(printed.subarray(0, source.length), source);
      assert.ok(printed.length > source.length * 3);
      assert.ok(printed.subarray(source.length).every((b) => b === 0));
      const bytes = await readFile(film);
      assert.notEqual(
        spawnSync('python3', ['scripts/score-picture.py', picture, wav, film]).status,
        0,
      );
      assert.deepEqual(await readFile(film), bytes);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
);
