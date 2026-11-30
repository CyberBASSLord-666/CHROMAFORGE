import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MidiClockInput, MidiClockSender, outputWallTime } from '../src/midi/clock';

function rig() {
  let now = 1,
    clears = 0;
  const bytes: { msg: number[]; t?: number }[] = [],
    errors: string[] = [];
  const port = {
    send(data: Iterable<number>, t?: number) {
      bytes.push({ msg: [...data], t });
    },
    clear() {
      clears++;
    },
  };
  const sender = new MidiClockSender(
    (m) => errors.push(m),
    () => now,
  );
  return {
    bytes,
    errors,
    sender,
    port,
    get clears() {
      return clears;
    },
    set now(t: number) {
      now = t;
    },
  };
}
test('arrangement output schedules 24 clocks/quarter through a tempo step and ends at its audio timestamp', () => {
  const r = rig(),
    map = (b: number) => 1000 + 500 * Math.min(1, b) + 250 * Math.max(0, b - 1);
  r.sender.attach(r.port);
  r.sender.begin();
  r.sender.window(0, 0.33, map);
  assert.deepEqual(r.bytes, []);
  r.sender.arm(true);
  r.sender.window(0, 0.4, map);
  r.sender.window(0.4, 1, map);
  r.sender.window(1, 2, map);
  r.sender.finish(map(2));
  assert.deepEqual(r.bytes[0], { msg: [250], t: 1000 });
  assert.deepEqual(
    r.bytes.filter((e) => e.msg[0] === 248).map((e) => e.t),
    Array.from({ length: 48 }, (_, i) => map(i / 24)),
  );
  assert.deepEqual(r.bytes.at(-1), { msg: [252], t: 1750 });
  r.now = 1800;
  r.sender.stop();
  assert.equal(r.clears, 0);
});
test('late arm, queued section replacement, panic, and port removal stop the old clock', () => {
  const r = rig(),
    m = (b: number) => 1000 + b * 500;
  r.sender.attach(r.port);
  r.sender.arm(true);
  r.sender.begin();
  r.sender.window(39.98, 40.5, m);
  assert.deepEqual(
    r.bytes.slice(0, 2).map((v) => v.msg),
    [[242, 32, 1], [251]],
  );
  r.sender.finish(m(40.25));
  assert.equal(r.clears, 1);
  assert.deepEqual(r.bytes.at(-1), { msg: [252], t: m(40.25) });
  r.sender.stop();
  assert.equal(r.clears, 2);
  assert.deepEqual(r.bytes.at(-1)?.msg, [252]);
  r.sender.begin();
  r.sender.window(0, 0.5, m);
  r.sender.attach();
  const count = r.bytes.length;
  assert.equal(r.clears, 3);
  r.sender.window(0.5, 1, m);
  assert.equal(r.bytes.length, count);
});
test('hardware-clock failure reports the disconnection and prevents future sends', () => {
  const r = rig();
  r.sender.attach({
    clear() {},
    send() {
      throw Error('unavailable');
    },
  });
  r.sender.arm(true);
  r.sender.begin();
  r.sender.window(0, 1, (b) => 1000 + b);
  r.sender.window(1, 2, (b) => 1000 + b);
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0], /Reconnect/);
});
test('incoming clock measures tempo and jitter without starting playback until explicit opt-in', () => {
  const io = new MidiClockInput(),
    commands: { kind: string; beat: number }[] = [];
  io.bind((cmd) => {
    commands.push(cmd);
  });
  io.receive([250], 0);
  for (let i = 0; i < 32; i++) io.receive([248], i * 20);
  assert.deepEqual(commands, []);
  assert.equal(io.snapshot().bpm, 125);
  assert.equal(io.snapshot().jitterMs, 0);
  io.receive([248], 600);
  for (let i = 32; i < 48; i++) io.receive([248], i * 20);
  assert.equal(io.snapshot().rejected, 1);
  io.follow(true);
  io.receive([252], 1000);
  io.receive([242, 32, 1], 1000);
  io.receive([251], 1000);
  assert.equal(commands.at(-1)?.beat, 40);
  assert.equal(commands.at(-1)?.kind, 'continue');
  io.receive([250], 1000);
  assert.deepEqual(commands.at(-1), { kind: 'start', beat: 0 });
  io.reset();
  assert.equal(commands.at(-1)?.kind, 'stop');
  assert.equal(io.snapshot().follow, false);
  assert.equal(io.snapshot().ticks, 0);
  assert.equal(io.receive([144, 60, 100], 1000), false);
  io.dispose();
});
test('Web MIDI timestamps map the audible output frame onto the monotonic browser clock', () => {
  const ctx = {
    currentTime: 10,
    getOutputTimestamp: () => ({ contextTime: 9.98, performanceTime: 950 }),
    baseLatency: 0.01,
    outputLatency: 0.02,
  } as unknown as AudioContext;
  assert.ok(Math.abs(outputWallTime(ctx, 10.18, 1000) - 1150) < 1e-8);
  assert.ok(
    Math.abs(
      outputWallTime(
        { ...ctx, getOutputTimestamp: undefined } as unknown as AudioContext,
        10.2,
        1000,
      ) - 1230,
    ) < 1e-8,
  );
});

test('a browser output without clear cancels unsent clocks on panic and never re-starts hardware afterward', async () => {
  const messages: number[][] = [];
  const sender = new MidiClockSender((m) => {
    throw Error(m);
  });
  sender.attach({
    send(data: Iterable<number>) {
      messages.push([...data]);
    },
  });
  sender.arm(true);
  sender.begin();
  const now = performance.now();
  sender.window(0, 0.125, (b) => now + 25 + 500 * b);
  assert.deepEqual(messages, []);
  sender.stop();
  await new Promise((done) => setTimeout(done, 110));
  assert.deepEqual(messages, [[252]]);
  sender.begin();
  const t = performance.now() + 15;
  sender.window(0, 1 / 24, (b) => t + b * 500);
  await new Promise((done) => setTimeout(done, 50));
  assert.deepEqual(messages.slice(-2), [[250], [248]]);
  sender.stop();
});

test('position, continue and pulse keep wire order when their shared deadline passes during scheduling', () => {
  let now = 999;
  const messages: number[][] = [];
  const sender = new MidiClockSender((reason) => assert.fail(reason), () => now);
  sender.attach({ send: (data) => messages.push(Array.from(data)) });
  sender.arm(true);
  sender.begin();
  let scheduled = 0;
  sender.window(40, 40 + 1 / 24, () => {
    if (++scheduled === 2) now = 1001;
    return 1000;
  });
  assert.deepEqual(messages, [[0xf2, 32, 1], [0xfb], [0xf8]]);
  sender.stop();
  assert.deepEqual(messages.at(-1), [0xfc]);
});
