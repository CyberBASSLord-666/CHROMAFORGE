import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEVICE_EXAMPLES, MAX_DEVICE_NODES, parseMidiDevice, parseMidiDevices, type MidiDeviceProgram } from '../src/devices/program';
import { renderDevice } from '../src/devices/render';
import { emptyPhrase, parsePhrase, type Layer } from '../src/loop/phrase';
import { FACTORY_PRESETS, makeProject, parseProject, exportProject } from '../src/model';
import { defaultMidiSettings } from '../src/midi/settings';
import { InstrumentDSP } from '../src/audio/instrument.js';

const dry: Layer = { id: 'keys', events: [
  { beat: 0, event: { type: 'noteOn', source: 'keyboard', note: 60, id: 'one', velocity: 0.8 }, variation: { chance: 75, velocity: 0 } },
  { beat: 0.1, event: { type: 'noteExpression', source: 'keyboard', note: 60, id: 'one', dimension: 'pitch', value: 2 } },
  { beat: 0.3, event: { type: 'noteOff', source: 'keyboard', note: 60, id: 'one' } },
] };
const blank = { id: 'blank', events: [] };
const ons = (l: Layer) => l.events.flatMap(({ beat, event }) => event.type === 'noteOn' ? [[beat, event.note, event.velocity]] : []);
test('editable generators, key-split and echo graphs produce distinct notes with no source or factory mutation', () => {
  const [pulse, echo, bass, , identity] = DEVICE_EXAMPLES;
  const original = JSON.stringify(dry);
  const generated = renderDevice(pulse, blank, 4);
  assert.deepEqual(ons(generated).map(([b,n]) => [b,n]), [[0,48],[1,55],[1.5,58],[2,60],[2.5,55],[3.5,51]]);
  assert.equal(ons(generated)[2][2], 0.85 * 0.6);
  assert.deepEqual(ons(renderDevice(bass, dry, 4)), [[0,60,0.8]]);
  assert.equal(renderDevice(identity, dry, 4), dry);
  const output = renderDevice(echo, dry, 4);
  assert.deepEqual(ons(output), [[0,60,0.8],[0.5,67,0.8 * 0.55]]);
  const expression = output.events.filter(i => i.event.type === 'noteExpression');
  assert.deepEqual(expression.map(i => [i.beat, i.event.note]), [[0.1,60],[0.6,67]]);
  assert.deepEqual(output.events.filter(i => i.event.type === 'noteOn').map(x => x.variation), [dry.events[0].variation,dry.events[0].variation]);
  assert.deepEqual(parsePhrase({ ...emptyPhrase(), layers: [output] }).layers[0], output);
  assert.equal(JSON.stringify(dry), original);
});

test('pedal, polyphonic pressure and member expression follow voices through transposition and wrap', () => {
  const performance: Layer = { id: 'pedal', events: [
    { beat: 0, event: { type: 'sustain', source: 'zone', value: 1 } },
    { beat: 0, event: { type: 'noteOn', source: 'zone', note: 60, id: 'a', velocity: 1 } },
    { beat: 0.2, event: { type: 'noteOff', source: 'zone', note: 60, id: 'a' } },
    { beat: 0.25, event: { type: 'noteExpression', source: 'zone', note: 60, id: 'a', dimension: 'slide', value: 0.9 } },
    { beat: 0.35, event: { type: 'pressure', source: 'zone', note: 60, value: 0.7 } },
    { beat: 1.2, event: { type: 'sustain', source: 'zone', value: 0 } },
    { beat: 3.8, event: { type: 'noteOn', source: 'zone', note: 62, id: 'b', velocity: 0.6 } },
    { beat: 4.1, event: { type: 'noteOff', source: 'zone', note: 62, id: 'b' } },
  ] };
  const result = renderDevice(DEVICE_EXAMPLES[1], performance, 4);
  const warped = result.events.filter(i => i.event.type === 'noteExpression' && i.event.note === 67);
  assert.deepEqual(warped.map(i => [i.beat, i.event.value]), [[0.75, 0.9], [0.85, 0.7]]);
  assert.ok(ons(result).some(([b,n]) => Math.abs(b - 0.3) < 1e-8 && n === 69));
  assert.equal(result.events.filter(i => i.event.type === 'sustain').length, 2);
  parsePhrase({ ...emptyPhrase(), bars: 1, layers: [result] });
});

test('portable graphs survive self-contained project serialization and reject cycles, invalid numbers and fan-out overflow', () => {
  const graph = DEVICE_EXAMPLES[0];
  const project = makeProject('Instrument graph', FACTORY_PRESETS[0], emptyPhrase(), defaultMidiSettings(), undefined, undefined, undefined, undefined, [], [graph]);
  const restored = parseProject(exportProject(project));
  assert.deepEqual(restored.midiDevices, [graph]);
  assert.deepEqual(ons(renderDevice(restored.midiDevices![0], blank, 4)), ons(renderDevice(graph, blank, 4)));
  assert.throws(() => parseMidiDevices([graph, graph]), /Duplicate/);
  const invalid = (nodes: unknown[]) => parseMidiDevice({ ...graph, nodes, output: 'b' });
  assert.throws(() => invalid([{ id:'a', kind:'merge', inputs:['b'] }, { id:'b', kind:'merge', inputs:['a'] }]), /earlier/);
  assert.throws(() => invalid([{ id:'b', kind:'delay', inputs:['phrase'], beats:Infinity }]), /Beat delay/);
  assert.throws(() => invalid([{ id:'b', kind:'script', inputs:['phrase'], code:'arbitrary' }]), /Unknown/);
  const large: MidiDeviceProgram = { ...graph, nodes: [{ id:'s', inputs:[], kind:'sequence', pitches:[60], step:0.125, gate:0.75, velocity:1 }], output:'s' };
  for (let n=1;n<MAX_DEVICE_NODES;n++) {
    const id='n'+n;
    large.nodes.push({ id, kind:'merge', inputs:large.nodes.map(node=>node.id) });
    large.output=id;
  }
  assert.throws(() => renderDevice(large, blank, 32), /too many|limit/);
});

