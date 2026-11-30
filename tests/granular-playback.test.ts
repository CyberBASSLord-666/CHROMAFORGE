import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { FACTORY_PRESETS, makeProject, parseProject, serializeProject } from '../src/model';
import { emptyStudio, newTrack, type SampleClip } from '../src/studio/model';
import { defaultGrains, grainCycle, GrainCache, parseGrains } from '../src/studio/granular';

const rate = 16000;
const probe = Float32Array.from({ length: 3 * rate }, (_, i) =>
  .5 * Math.sin(2 * Math.PI * i * (i < 1.5 * rate ? 240 : 600) / rate));
const steady = { ...defaultGrains, sizeMs: 100, position: .25, spray: 0 };
function band(plane: Float32Array, hz: number) {
  let re = 0, im = 0;
  for (let i = 0; i < plane.length; i++) {
    const phase = 2 * Math.PI * hz * i / rate;
    re += plane[i] * Math.cos(phase);
    im += plane[i] * Math.sin(phase);
  }
  return 2 * Math.hypot(re, im) / plane.length;
}
test('stationary grains move between source pitches and transpose without shortening the sound', () => {
  const render = (position: number, pitch = 0, transpose = 0) =>
    grainCycle([probe], rate, 0, 1, { ...steady, position, pitch }, transpose)[0];
  const low = render(.25), high = render(.75), octave = render(.25, 12);
  assert.ok(band(low, 240) > .49 && band(low, 600) < .001);
  assert.ok(band(high, 600) > .49 && band(high, 240) < .001);
  assert.ok(band(octave, 480) > .49 && band(octave, 240) < .001);
  assert.deepEqual(render(.25, 7, 5), octave);
  assert.equal(low.length, octave.length);
  assert.ok(Math.abs(octave[0] - octave.at(-1)!) < .1, 'cycle boundary is as smooth as a tone sample');
});

test('a recorded piano stays deterministic and stereo-coherent while each grain control changes its PCM', () => {
  const wav = readFileSync(new URL('../public/multisamples/room-upright/60-mf-1.wav', import.meta.url));
  const hz = wav.readUInt32LE(24), stride = wav.readUInt16LE(32), first = wav.indexOf('data', 36) + 8;
  const input = Float32Array.from({ length: (wav.length - first) / stride }, (_, i) => wav.readInt16LE(first + i * stride) / 32768);
  const stereo = [input, input.map(n => -n)];
  const render = (g = defaultGrains) => grainCycle(stereo, hz, 0, 1, g, 0);
  const [left, right] = render();
  assert.deepEqual(render()[0], left);
  let energy = 0;
  for (let i = 0; i < left.length; i++) {
    energy += left[i] ** 2;
    assert.equal(left[i] + right[i], 0);
  }
  assert.ok(Math.sqrt(energy / left.length) > .005);
  for (const change of [{ sizeMs: 160 }, { overlap: 2 as const }, { position: .85 }, { spray: .01 }, { pitch: 7 }]) {
    const [other] = render({ ...defaultGrains, ...change });
    let delta = 0;
    const frames = Math.min(other.length, left.length);
    for (let i = 0; i < frames; i++) delta += (other[i] - left[i]) ** 2;
    assert.ok(Math.sqrt(delta / frames) > .004, JSON.stringify(change));
  }
});

test('reflection isolates a selected slice, respects extreme transposition and never reads adjacent PCM', () => {
  const buffer = Float32Array.from({ length: 400 }, (_, i) => i < 100 || i >= 200 ? 1 : 0);
  const extreme = { ...steady, spray: 1, position: 1, pitch: 24 };
  assert.ok(grainCycle([buffer], rate, .25, .5, extreme, 24)[0].every(x => x === 0));
  const held = grainCycle([Float32Array.of(.7)], rate, 0, 1, extreme, 24)[0];
  assert.ok(held.every(x => Math.abs(x - .7) < 1e-6), 'overlap windows add to unity on a one-frame region');
});

