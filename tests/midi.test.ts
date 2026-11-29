import test from 'node:test';
import assert from 'node:assert/strict';
import { MidiManager } from '../src/midi/manager';
import { decodeMidi } from '../src/midi/protocol';
import { defaultMidiSettings, parseMidiSettings } from '../src/midi/settings';
import type { PerformanceEvent } from '../src/model/types';

class Input extends EventTarget {
  readonly type = 'input';
  state = 'connected';
  openCount = 0;
  closeCount = 0;
  constructor(
    readonly id: string,
    readonly name: string,
  ) {
    super();
  }
  async open() {
    this.openCount++;
    return this;
  }
  async close() {
    this.closeCount++;
    return this;
  }
  send(...data: number[]) {
    this.dispatchEvent(Object.assign(new Event('midimessage'), { data: Uint8Array.from(data) }));
  }
}
class Access extends EventTarget {
  readonly inputs = new Map<string, Input>();
  change(port: Input, state: string) {
    port.state = state;
    this.inputs.set(port.id, port);
    this.dispatchEvent(Object.assign(new Event('statechange'), { port }));
  }
}
const nextTurn = () => new Promise((resolve) => setTimeout(resolve, 0));
function instrument() {
  const events: PerformanceEvent[] = [];
  const flushed: string[] = [];
  const values: Record<string, number> = { heat: 0.5, volume: 0.8, resonance: 0.5 };
  const access = new Access();
  const saved = new Map<string, string>();
  const storage = {
    getItem: (k: string) => saved.get(k) ?? null,
    setItem: (k: string, v: string) => saved.set(k, v),
  };
  const hooks = {
    emit(event: PerformanceEvent) {
      events.push(event);
      if (event.type === 'automation') values[event.target] = event.value;
    },
    getControl: (target: string) => values[target] ?? 0.5,
    releaseSource: (source: string) => flushed.push(source),
  };
  const env = {
    secure: true,
    embedded: false,
    allowed: true,
    storage,
    request: async () => access as unknown as MIDIAccess,
  };
  const manager = new MidiManager(hooks, env);
  return { events, flushed, values, access, manager, hooks, env };
}

test('parses channel messages and full-resolution bend with center and exact endpoints', () => {
  assert.deepEqual(decodeMidi([0x9e, 99, 0]), { kind: 'off', channel: 15, note: 99, value: 0 });
  assert.deepEqual(decodeMidi([0xe0, 0, 0]), { kind: 'bend', channel: 1, value: -1 });
  assert.deepEqual(decodeMidi([0xe0, 0, 64]), { kind: 'bend', channel: 1, value: 0 });
  assert.deepEqual(decodeMidi([0xe0, 127, 127]), { kind: 'bend', channel: 1, value: 1 });
  for (const invalid of [[0x80, 1], [0x90, 128, 10], [0xff], [], [0xfe], [0xb0, 1, -1]]) {
    assert.equal(decodeMidi(invalid), undefined);
  }
});

test('on/off repeated pitches use FIFO identity across channels; routes sustain and pressure', async (t) => {
  const { manager, access, events, flushed } = instrument();
  t.after(() => manager.dispose());
  const port = new Input('device', 'Test controller');
  access.change(port, 'connected');
  await manager.connect();
  assert.equal(manager.getSnapshot().received, false);
  port.send(0x90, 60, 48);
  port.send(0x90, 60, 120);
  port.send(0x91, 60, 90);
  const ons = events.filter((e) => e.type === 'noteOn');
  assert.equal(new Set(ons.map((n) => n.id)).size, 3);
  port.send(0xb0, 64, 127);
  port.send(0x80, 60, 20);
  port.send(0x90, 60, 0);
  port.send(0xd0, 80);
  port.send(0xa1, 60, 44);
  port.send(0xe0, 0, 64);
  port.send(0xb0, 1, 80);
  port.send(0xb0, 64, 0);
  assert.deepEqual(
    events.filter((e) => e.type === 'noteOff').map((e) => e.id),
    ons.slice(0, 2).map((n) => n.id),
  );
  assert.deepEqual(
    events.filter((e) => e.type === 'sustain').map((e) => e.value),
    [1, 0],
  );
  assert.deepEqual(
    events.filter((e) => e.type === 'pressure').map((e) => [e.note, e.value]),
    [
      [undefined, 80 / 127],
      [60, 44 / 127],
    ],
  );
  assert.ok(events.find((e) => e.type === 'mod' && e.value === 80 / 127));
  assert.equal(manager.getSnapshot().received, true);
  manager.setChannel(2);
  assert.deepEqual(flushed.sort(), [ons[0].source, ons[2].source].sort());
  assert.ok(events.find((e) => e.type === 'noteOff' && e.id === ons[2].id));
  events.length = 0;
  port.send(0x90, 61, 90);
  port.send(0x91, 62, 90);
  assert.equal(events.length, 1);
  port.send(0xb1, 120, 0);
  assert.ok(events.find((e) => e.type === 'noteOff' && e.note === 62));
});

