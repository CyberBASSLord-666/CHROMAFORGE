import assert from 'node:assert/strict';
import test from 'node:test';
import { LocalMidiOutput } from '../src/midi/output';
class Port {
  name = 'Test synth';
  state = 'connected';
  opens = 0;
  closes = 0;
  failing = false;
  data: number[][] = [];
  constructor(public id: string) {}
  async open() {
    this.opens++;
    return this;
  }
  async close() {
    this.closes++;
    return this;
  }
  send(bytes: number[]) {
    if (this.failing || this.state !== 'connected') throw Error('driver unavailable');
    this.data.push(bytes);
  }
  get midi() {
    return this as unknown as MIDIOutput;
  }
}
const key = (id: string, source = 'keys') => ({
  type: 'noteOn' as const,
  id,
  source,
  note: 60,
  velocity: 0.5,
});
const up = (id: string) => ({ type: 'noteOff' as const, id, source: 'keys', note: 60 });

test('hardware sends are opt-in and emit matched local keys, expression and channel-scoped cleanup', async () => {
  const io = new LocalMidiOutput(),
    p = new Port('a');
  io.setPorts([p.midi]);
  io.send(key('pre'));
  assert.equal(p.opens, 0);
  assert.deepEqual(p.data, []);
  io.setChannel(4);
  await io.select('a');
  io.send(up('pre'));
  io.send(key('hardware', 'midi:loop:4'));
  io.send(key('player', 'phrase:1'));
  assert.deepEqual(p.data, []);
  io.send(key('one'));
  io.send(key('two'));
  io.send(key('two'));
  io.send({ type: 'sustain', value: 1, source: 'keys' });
  io.send(up('one'));
  io.send({ type: 'bend', value: -1, source: 'keys' });
  io.send({ type: 'bend', value: 1, source: 'keys' });
  io.send({ type: 'mod', value: 0.5, source: 'keys' });
  io.send({ type: 'pressure', value: 1, note: 60, source: 'keys' });
  io.send({ type: 'pressure', value: 1, source: 'keys' });
  assert.deepEqual(p.data, [
    [0x93, 60, 64],
    [0x93, 60, 64],
    [0xb3, 64, 127],
    [0x83, 60, 0],
    [0xe3, 0, 0],
    [0xe3, 127, 127],
    [0xb3, 1, 64],
    [0xa3, 60, 127],
    [0xd3, 127],
  ]);
  io.setChannel(6);
  assert.ok(p.data.some((m) => m.join() === '179,120,0'));
  const n = p.data.length;
  io.send(up('two'));
  assert.equal(p.data.length, n);
  io.send(key('fresh'));
  io.panic(true);
  assert.ok(p.data.some((m) => m.join() === '181,64,0'));
  assert.ok(p.data.some((m) => m.join() === '133,60,0'));
  io.dispose();
  assert.equal(p.closes, 1);
});
test('unplugged ports re-arm only on explicit selection and clear the former channel before playing', async () => {
  const io = new LocalMidiOutput(),
    p = new Port('a');
  io.setPorts([p.midi]);
  io.setChannel(12);
  await io.select('a');
  io.send(key('held'));
  p.state = 'disconnected';
  io.setPorts([]);
  assert.equal(io.snapshot().selected, '');
  p.state = 'connected';
  io.setPorts([p.midi]);
  io.send(key('disarmed'));
  assert.equal(p.data.length, 1);
  io.setChannel(5);
  await io.select('a');
  assert.ok(p.data.some((m) => m.join() === '187,120,0'));
  io.send(key('new'));
  assert.deepEqual(p.data.at(-1), [148, 60, 64]);
  p.failing = true;
  assert.doesNotThrow(() => io.send(up('new')));
  assert.equal(io.snapshot().selected, '');
  assert.match(io.snapshot().message, /stopped responding/);
  io.dispose();
});
test('a late open cannot enable a cancelled output or overwrite a newly chosen port', async () => {
  const io = new LocalMidiOutput(),
    a = new Port('slow'),
    b = new Port('current');
  let unblock!: () => void;
  a.open = async () => {
    await new Promise<void>((r) => (unblock = r));
    return a;
  };
  io.setPorts([a.midi, b.midi]);
  const slow = io.select('slow');
  await io.select('current');
  unblock();
  await slow;
  io.send(key('only'));
  assert.deepEqual(a.data, []);
  assert.equal(a.closes, 1);
  assert.equal(b.data.length, 1);
  assert.equal(io.snapshot().selected, 'current');
  io.dispose();
});