function makeBuffer(channels: number, frames: number, sampleRate: number) {
  const data = Array.from({ length: channels }, () => new Float32Array(frames));
  return { numberOfChannels: channels, length: frames, duration: frames / sampleRate, sampleRate,
    getChannelData: (channel: number) => data[channel] } as AudioBuffer;
}
test('repeat hits reuse PCM, replaced assets cannot collide, old cycles are evicted, disposal releases retained buffers', () => {
  const cache = new GrainCache(), context = { createBuffer: makeBuffer } as BaseAudioContext;
  const a = makeBuffer(2, 88200, 44100), b = makeBuffer(2, 88200, 44100);
  const get = (asset: AudioBuffer, position: number) => cache.get(context, asset, 0, 1,
    { ...defaultGrains, position }, 0);
  const first = get(a, 0);
  assert.equal(get(a, 0), first);
  assert.notEqual(get(b, 0), first);
  const capacity = Math.floor(GrainCache.budget / (first.length * first.numberOfChannels * 4));
  assert.ok(capacity >= 8, 'a complete eight-pad stereo MIDI kit can remain prepared');
  for (let i = 1; i <= capacity; i++) get(a, i / capacity);
  assert.notEqual(get(a, 0), first);
  const recent = get(a, 0);
  cache.clear();
  assert.notEqual(get(a, 0), recent);
});

test('projects round-trip parked and enabled grain settings, legacy clips retain their version, invalid controls fail', () => {
  const studio = emptyStudio(), scene = studio.scenes[0], track = newTrack('sample', 'Texture', FACTORY_PRESETS[0]);
  studio.assets = [{ id: 'sample', name: 'Room.wav', mime: 'audio/wav', data: 'YWJj' }];
  studio.tracks = [track];
  const clip: SampleClip = { kind: 'sample', assetId: 'sample' };
  track.clips[scene.id] = clip;
  const read = () => parseProject(serializeProject(makeProject('Cloud', FACTORY_PRESETS[0], emptyPhrase(), defaultMidiSettings(), undefined, studio)));
  assert.ok(read().version < 16);
  assert.equal((read().studio.tracks[0].clips[scene.id] as SampleClip).granular, undefined);
  for (const enabled of [true, false]) {
    clip.granular = { ...steady, enabled, position: .38, pitch: -2.5 };
    const p = read();
    assert.equal(p.version, 16);
    assert.deepEqual((p.studio.tracks[0].clips[scene.id] as SampleClip).granular, clip.granular);
  }
  for (const invalid of [{ overlap: 3 }, { pitch: 25 }, { sizeMs: 0 }, { spray: NaN }, { position: -1 }, { enabled: 0 }])
    assert.throws(() => parseGrains({ ...steady, ...invalid }));
});

test('Studio launches and seeks in the same grain cycle that the editor auditions, then bypasses to the original buffer', async () => {
  const { StudioPlayback } = await import('../src/studio/playback');
  type Call = Parameters<import('../src/audio/stem').MixStem['sample']>;
  const calls: Call[] = [];
  const context = { createBuffer: makeBuffer }, stem = {
    setTempo() {}, setPatch() {}, mix() {}, forget() {}, cut() {}, dispose() {}, peak() { return 0; },
    sample(...args: Call) { calls.push(args); },
  };
  const player = new StudioPlayback({
    state: 'running', now:0, mixContext: context, async start() {},
    onPanic: () => () => {}, createMixStem: () => stem,
  } as never, true);
  const audio = makeBuffer(1, probe.length, rate);
  audio.getChannelData(0).set(probe);
  const studio = emptyStudio(), scene = studio.scenes[0], asset = {id:'s',name:'Texture.wav',mime:'audio/wav',data:'YWJj'};
  scene.bars = 2;
  const track = newTrack('sample','Texture',FACTORY_PRESETS[0]);
  const clip: SampleClip = {kind:'sample',assetId:'s',granular:{...steady,pitch:12}};
  track.clips[scene.id] = clip;
  studio.tracks = [track]; studio.assets = [asset]; studio.arrangement = [{id:'a',sceneId:scene.id,repeats:1}];
  try {
    player.setSession(studio);
    player['cached'].set(asset.id,{data:asset.data,buffer:audio});
    await player.auditionSamplePad(track.id,clip,asset,undefined,.7);
    const texture = calls.at(-1)![0];
    assert.notEqual(texture,audio);
    assert.ok(band(texture.getChannelData(0),480) > .49);
    await player.playFromBeat(4.5);
    const sought = calls.at(-1)!;
    assert.equal(sought[0],texture);
    assert.equal(sought[4],2.25 % texture.duration);
    assert.equal(sought[5],.75);
    assert.equal(sought[6],1);
    assert.equal(sought[9],true);
    player.stop();
    const bypass: SampleClip = {...clip, transpose:12, granular: {...steady,enabled:false}};
    await player.auditionSamplePad(track.id,bypass,asset,undefined,.7);
    const direct = calls.at(-1)!;
    assert.equal(direct[0],audio);
    assert.equal(direct[4],0); assert.equal(direct[5],3); assert.equal(direct[6],2); assert.equal(direct[9],false);
  } finally { player.dispose(); }
});