test('USB hotplug, actual port names, deliberate selection, rebind and listener disposal', async (t) => {
  const { manager, access, events } = instrument();
  t.after(() => manager.dispose());
  const first = new Input('devA', 'First keyboard'),
    other = new Input('devB', 'Second keyboard');
  await manager.connect();
  assert.equal(manager.getSnapshot().status, 'empty');
  access.change(first, 'connected');
  await nextTurn();
  access.change(other, 'connected');
  await nextTurn();
  assert.deepEqual(
    manager.getSnapshot().inputs.map((x) => x.name),
    [first.name, other.name],
  );
  await manager.connect();
  assert.equal(first.openCount, 1);
  first.send(0x90, 60, 127);
  first.send(0xb0, 64, 127);
  manager.selectInput(other.id);
  await nextTurn();
  assert.ok(events.some((e) => e.type === 'noteOff'));
  assert.ok(events.some((e) => e.type === 'sustain' && e.value === 0));
  assert.equal(manager.getSnapshot().deviceName, other.name);
  access.change(other, 'disconnected');
  await nextTurn();
  assert.equal(manager.getSnapshot().status, 'missing');
  const replacement = new Input(other.id, other.name);
  access.change(replacement, 'connected');
  await nextTurn();
  assert.equal(manager.getSnapshot().status, 'connected');
  assert.equal(manager.getSnapshot().received, false);
  events.length = 0;
  first.send(0x90, 60, 127);
  other.send(0x90, 60, 127);
  replacement.send(0x90, 60, 127);
  assert.equal(events.length, 1);
  manager.dispose();
  events.length = 0;
  replacement.send(0x90, 62, 127);
  access.change(first, 'connected');
  assert.equal(events.length, 0);
});

test('learn/pickup, inversion, range, device & channel specificity, local and project restores', async (t) => {
  const { manager, access, events, values, hooks, env } = instrument();
  t.after(() => manager.dispose());
  const port = new Input('port1', 'Controller');
  access.change(port, 'connected');
  await manager.connect();
  manager.learn('heat');
  port.send(0xb0, 64, 127);
  assert.equal(manager.getSnapshot().learning, 'heat');
  port.send(0xb2, 74, 0);
  assert.equal(manager.getSnapshot().learning, null);
  assert.equal(manager.getSnapshot().bindings[0].channel, 3);
  port.send(0xb2, 74, 20);
  port.send(0xb0, 74, 127);
  assert.equal(values.heat, 0.5);
  port.send(0xb2, 74, 70);
  port.send(0xb2, 74, 108);
  assert.equal(values.heat, 108 / 127);
  values.heat = 0.22;
  port.send(0xb2, 74, 111);
  assert.equal(values.heat, 0.22);
  port.send(0xb2, 74, 27);
  assert.equal(values.heat, 27 / 127);
  manager.updateBinding('heat', { min: 0.2, max: 0.7, inverted: true, pickup: false });
  port.send(0xb2, 74, 0);
  assert.equal(values.heat, 0.7);
  port.send(0xb2, 74, 127);
  assert.equal(values.heat, 0.2);
  const settings = manager.exportSettings();
  const restored = new MidiManager(hooks, env);
  t.after(() => restored.dispose());
  assert.deepEqual(restored.exportSettings(), settings);
  manager.clearBinding('heat');
  assert.equal(manager.getSnapshot().bindings.length, 0);
  manager.restoreSettings(JSON.parse(JSON.stringify(settings)));
  await nextTurn();
  events.length = 0;
  port.send(0xb2, 74, 0);
  assert.equal(events.length, 1);
  assert.equal(values.heat, 0.7);
  const port2 = new Input('port2', 'Another controller');
  access.change(port2, 'connected');
  manager.selectInput(port2.id);
  await nextTurn();
  events.length = 0;
  port2.send(0xb2, 74, 50);
  assert.equal(events.length, 0);
});