test('the graph changes the played PCM fundamental by an octave on the production DSP', () => {
  const source: Layer = { id:'pcm', events:[
    { beat:0, event:{ type:'noteOn', id:'one', source:'keys', note:57, velocity:1 } },
    { beat:2, event:{ type:'noteOff', id:'one', source:'keys', note:57 } },
  ] };
  const shifted = renderDevice({ ...DEVICE_EXAMPLES[3], output:'oct', nodes:[{ id:'oct', kind:'transpose', inputs:['phrase'], semitones:12 }] }, source, 4);
  function fundamental(layer: Layer) {
    const sr = 24000, dsp = new InstrumentDSP(sr);
    dsp.apply({ type:'patch', instant:true, values:{ ...FACTORY_PRESETS[0], osc1:'sine', osc2:'sine', mix:0, sub:0, noise:0, detune:0, attack:0.001, cutoff:13000, lfoDepth:0, delay:0, reverb:0, chorus:0 } });
    dsp.apply(layer.events[0].event);
    const l = new Float32Array(sr), r = new Float32Array(sr);
    dsp.render(l,r,0);
    let crossings=0;
    for (let f=sr/4;f<sr*3/4;f++) if (l[f]<=0 && l[f+1]>0) crossings++;
    return crossings * 2;
  }
  const low = fundamental(source), high = fundamental(shifted);
  assert.ok(Math.abs(low-220)<8 && Math.abs(high-440)<12, low+' / '+high);
});

import { LiveDeviceRouter, liveDevicePlan } from '../src/devices/live';
import type { PerformanceEvent } from '../src/model/types';

test('controller branches retain independent note identities, follow member pressure through sustain, release on panic and reject clocked routing', () => {
  const router = new LiveDeviceRouter();
  const harmony = DEVICE_EXAMPLES.find(p => p.id === 'live-harmony')!;
  router.use(harmony, 0, 120);
  const sent: PerformanceEvent[] = [];
  const send = (e: PerformanceEvent) => { sent.length = 0; router.route(e, 1, 120, null, event => sent.push(event)); return [...sent]; };
  const on = { source: 'midi:a', note: 60, id: 'mpe1', type: 'noteOn' as const, velocity: 1 };
  const left = send(on);
  assert.deepEqual(left.map(n => [n.note, n.velocity]), [[60,1],[67,0.64]]);
  const right = send({ ...on, source: 'midi:b' });
  assert.notEqual(left[0].id, right[0].id);
  send({ type:'sustain', source:on.source, value:1 });
  assert.deepEqual(send({ type:'noteOff', source:on.source, id:on.id, note:on.note }).map(e => e.id), left.map(e=>e.id));
  assert.deepEqual(send({ type:'noteExpression', source:on.source, id:on.id, note:on.note, dimension:'slide', value:0.8 }).map(e=>e.id), left.map(e=>e.id));
  assert.deepEqual(send({ type:'pressure', note:60, source:on.source, value:0.7 }).map(e=>e.note), [60,67]);
  send({ type:'sustain', source:on.source, value:0 });
  assert.equal(send({ type:'noteExpression', source:on.source, id:on.id, note:on.note, dimension:'pitch', value:12 }).length, 0);
  router.release('midi:b');
  assert.equal(send({ type:'noteOff', source:'midi:b', id:on.id, note:60 }).length, 0);
  assert.throws(() => router.use(DEVICE_EXAMPLES[0], 2, 120), /Live playing/);
  assert.equal(router.getSnapshot(), harmony);
  const stops = send(on);
  const restrike = send(on);
  assert.deepEqual(restrike.slice(0,2).map(e=>e.id), stops.map(e=>e.id));
  assert.deepEqual(restrike.map(e=>e.type), ['noteOff','noteOff','noteOn','noteOn']);
  router.clear();
  assert.equal(send({ type:'noteOff', source:on.source, id:on.id, note:on.note }).length, 0);
  router.use(null,3,120);
  assert.deepEqual(send(on), [on]);
  const complex = { ...harmony, nodes:[...DEVICE_EXAMPLES[0].nodes, ...harmony.nodes] };
  assert.equal(liveDevicePlan(complex).length, 2, 'disconnected clocked processors do not block a playable graph');
});

test('active device travels by project reference and validates before import', () => {
  const program = DEVICE_EXAMPLES.find(p => p.id === 'live-harmony')!;
  const args = ['Live rack', FACTORY_PRESETS[0], emptyPhrase(), defaultMidiSettings()] as const;
  const doc = makeProject(...args, undefined, undefined, undefined, undefined, [], [program], program.id);
  const restored = parseProject(exportProject(doc));
  assert.equal(restored.liveMidiDevice, program.id);
  assert.throws(() => parseProject({ ...restored, liveMidiDevice:'missing' }));
  assert.throws(() => parseProject({ ...restored, midiDevices:[DEVICE_EXAMPLES[0]], liveMidiDevice:DEVICE_EXAMPLES[0].id }));
});
