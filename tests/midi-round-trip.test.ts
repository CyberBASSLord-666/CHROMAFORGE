import assert from 'node:assert/strict';
import test from 'node:test';
import { MidiRoundTrip, roundTripStats } from '../src/midi/roundTrip';
class ReturnInput extends EventTarget {
  id = 'return';
  name = 'Loop';
  state = 'connected';
  connection = 'closed';
  closes = 0;
  opens = 0;
  async open() {
    this.opens++;
    return this;
  }
  async close() {
    this.closes++;
    return this;
  }
  return(bytes: number[], time: number) {
    const event = Object.assign(new Event('midimessage'), { data: Uint8Array.from(bytes) });
    Object.defineProperty(event, 'timeStamp', { value: time });
    this.dispatchEvent(event);
  }
}
test('timing report gives median, nearest-rank p95 and 5th–95th spread for unique matched probes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = 1000,
    closed = 0;
  const monitor = new MidiRoundTrip(() => now),
    input = new ReturnInput();
  const events: number[][] = [];
  const start = () =>
    monitor.start(
      input as unknown as MIDIInput,
      () => ({
        ready: Promise.resolve(),
        send: (bytes) => events.push(bytes),
        close: () => {
          closed++;
        },
      }),
      () => false,
    );
  await start();
  for (let i = 0; i < 16; i++) {
    const msg = events[i];
    assert.ok(msg && msg[0] === 0xaf);
    assert.ok(monitor.isProbe(input.id, msg));
    assert.ok(!monitor.isProbe('other', msg));
    const sent = now;
    now += 30;
    if (i !== 5) input.return(msg, sent + 4 + i);
    if (i === 4) input.return(msg, sent + 5 + i);
    input.return([0x90, msg[1], msg[2]], now);
    now += 30;
    t.mock.timers.tick(60);
  }
  assert.equal(monitor.snapshot().status, 'running');
  t.mock.timers.tick(900);
  const result = monitor.snapshot();
  assert.equal(result.sent, 16);
  assert.equal(result.received, 15);
  assert.equal(result.duplicates, 1);
  assert.deepEqual([result.median, result.p95, result.spread], [12, 19, 15]);
  assert.equal(closed, 1);
  assert.equal(input.closes, 1);
  now += 3000;
  assert.equal(monitor.isProbe(input.id, events[0]), false);
  assert.deepEqual(roundTripStats([]), {});
  assert.deepEqual(roundTripStats([6, 2, 8, 4]), { median: 5, p95: 8, spread: 6 });
});
test('missing echo, failed send, cancelled open and device disconnection leave no future probe traffic', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const failure of ['send', 'open', 'cancel', 'disconnect', 'missing'] as const) {
    const test = new MidiRoundTrip(),
      input = new ReturnInput();
    let closed = 0,
      sent = 0;
    let ready: () => void = () => {};
    const job = test.start(
      input as unknown as MIDIInput,
      () => ({
        ready:
          failure === 'open'
            ? Promise.reject(Error('denied'))
            : failure === 'cancel'
              ? new Promise<void>((r) => (ready = r))
              : Promise.resolve(),
        send: () => {
          sent++;
          if (failure === 'send') throw Error('unplugged');
        },
        close: () => closed++,
      }),
      () => true,
    );
    if (failure === 'cancel') {
      test.cancel();
      ready();
    }
    await job;
    if (failure === 'disconnect') input.state = 'disconnected';
    for (let i = 0; i < 40; i++) t.mock.timers.tick(100);
    assert.equal(closed, 1);
    assert.equal(input.closes, 0);
    assert.equal(
      test.snapshot().status,
      failure === 'cancel' ? 'cancelled' : failure === 'missing' ? 'finished' : 'error',
    );
    assert.equal(test.snapshot().received, 0);
    assert.equal(
      sent,
      failure === 'missing' ? 16 : failure === 'open' || failure === 'cancel' ? 0 : 1,
    );
  }
});