test('reports permission, browser capability, secure-context, embed-policy and startup failures', async () => {
  const { hooks, env } = instrument();
  const denied = Object.assign(new Error('Denied'), { name: 'SecurityError' });
  for (const [expected, override] of [
    ['unsupported', { request: undefined }],
    ['insecure', { secure: false }],
    ['blocked', { allowed: false }],
    [
      'denied',
      {
        request: async () => {
          throw denied;
        },
      },
    ],
    [
      'error',
      {
        request: async () => {
          throw new Error('service unavailable');
        },
      },
    ],
  ] as const) {
    const manager = new MidiManager(hooks, { ...env, ...override });
    await manager.connect();
    assert.equal(manager.getSnapshot().status, expected);
    manager.dispose();
  }
});

test('settings importer rejects corrupt, duplicate and unsafe mappings before applying them', () => {
  const binding = {
    cc: 74,
    channel: 1,
    target: 'cutoff',
    min: 0,
    max: 1,
    inverted: false,
    pickup: true,
  };
  const base = {
    ...defaultMidiSettings(),
    profiles: [{ id: 'device', name: 'Controller', bindings: [binding] }],
  };
  assert.deepEqual(parseMidiSettings(base), base);
  for (const invalid of [
    { ...base, version: 2 },
    { ...base, channel: 17 },
    { ...base, profiles: [...base.profiles, ...base.profiles] },
    ...[
      { cc: 64 },
      { cc: 123 },
      { target: '__proto__' },
      { min: NaN },
      { min: 1, max: 0 },
      { channel: 1.5 },
      { pickup: 'yes' },
    ].map((p) => ({
      ...base,
      profiles: [{ ...base.profiles[0], bindings: [{ ...binding, ...p }] }],
    })),
  ])
    assert.throws(() => parseMidiSettings(invalid));
});

test('armed one-shot sample pads keep overlapping synth and pad releases independent', async (t)=>{
  const {manager,access,events}=instrument();
  t.after(()=>manager.dispose());
  const input=new Input('sampler','Simulated pad controller');
  access.change(input,'connected');await manager.connect();
  const attacks:number[]=[];
  input.send(0x90,36,63);
  let stops=0;
  const disarm=manager.routeSamplePads((note,velocity)=>{
    if(note!==36)return false;
    attacks.push(velocity);return true;
  },()=>stops++);
  input.send(0x90,36,114);
  input.send(0x90,52,88);
  disarm();
  input.send(0x80,36,0);
  input.send(0x90,36,0);
  input.send(0x80,52,0);
  assert.deepEqual(attacks,[114/127]);
  assert.equal(stops,1);
  const on=events.filter(e=>e.type==='noteOn'),off=events.filter(e=>e.type==='noteOff');
  assert.deepEqual(on.map(e=>e.note),[36,52]);
  assert.deepEqual(off.map(e=>e.id),on.map(e=>e.id));
});

