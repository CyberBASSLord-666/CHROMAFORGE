import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LiveDeviceRouter, liveDevicePlan } from '../src/devices/live';
import { CHROMATIC_MAP, DEVICE_EXAMPLES, newNode, parseMidiDevice, type DeviceNode, type MidiDeviceProgram } from '../src/devices/program';
import { renderDevice } from '../src/devices/render';
import { collectNotes } from '../src/editor/sequence';
import type { Layer } from '../src/loop/phrase';
import type { PerformanceEvent } from '../src/model/types';

function graph(...nodes: DeviceNode[]): MidiDeviceProgram {
  return parseMidiDevice({ format: 'chromaforge.midi-device', version: 1, id: 'tested', name: 'Test', nodes,
    output: nodes.at(-1)?.id ?? 'phrase' });
}
function attacks(keys: number[]): Layer {
  const layer: Layer = { id: 'a', events: [] };
  keys.forEach((note, i) => {
    const input = { id: 'k' + i, source: 'keys', note };
    layer.events.push({ beat: i / 32, event: { ...input, type: 'noteOn', velocity: .7 } },
      { beat: i / 32 + .025, event: { ...input, type: 'noteOff' } });
  });
  return layer;
}
function voices(program: MidiDeviceProgram, keys: number[]) {
  return collectNotes(renderDevice(program, attacks(keys), 4)).map(n => n.pitch);
}
const scale = { kind: 'scale', id: 'scale', inputs: ['phrase'], root: 0, scale: 'Major', map: CHROMATIC_MAP } as const;

test('scale snapping resolves ties down and searches within MIDI bounds; chromatic maps transpose with the root', () => {
  const node = parseMidiDevice({ ...DEVICE_EXAMPLES[0], nodes: [scale], output: 'scale' }).nodes[0];
  assert.equal(node.kind, 'scale');
  assert.deepEqual(voices(graph(node), [0, 61, 63, 127]), [0, 60, 62, 127]);
  assert.deepEqual(voices(graph({ ...node, root: 1, scale: 'Whole tone' }), [0, 126, 127]), [1, 125, 127]);
  assert.deepEqual(voices(graph({ ...node, scale: 'Chromatic' }), [0, 61, 127]), [0, 61, 127]);
  const map: (number | null)[] = [...CHROMATIC_MAP]; map[0] = 4; map[1] = null; map[10] = 11;
  assert.deepEqual(voices(graph({ ...node, root: 2, scale: 'Custom map', map }), [0, 2, 14, 15, 62]), [1, 6, 18, 66]);
  for (const bad of [{ root: 12 }, { scale: '__proto__' }, { map: [1, 2] }, { map: Array(12).fill(12) }])
    assert.throws(() => graph({ ...node, ...bad } as DeviceNode));
});

test('seeded random shifts match live and rendered notes including chords, boundaries and repeated attacks', () => {
  const random: DeviceNode = { kind: 'random', id: 'choose', inputs: ['phrase'], seed: 71, chance: 65, range: 8, direction: 'both' };
  const shape: DeviceNode = { kind: 'chord', id: 'chord', inputs: ['choose'], intervals: [-12, 0, 7] };
  const program = graph(random, shape), keys = [0, 127, ...Array<number>(50).fill(60)], layer = attacks(keys);
  const expected = voices(program, keys), router = new LiveDeviceRouter(), received: number[] = [], active = new Set<string>();
  function play() {
    received.length = 0;
    router.use(program, 0, 120);
    for (const item of layer.events) router.route(item.event, item.beat / 2, 120, item.beat, e => {
      if (e.type === 'noteOn') { assert.ok(!active.has(e.id)); active.add(e.id); received.push(e.note); }
      if (e.type === 'noteOff') assert.ok(active.delete(e.id));
    });
    assert.equal(active.size, 0);
    assert.deepEqual(received, expected);
  }
  play(); play();
  assert.deepEqual(voices(graph({ ...random, chance: 0 }), keys), keys);
  const up = voices(graph({ ...random, chance: 100, direction: 'up' }), keys);
  const down = voices(graph({ ...random, chance: 100, direction: 'down' }), keys);
  assert.equal(up[1], 127); assert.equal(down[0], 0);
  assert.ok(up.every((n, i) => keys[i] === 127 || n > keys[i] && n <= keys[i] + 8));
  assert.ok(down.every((n, i) => keys[i] === 0 || n < keys[i] && n >= keys[i] - 8));
  assert.notDeepEqual(voices(graph({ ...random, seed: 70 }, shape), keys), expected);
  assert.deepEqual(voices(parseMidiDevice(JSON.parse(JSON.stringify(program))), keys), expected);
});

test('overlapping chords preserve independent note identities, poly pressure and sustained member expression', () => {
  const chord = graph({ kind: 'chord', id: 'stack', inputs: ['phrase'], intervals: [0, 3, 7] });
  const router = new LiveDeviceRouter();
  router.use(chord, 0, 120);
  function send(e: PerformanceEvent) {
    const result: PerformanceEvent[] = [];
    router.route(e, 0, 120, 0, v => result.push(v));
    return result;
  }
  const a = { source: 'mpe1', note: 60, id: 'a', type: 'noteOn' as const, velocity: .9 };
  const b = { ...a, note: 63, id: 'b' };
  const left = send(a), right = send(b);
  assert.deepEqual(left.map(n => n.note), [60, 63, 67]); assert.deepEqual(right.map(n => n.note), [63, 66, 70]);
  assert.equal(new Set([...left, ...right].map(n => n.id)).size, 6);
  send({ type: 'sustain', source: a.source, value: 1 });
  assert.deepEqual(send({ ...a, type: 'noteOff' }).map(n => n.id), left.map(n => n.id));
  assert.deepEqual(send({ ...a, type: 'noteExpression', dimension: 'slide', value: .6 }).map(n => n.id), left.map(n => n.id));
  assert.deepEqual(send({ type: 'pressure', source: a.source, note: b.note, value: .4 }).map(n => n.note), [63, 66, 70]);
  send({ type: 'sustain', source: a.source, value: 0 });
  assert.deepEqual(send({ ...a, type: 'noteExpression', dimension: 'pressure', value: .7 }), []);
  assert.deepEqual(send({ ...b, type: 'noteOff' }).map(n => n.id), right.map(n => n.id));
  const maximum = { kind: 'chord' as const, id: 'big', inputs: ['phrase'], intervals: [0, 1, 2, 3, 4, 5] };
  assert.throws(() => liveDevicePlan(graph(maximum, { ...maximum, id: 'again', inputs: ['big'] })), /16 output branches/);
  assert.throws(() => graph({ ...maximum, intervals: [0, 0] }), /distinct/);
  assert.throws(() => graph({ ...maximum, intervals: [25] }), /Chord interval/);
  for (const kind of ['random', 'scale', 'chord'] as const) assert.doesNotThrow(() => graph(newNode(kind, 'a', 'phrase')));
});
