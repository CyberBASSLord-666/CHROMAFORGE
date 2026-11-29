import test from 'node:test';
import assert from 'node:assert/strict';
import { MidiOutputHub } from '../src/midi/outputHub';
import { StudioMidiOutput } from '../src/midi/studioOutput';
import { LocalMidiOutput } from '../src/midi/output';
import { newTrack } from '../src/studio/model';
import { FACTORY_PRESETS } from '../src/model/presets';
import { parseMidiDestination } from '../src/studio/midiDestination';
class Driver {
  id = 'test-11';
  name = 'Named hardware';
  state = 'connected';
  opens = 0;
  closes = 0;
  clears = 0;
  sent: { bytes: number[]; at?: number }[] = [];
  scheduled: { bytes: number[]; at: number }[] = [];
  constructor(public now = () => 0) {}
  async open() {
    this.opens++;
    return this;
  }
  async close() {
    this.closes++;
    return this;
  }
  send(bytes: number[], at?: number) {
    if (this.state !== 'connected') throw Error('disconnected');
    this.sent.push({ bytes: [...bytes], at });
    if (at !== undefined && at > this.now()) this.scheduled.push({ bytes: [...bytes], at });
  }
  clear() {
    this.clears++;
    this.scheduled = [];
  }
  get port() {
    return this as unknown as MIDIOutput;
  }
}
const phraseTrack = (id: string, ch = 3) => ({
  ...newTrack('synth', id, FACTORY_PRESETS[0]),
  id,
  midiOut: { portId: 'test-11', portName: 'Named hardware', channel: ch },
});
const on = (id: string, note = 60) => ({
  type: 'noteOn' as const,
  source: 'notes',
  id,
  note,
  velocity: 0.73,
});
const off = (id: string, note = 60) => ({ type: 'noteOff' as const, source: 'notes', id, note });
test('late arm chases held and pedal-latched notes, expression and pending output; shared pitches have one final release', async () => {
  let now = 50;
  const d = new Driver(() => now),
    out = new StudioMidiOutput(new MidiOutputHub(() => now)),
    t = phraseTrack('one');
  out.setPorts(new Map([[d.id, d.port]]));
  out.setTracks([t]);
  out.begin();
  out.event(t.id, { type: 'sustain', source: 'notes', value: 1 }, 10);
  out.event(t.id, on('a'), 11);
  out.event(t.id, off('a'), 25);
  out.event(t.id, on('b', 63), 30);
  out.event(t.id, { type: 'bend', source: 'notes', value: 0.5 }, 45);
  out.event(t.id, { type: 'pressure', source: 'notes', value: 0.35, note: 63 }, 75);
  assert.deepEqual(d.sent, []);
  await out.arm(t.id);
  assert.ok(d.sent.some((m) => m.bytes.join() === '146,60,93'));
  assert.ok(d.sent.some((m) => m.bytes.join() === '130,60,0'));
  assert.ok(d.sent.some((m) => m.bytes.join() === '146,63,93'));
  assert.ok(d.sent.some((m) => m.bytes.join() === '226,0,96'));
  assert.ok(d.scheduled.some((m) => m.bytes.join() === '162,63,44' && m.at === 75));
  now = 100;
  d.sent = [];
  out.event(t.id, on('c', 63), 110);
  out.event(t.id, off('b', 63), 120);
  out.event(t.id, off('c', 63), 130);
  assert.deepEqual(
    d.sent.map((x) => [x.bytes[0], x.at]),
    [
      [0x82, 110],
      [0x92, 110],
      [0x82, 130],
    ],
  );
  out.stop();
  assert.deepEqual(d.scheduled, []);
  assert.ok(d.sent.some((m) => m.bytes.join() === '178,120,0'));
  out.dispose();
});
test('multiple hardware tracks share a port with isolated channels; scene replacement retracts only superseded messages', async () => {
  let now = 1;
  const d = new Driver(() => now),
    out = new StudioMidiOutput(new MidiOutputHub(() => now)),
    a = phraseTrack('a', 2),
    b = phraseTrack('b', 3);
  out.setPorts(new Map([[d.id, d.port]]));
  out.setTracks([a, b]);
  await out.arm('a');
  await out.arm('b');
  assert.equal(d.opens, 1);
  out.begin();
  out.event('a', on('x'), 50);
  out.event('b', on('y', 64), 55);
  out.event('a', off('x'), 100);
  out.cutAt('a', 65);
  assert.ok(d.scheduled.some((m) => m.bytes[0] === 0x91 && m.at === 50));
  assert.ok(d.scheduled.some((m) => m.bytes[0] === 0x92 && m.at === 55));
  assert.ok(!d.scheduled.some((m) => m.at === 100));
  out.disarm('a');
  assert.equal(d.closes, 0);
  assert.ok(d.scheduled.some((m) => m.bytes[0] === 0x92));
  out.setTracks([a, { ...b, mute: true }]);
  assert.equal(d.scheduled.length, 0);
  now = 58;
  out.setTracks([a, b]);
  assert.ok(d.sent.some((m) => m.bytes.join() === '146,64,93' && m.at === undefined));
  d.state = 'disconnected';
  out.setPorts(new Map());
  assert.equal(out.snapshot().b.state, 'off');
  const replacement = new Driver(() => now);
  out.setPorts(new Map([[d.id, replacement.port]]));
  assert.equal(replacement.sent.length, 0);
  out.setTracks([{ ...a, midiOut: { ...a.midiOut, channel: 8 } }, b]);
  await out.arm('a');
  assert.ok(
    replacement.sent.some((m) => m.bytes.join() === '178,120,0'),
    'reset old output channel before reuse',
  );
  out.stop();
  out.dispose();
});
test('live keyboard ownership takes priority and the clock retains future packets when a phrase track is disarmed', async () => {
  const output = new LocalMidiOutput(),
    d = new Driver(() => performance.now());
  output.setPorts([d.port]);
  await output.select(d.id);
  const h = output.studio;
  h.setTracks([phraseTrack('a', 1), phraseTrack('b', 2)]);
  await h.arm('a');
  assert.equal(h.snapshot().a.state, 'off');
  await h.arm('b');
  output.setClockEnabled(true);
  output.clock.begin();
  h.begin();
  const start = performance.now() + 200;
  output.clock.window(0, 0.15, (beat) => start + beat * 500);
  h.event('b', on('pulse'), start + 20);
  h.disarm('b');
  assert.ok(d.scheduled.some((m) => m.bytes[0] === 0xf8));
  assert.ok(!d.scheduled.some((m) => m.bytes[0] === 0x91));
  await h.arm('b');
  output.setChannel(2);
  assert.equal(h.snapshot().b.state, 'off');
  output.dispose();
  assert.equal(d.opens, 1);
  assert.equal(d.closes, 1);
  assert.throws(() => parseMidiDestination({ portId: 'a', portName: 'n', channel: 0 }));
});