test('per-device MPE persists selection and reconnects without replaying stale notes or listener duplication', async (t) => {
  const { manager, access, events, hooks, env } = instrument();
  t.after(() => manager.dispose());
  const input = new Input('ribbon', 'Expressive USB controller');
  const other = new Input('conventional', 'Standard keys');
  access.change(input, 'connected');
  access.change(other, 'connected');
  await manager.connect();
  manager.setMpe({mode:'upper',members:4,memberRange:12,managerRange:3});
  const preferences = manager.getSnapshot().mpe;
  input.send(0x9e,62,106);
  input.send(0xee,127,127);
  input.send(0xbf,64,127);
  input.send(0x8e,62,0);
  assert.equal(manager.getSnapshot().mpe,preferences);
  assert.deepEqual(events.filter(e=>e.type==='noteExpression' && e.dimension==='pitch').map(e=>e.value),[0,12]);
  access.change(input,'disconnected');
  await nextTurn();
  assert.deepEqual(manager.getSnapshot().zones,[]);
  const copy = new Input(input.id,input.name);
  access.change(copy,'connected');
  await nextTurn();
  events.length=0;
  input.send(0x9e,66,127);
  copy.send(0x9e,67,127);
  copy.send(0xee,0,0);
  const attacks=events.filter(e=>e.type==='noteOn');
  assert.equal(attacks.length,1);
  assert.equal(attacks[0].note,67);
  assert.equal(events.filter(e=>e.type==='noteExpression' && e.dimension==='pitch').at(-1)?.value,-12);
  const exported=manager.exportSettings();
  const restored=new MidiManager(hooks,env);
  t.after(()=>restored.dispose());
  assert.deepEqual(restored.exportSettings(),exported);
  manager.selectInput(other.id);
  await nextTurn();
  assert.equal(manager.getSnapshot().mpe.mode,'standard');
  manager.restoreSettings(exported);
  await nextTurn();
  assert.deepEqual(manager.getSnapshot().mpe,preferences);
  copy.send(0xbf,120,0);
  assert.equal(manager.getSnapshot().zones[0].side,'upper');
});

test('a controller check follows one selected port through replacement and ends on a source change', async (t) => {
  const { manager, access, events } = instrument();
  t.after(() => manager.dispose());
  assert.equal(manager.startControllerCheck('unspecified'), false);
  const first = new Input('port-A', 'Main keyboard');
  const other = new Input('port-B', 'Other input');
  access.inputs.set(first.id, first);
  access.inputs.set(other.id, other);
  await manager.connect();
  manager.setChannel(1);
  assert.equal(manager.startControllerCheck('external-controller'), true);
  other.send(0x90, 77, 105);
  first.send(0x91, 61, 37);
  assert.ok(!events.some(e => e.type === 'noteOn'));
  access.change(first, 'disconnected');
  await nextTurn();
  first.send(0x81, 61, 0);
  const replacement = new Input(first.id, first.name);
  access.change(replacement, 'connected');
  await nextTurn();
  replacement.send(0x90, 60, 95);
  replacement.send(0x90, 60, 0);
  manager.learn('heat');
  replacement.send(0xb0, 74, 0);
  replacement.send(0xb0, 74, 64);
  replacement.send(0xb0, 74, 118);
  const observed = manager.controllerCheck.report()!;
  assert.deepEqual(observed.midiLearn, { learned: [{ target: 'heat', channel: 1, cc: 74 }], moved: ['heat'] });
  assert.deepEqual(observed.channels, [1, 2]);
  assert.deepEqual(observed.notes.velocityRange, [37, 95]);
  assert.equal(observed.notes.interruptedByDisconnect, 1);
  assert.equal(observed.notes.paired, 1);
  assert.equal(observed.connection.messagesAfterReconnect, 5);
  manager.selectInput(other.id);
  await nextTurn();
  other.send(0x90, 65, 90);
  assert.equal(manager.controllerCheck.report()!.messages, 6);
  assert.equal(manager.controllerCheck.report()!.status, 'finished');
  assert.equal(manager.startControllerCheck('virtual-or-simulated'), true);
  manager.restoreSettings(manager.exportSettings());
  assert.equal(manager.controllerCheck.report()!.endReason, 'MIDI settings were restored');
});
