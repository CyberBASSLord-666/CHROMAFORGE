import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, copyFile, writeFile, readFile, rm } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

test('local desktop player retains its project origin and refuses a port owned by another service', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'chroma player '));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(path.join(dir, 'scripts'));
  await mkdir(path.join(dir, 'dist'));
  const player = path.join(dir, 'scripts/play.mjs');
  await copyFile(new URL('../scripts/play.mjs', import.meta.url), player);
  await writeFile(path.join(dir, 'dist/index.html'), '<title>CHROMAFORGE</title>');
  const other = createServer((_, res) => res.end('another server'));
  other.listen(0, '127.0.0.1');
  await once(other, 'listening');
  const port = String(other.address().port);
  const receipt = path.join(dir, 'opened-address.txt');
  const opener = process.platform === 'darwin' ? 'open' : 'xdg-open';
  await writeFile(path.join(dir, opener), '#!/bin/sh\nprintf "%s" "$1" > "$CHROMA_OPEN_LOG"\n', {
    mode: 0o700,
  });
  const run = (...args) =>
    spawn(process.execPath, [player, ...args], {
      env: {
        ...process.env,
        PORT: port,
        PATH: dir + path.delimiter + process.env.PATH,
        CHROMA_OPEN_LOG: receipt,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  try {
    const occupied = run('--open');
    const [code] = await once(occupied, 'exit');
    assert.equal(code, 1);
  } finally {
    other.closeAllConnections();
    await new Promise((done) => other.close(done));
  }
  const server = run();
  const stopped = once(server, 'exit');
  try {
    const [message] = await once(server.stdout, 'data');
    assert.match(String(message), new RegExp('127.0.0.1:' + port));
    const url = 'http://127.0.0.1:' + port;
    assert.equal(await (await fetch(url)).text(), '<title>CHROMAFORGE</title>');
    const stamp = await fetch(url + '/.well-known/chromaforge-build');
    assert.match(await stamp.text(), /^[a-f0-9]{64}$/);
    if (process.platform !== 'win32') {
      const second = run('--open');
      assert.equal((await once(second, 'exit'))[0], 0);
      for (let i = 0; i < 40; i++) {
        const opened = await readFile(receipt, 'utf8').catch(() => null);
        if (opened === url) break;
        await delay(25);
      }
      assert.equal(await readFile(receipt, 'utf8'), url);
    }
  } finally {
    server.kill();
    await stopped;
  }
});
