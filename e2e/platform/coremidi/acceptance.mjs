import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import path from 'node:path';
import { expect } from '@playwright/test';

const button = (p, name) => p.getByRole('button', { name, exact: true });
const namePattern = /^OK create (-?\d+) (.+)$/;
export function sourceInfo(reply) {
  const m = namePattern.exec(reply);
  assert(m, 'CoreMIDI must report a numeric unique ID and its actual OS display name.');
  assert(m[2].includes('CHROMAFORGE'), 'Unexpected system source name.');
  return { uniqueId: Number(m[1]), displayName: m[2] };
}
export function verifyPhrase(project, expectedNotes, velocities) {
  const events = project.phrase.layers.flatMap((row) => row.events).map((e) => e.event);
  const attacks = events.filter((e) => e.type === 'noteOn'),
    releases = events.filter((e) => e.type === 'noteOff');
  assert.deepEqual(
    attacks.map((e) => e.note),
    expectedNotes,
  );
  assert.deepEqual(
    attacks.map((e) => Math.round(e.velocity * 127)),
    velocities,
  );
  assert.equal(new Set(attacks.map((e) => e.source)).size, 1);
  assert(attacks.every((e) => e.source.startsWith('midi:')));
  assert.deepEqual(releases.map((e) => e.id).sort(), attacks.map((e) => e.id).sort());
  const pedal = events.filter((e) => e.type === 'sustain');
  assert(
    pedal.some((e) => e.value === 1) && pedal.some((e) => e.value === 0),
    'Both pedal edges must reach the phrase.',
  );
  return {
    notes: expectedNotes,
    velocities,
    correctlyPairedReleases: releases.length,
    pedal: pedal.map((e) => e.value),
    source: attacks[0].source,
  };
}
export function measureWave(bytes, notes) {
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
  assert.equal(bytes.toString('ascii', 8, 12), 'WAVE');
  assert.equal(bytes.readUInt32LE(4), bytes.length - 8);
  let fmt = 0,
    data = 0,
    payload = 0;
  for (let at = 12; at + 8 <= bytes.length; ) {
    const chunk = bytes.toString('ascii', at, at + 4),
      n = bytes.readUInt32LE(at + 4);
    assert(at + 8 + n <= bytes.length);
    if (chunk === 'fmt ') fmt = at + 8;
    if (chunk === 'data') {
      data = at + 8;
      payload = n;
    }
    at += 8 + n + (n & 1);
  }
  assert(fmt && data && payload % 4 === 0);
  assert.equal(bytes.readUInt16LE(fmt), 1);
  assert.equal(bytes.readUInt16LE(fmt + 2), 2);
  assert.equal(bytes.readUInt16LE(fmt + 14), 16);
  const rate = bytes.readUInt32LE(fmt + 4),
    frames = payload / 4;
  assert(rate >= 8000 && rate <= 192000 && frames > rate * 0.2);
  let energy = 0,
    peak = 0;
  for (let i = 0; i < frames * 2; i++) {
    const v = bytes.readInt16LE(data + 2 * i) / 32768;
    energy += v * v;
    peak = Math.max(peak, Math.abs(v));
  }
  const rms = Math.sqrt(energy / (2 * frames));
  assert(peak > 0.005 && rms > 0.0005, 'The synth output must contain audible signal.');
  const amplitudeByNote = notes.map((note) => {
    const hz = 440 * 2 ** ((note - 69) / 12),
      size = 2048;
    const real = Float64Array.from(
      { length: size },
      (_, j) =>
        Math.cos((2 * Math.PI * hz * j) / rate) * (0.5 - 0.5 * Math.cos((2 * Math.PI * j) / size)),
    );
    const imag = Float64Array.from(
      { length: size },
      (_, j) =>
        Math.sin((2 * Math.PI * hz * j) / rate) * (0.5 - 0.5 * Math.cos((2 * Math.PI * j) / size)),
    );
    let maximum = 0;
    for (let frame = 0; frame + size <= frames; frame += size) {
      let x = 0,
        y = 0;
      for (let j = 0; j < size; j++) {
        const v = bytes.readInt16LE(data + 4 * (frame + j)) / 32768;
        x += v * real[j];
        y += v * imag[j];
      }
      maximum = Math.max(maximum, (4 * Math.hypot(x, y)) / size);
    }
    assert(maximum > 0.0002, 'Expected pitched energy near MIDI note ' + note);
    return { note, hertz: hz, maximum };
  });
  return {
    sha256: createHash('sha256').update(bytes).digest('hex'),
    bytes: bytes.length,
    sampleRate: rate,
    frames,
    peak,
    rms,
    amplitudeByNote,
  };
}
function nativeSource(binary, trace) {
  const child = spawn(binary, [], { stdio: ['pipe', 'pipe', 'pipe'] });
  const iterator = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let err = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (line) => {
    err += line;
  });
  async function reply() {
    let timer;
    try {
      const line = await Promise.race([
        iterator.next(),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(Error('CoreMIDI fixture timed out: ' + err)), 10000);
        }),
      ]);
      assert(!line.done, 'CoreMIDI fixture exited: ' + err);
      trace.push({ time: Date.now(), from: 'CoreMIDI', message: line.value });
      assert(line.value.startsWith('OK '), line.value);
      return line.value;
    } finally {
      clearTimeout(timer);
    }
  }
  async function command(line) {
    trace.push({ time: Date.now(), from: 'test', message: line });
    child.stdin.write(line + '\n');
    return reply();
  }
  return {
    ready: () => reply(),
    command,
    async send(...bytes) {
      const expectWord = ((0x20000000 | (bytes[0] << 16) | (bytes[1] << 8) | bytes[2]) >>> 0)
        .toString(16)
        .padStart(8, '0');
      assert.equal(await command('send ' + bytes.join(' ')), 'OK send ' + expectWord);
    },
    async close() {
      if (child.exitCode === null && !child.signalCode) {
        try {
          await command('quit');
        } catch {
        } finally {
          child.stdin.end();
          child.kill();
        }
      }
      if (err) trace.push({ from: 'native stderr', message: err });
    },
  };
}
export async function testCoreMidi({ page, root, work, base, evidence, evidenceDir }) {
  assert.equal(process.platform, 'darwin', 'Native CoreMIDI acceptance requires macOS.');
  assert.equal(evidence.runtime.webMidi, 'function');
  const binary = path.join(work, 'coremidi-source');
  const src = path.join(root, 'e2e/platform/coremidi/source.c');
  const clang = execFileSync('xcrun', ['--sdk', 'macosx', '--find', 'clang'], {
    encoding: 'utf8',
  }).trim();
  execFileSync(
    clang,
    [
      '-std=c11',
      '-fblocks',
      '-mmacosx-version-min=12.0',
      '-O2',
      '-Wall',
      '-Wextra',
      '-Werror',
      '-isysroot',
      execFileSync('xcrun', ['--sdk', 'macosx', '--show-sdk-path'], { encoding: 'utf8' }).trim(),
      src,
      '-framework',
      'CoreMIDI',
      '-framework',
      'CoreFoundation',
      '-o',
      binary,
    ],
    { stdio: 'inherit' },
  );
  const trace = [],
    details = {};
  evidence.nativeMidi = details;
  details.method =
    'CoreMIDI virtual source, native MIDI 1.0 UMP into the macOS MIDI server, released application UI in branded Chrome headless; real browser MIDI permission granted through Playwright';
  details.macos = execFileSync('sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim();
  details.compiler = execFileSync(clang, ['--version'], { encoding: 'utf8' }).split('\n')[0];
  details.fixtureSha256 = createHash('sha256')
    .update(await readFile(src))
    .digest('hex');
  const source = nativeSource(binary, trace);
  const panel = page.getByRole('dialog', { name: 'MIDI connections' }),
    input = panel.getByLabel('Input device'),
    voices = page.getByTestId('synth-voice-count');
  const heat = page.locator('[role=slider][aria-label=Heat]');
  async function chooseEndPoint(name) {
    const option = input.locator('option').filter({ hasText: name });
    await expect(option.filter({ hasText: /^(?!.*\(offline\)).*$/ })).toHaveCount(1, {
      timeout: 18000,
    });
    const connected = option.filter({ hasText: /^(?!.*\(offline\)).*$/ });
    const id = await connected.getAttribute('value');
    assert(id);
    const auto = (await input.inputValue()) === id;
    if (!auto) await input.selectOption(id);
    await expect(panel.getByRole('button', { name: 'Learn', exact: true })).toBeEnabled();
    return { browserId: id, automaticSelection: auto };
  }
  async function learn() {
    await panel.getByLabel('Sound control').selectOption('heat');
    await button(panel, 'Learn').click();
    await source.send(0xb2, 74, 0);
    await expect(panel.getByText('CC 74 · Ch 3', { exact: true })).toBeVisible();
    await source.send(0xb2, 74, 127);
    await expect(heat).toHaveAttribute('aria-valuenow', '100');
    await source.send(0xb2, 74, 89);
    await expect(heat).toHaveAttribute('aria-valuenow', '70');
  }
  async function finishTake(name, notes) {
    const file = path.join(evidenceDir, name + '.wav');
    const [d] = await Promise.all([
      page.waitForEvent('download'),
      button(page, 'Finish WAV').click(),
    ]);
    await d.saveAs(file);
    const receipt = page.getByRole('dialog', { name: 'Your WAV recording' });
    await button(receipt, 'Close dialog').click();
    return measureWave(await readFile(file), notes);
  }
  try {
    assert.equal(await source.ready(), 'OK ready');
    details.initialSource = sourceInfo(await source.command('create'));
    // Recent Chrome gates even ordinary notes behind its MIDI device permission.
    // Grant via BrowserContext's real browser permission store on this loopback origin.
    await page.context().grantPermissions(['midi', 'midi-sysex'], { origin: base });
    details.permission = await page.evaluate(async () => ({
      standard: (await navigator.permissions.query({ name: 'midi', sysex: false })).state,
      systemExclusive: (await navigator.permissions.query({ name: 'midi', sysex: true })).state,
    }));
    assert.equal(details.permission.standard, 'granted');
    await button(page, 'Start audio').click();
    await expect(button(page, 'Audio on')).toBeVisible();
    await button(page, 'Connect MIDI').click();
    const name = details.initialSource.displayName;
    details.initialConnection = await chooseEndPoint(name);
    await panel.getByLabel('Listen on').selectOption('3');
    await source.send(0x90, 74, 103);
    await delay(180);
    await expect(voices).toHaveText('0 voices');
    await source.send(0x80, 74, 0);
    await learn();
    await button(panel, 'Close dialog').click();
    const looper = page.getByRole('region', { name: 'Phrase looper' });
    await looper.getByLabel('Loop length').selectOption('8');
    await button(looper, 'Record').click();
    await expect(looper.locator('.cf-loop-state')).toHaveText('Recording');
    await button(page, 'Record WAV').click();
    await expect(button(page, 'Finish WAV')).toBeVisible();
    const notes = [57, 64, 69],
      velocities = [39, 78, 116];
    for (const [i, n] of notes.entries()) await source.send(0x92, n, velocities[i]);
    await expect(voices).toHaveText('3 voices');
    await source.send(0xb2, 64, 127);
    await delay(180);
    for (const [i, n] of notes.entries()) await source.send(i === 1 ? 0x92 : 0x82, n, 0);
    // Longer than the factory patch's 1.1s release; the held pedal must keep all voices.
    await delay(1400);
    await expect(voices).toHaveText('3 voices');
    await source.send(0xb2, 64, 0);
    await delay(100);
    await button(looper, 'Stop phrase').click();
    await expect(voices).toHaveText('0 voices', { timeout: 9000 });
    details.firstTake = await finishTake('native-chord', notes);
    await button(page, 'Project').click();
    const desk = page.getByRole('dialog', { name: 'Project desk' });
    const [exported] = await Promise.all([
      page.waitForEvent('download'),
      button(desk, 'Export JSON').click(),
    ]);
    const file = path.join(evidenceDir, 'native-phrase.json');
    await exported.saveAs(file);
    const doc = JSON.parse(await readFile(file, 'utf8'));
    details.phrase = verifyPhrase(doc, notes, velocities);
    await button(desk, 'Close dialog').click();
    await source.send(0x92, 67, 95);
    await expect(voices).toHaveText('1 voice');
    await source.send(0xb2, 64, 127);
    await source.send(0x82, 67, 0);
    await button(page, name).click();
    assert.equal(await source.command('drop'), 'OK drop');
    await expect(panel.getByText('Device disconnected', { exact: true })).toBeVisible({
      timeout: 18000,
    });
    await expect(voices).toHaveText('0 voices', { timeout: 9000 });
    details.recreatedSource = sourceInfo(await source.command('create'));
    assert.deepEqual(details.recreatedSource, details.initialSource);
    details.reconnection = await chooseEndPoint(name);
    const stable = details.reconnection.browserId === details.initialConnection.browserId;
    details.sameWebMidiId = stable;
    if (stable) await expect(panel.getByText('CC 74 · Ch 3', { exact: true })).toBeVisible();
    else await learn(); // Real backends may expose a new Web MIDI port identity.
    // Verify that the selected device's learned binding survives a full page reload.
    await page.reload();
    await button(page, 'Start audio').click();
    await button(page, 'Connect MIDI').click();
    const restored = await chooseEndPoint(name);
    assert.equal(restored.browserId, details.reconnection.browserId);
    await expect(panel.getByText('CC 74 · Ch 3', { exact: true })).toBeVisible();
    await expect(panel.getByLabel('Listen on')).toHaveValue('3');
    await source.send(0xb2, 74, 0);
    await source.send(0xb2, 74, 127);
    await expect(heat).toHaveAttribute('aria-valuenow', '100');
    await button(panel, 'Close dialog').click();
    await button(page, 'Record WAV').click();
    await expect(button(page, 'Finish WAV')).toBeVisible();
    const second = [72, 79];
    await source.send(0x92, 72, 69);
    await source.send(0x92, 79, 110);
    await expect(voices).toHaveText('2 voices');
    await delay(450);
    await source.send(0x82, 72, 0);
    await source.send(0x92, 79, 0);
    await expect(voices).toHaveText('0 voices', { timeout: 9000 });
    details.secondTake = await finishTake('native-reconnected', second);
    assert.notEqual(details.firstTake.sha256, details.secondTake.sha256);
    assert.equal(await source.command('loopback'), 'OK loopback');
    await button(page, name).click();
    await panel.getByText('MIDI return-path test', { exact: true }).click();
    for (const [field, expected] of [
      ['Test output', 'CHROMAFORGE Probe Send'],
      ['Return input', 'CHROMAFORGE Probe Return'],
    ]) {
      const select = panel.getByLabel(field, { exact: true });
      const option = select.locator('option').filter({ hasText: expected });
      await expect(option).toHaveCount(1, { timeout: 18000 });
      await select.selectOption(await option.getAttribute('value'));
    }
    await button(panel, 'Measure MIDI round trip').click();
    await expect(panel.getByText('All 16 probes returned.', { exact: true })).toBeVisible({
      timeout: 18000,
    });
    const measured = await panel
      .locator('.midi-probe-results')
      .evaluate((list) =>
        Object.fromEntries(
          Array.from(list.querySelectorAll('dt'), (title) => [
            title.textContent,
            title.nextElementSibling?.textContent,
          ]),
        ),
      );
    assert.equal(measured.Returned, '16 of 16 sent (16 planned)');
    assert.equal(measured['Duplicate echoes'], '0');
    for (const field of ['Median round trip', '95th percentile', 'Timing spread (p95 − p5)']) {
      assert(Number.isFinite(parseFloat(measured[field])) && parseFloat(measured[field]) >= 0);
    }
    details.roundTrip = {
      method:
        'Real CoreMIDI virtual destination to separate CoreMIDI return source; no physical cable.',
      ...measured,
    };
    await writeFile(
      path.join(evidenceDir, 'coremidi-round-trip.json'),
      JSON.stringify(details.roundTrip, null, 2),
    );
    await panel.getByText('Per-note expression (MPE)', { exact: true }).click();
    await panel.getByLabel('Expression mode').selectOption('lower');
    await panel.getByLabel('Finger bend range').selectOption('12');
    await button(panel, 'Close dialog').click();
    await button(page, 'Record WAV').click();
    await expect(button(page, 'Finish WAV')).toBeVisible();
    await source.send(0x91, 60, 100);
    await source.send(0x92, 69, 100);
    await expect(voices).toHaveText('2 voices');
    await delay(500);
    await source.send(0xe1, 127, 127);
    await source.send(0xb1, 74, 108);
    await source.send(0xd2, 90, 0);
    await delay(500);
    await source.send(0xb0, 64, 127);
    await source.send(0x81, 60, 0);
    await source.send(0x92, 69, 0);
    await delay(1300);
    await expect(voices).toHaveText('2 voices');
    await source.send(0xb0, 64, 0);
    await expect(voices).toHaveText('0 voices', { timeout: 9000 });
    details.mpeTake = await finishTake('native-mpe-duet', [60, 69, 72]);
    evidence.checks.push(
      'Captured an MPE chord, member bend/slide/pressure and manager sustain from CoreMIDI into the downloaded stereo WAV',
      'Measured all 16 tagged MIDI round trips over a native CoreMIDI destination and return endpoint',
      'Chrome selected the OS-published virtual MIDI source by its real CoreMIDI display name',
      'Received MIDI channel 3 notes, distinct velocities, sustain, note-on zero, note-off and CC74; channel 1 was filtered',
      'Disposing the endpoint cleared pedal-held voices; recreated source was bound, learned assignment survived reload and produced a second audible WAV',
    );
  } finally {
    await source.close();
    await writeFile(
      path.join(evidenceDir, 'coremidi-transcript.json'),
      JSON.stringify(trace, null, 2),
    );
  }
}