test('an audio-clock anchor preserves sixteenth-note phase across a transient output timestamp jump and follows sustained drift', async () => {
  const { HardwareTimebase } = await import('../src/midi/outputTime');
  let now = 0,
    offset = 57;
  const context = {
    get currentTime() {
      return now / 1000;
    },
  } as BaseAudioContext;
  const timeline = new HardwareTimebase(
    () => now,
    (_ctx, frame) => frame * 1000 + offset,
  );
  const due: number[] = [];
  for (let i = 0; i < 32; i++) {
    now = i * 125;
    offset = i === 8 ? 180 : 57;
    due.push(timeline.at(context, i * 0.125 + 0.07));
  }
  assert.ok(due.every((t, i) => i === 0 || Math.abs(t - due[i - 1] - 125) < 1));
  offset = 120;
  now += 600;
  timeline.reset();
  assert.equal(timeline.at(context, 5), 5120);
});

test('MPE output defers pedal-held note-off on the wire, preserves edited tail timbre, and retires a disconnected zone on port reuse', async () => {
  const { TrackOutputState } = await import('../src/midi/trackOutputState');
  const d = new Driver();
  const out = new StudioMidiOutput(new MidiOutputHub(() => 0));
  const normal = phraseTrack('ordinary', 2);
  const lower = {
    ...phraseTrack('mpe', 1),
    midiOut: { ...phraseTrack('mpe', 1).midiOut, mpe: true },
  };
  out.setPorts(new Map([[d.id, d.port]]));
  out.setTracks([lower, normal]);
  await out.arm(lower.id);
  await out.arm(normal.id);
  assert.equal(out.snapshot()[normal.id].state, 'off');
  assert.ok(d.sent.some((p) => p.bytes.join() === '176,6,15'));
  const state = new TrackOutputState(true);
  const bytes: number[][] = [],
    write = (b: number[]) => bytes.push(b);
  const pedal = (value: number) => ({ type: 'sustain' as const, source: 'notes', value });
  state.apply(on('notes'), write);
  state.apply(pedal(1), write);
  state.apply(off('notes'), write);
  state.apply(
    {
      type: 'noteExpression',
      source: 'notes',
      id: 'notes',
      note: 60,
      dimension: 'slide',
      value: 1,
    },
    write,
  );
  assert.ok(bytes.some((b) => b.join() === '177,74,127'));
  assert.ok(!bytes.some((b) => b[0] === 0x81));
  const duplicate: number[][] = [];
  state.chase((b) => duplicate.push(b));
  assert.ok(!duplicate.some((b) => b[0] === 0x81));
  state.apply(pedal(0), write);
  assert.deepEqual(bytes.slice(-2), [
    [0x81, 60, 0],
    [0xb0, 64, 0],
  ]);
  d.sent = [];
  out.begin();
  out.stop();
  assert.ok(!d.sent.some((p) => p.bytes.join() === '176,6,0'));
  out.disarm(lower.id);
  assert.ok(d.sent.some((p) => p.bytes.join() === '176,6,0'));
  await out.arm(lower.id);
  d.state = 'disconnected';
  out.setPorts(new Map());
  const replacement = new Driver();
  out.setPorts(new Map([[d.id, replacement.port]]));
  await out.arm(normal.id);
  const resumed = replacement.sent.map((p) => p.bytes.join());
  const disabled = resumed.indexOf('176,6,0');
  assert.ok(disabled >= 0);
  assert.ok(resumed.slice(0, disabled).includes('191,120,0'));
  assert.ok(resumed.lastIndexOf('177,6,' + normal.patch.bendRange) > disabled);
  out.dispose();
});
