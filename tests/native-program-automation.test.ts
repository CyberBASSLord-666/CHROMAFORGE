import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNativePrint, nativeMonitorIdentity } from '../src/native/print';
import { parseNativeProgram, nativeProgramBytes, NATIVE_PROGRAM_BYTES, NATIVE_PROJECT_PROGRAM_BYTES } from '../src/native/program';
import { compileNativeAutomation, nativeBlockEvents, NativeAutomationPlans, parseNativeAutomation, type NativeFrameAutomation } from '../src/native/automation';
import { makeProject, parseProject, serializeProject, FACTORY_PRESETS } from '../src/model';
import { emptyStudio, newTrack } from '../src/studio/model';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { freezeSourceKey } from '../src/studio/freeze';
import { addTimelineTake, emptyTimeline } from '../src/timeline/model';
import { liveTrackRack } from '../src/native/liveTrackRack';

const first = 'a'.repeat(64), second = 'b'.repeat(64);
const program = (id = first, state = 'AAH+/w==') => ({ format: 'chromaforge-native-program', version: 1,
  slots: [{ id, state, parameters: { gain: 0.3, hiddenUi: 0.7 } }] });
const effect = (id = first) => parseNativePrint({ id, name: 'Native effect', kind: 'effect', parameters: {}, tail: 0, program: program(id),
  automation: [{ parameter: 'gain', points: [{ beat: 0, value: 0.3, curve: 'linear' }, { beat: 4, value: 0.8, curve: 'hold' }] }] });

test('complete opaque native state and automation survive an editable project without authorizing a path', () => {
  const studio = emptyStudio();
  studio.tracks = [first, second].map((id, i) => ({ ...newTrack('synth', 'Native ' + i, FACTORY_PRESETS[0]), nativeMonitor: { effect: effect(id) } }));
  const project = makeProject('Independent native programs', FACTORY_PRESETS[0], emptyPhrase(), defaultMidiSettings(), undefined, studio);
  const encoded = serializeProject(project);
  assert.equal(project.version, 18);
  const restored = parseProject(encoded);
  assert.deepEqual(restored.studio.tracks.map((t) => t.nativeMonitor), studio.tracks.map((t) => t.nativeMonitor));
  assert.doesNotMatch(encoded, /127\.0\.0\.1|authorization|\.vst3|sessionKey|"path"/);
  assert.equal(atob(restored.studio.tracks[0].nativeMonitor!.effect.program!.slots[0].state), '\0\x01\xfe\xff');
});

test('native program parsing rejects path injection, mismatched chains and oversize or malformed binary state', () => {
  assert.throws(() => parseNativeProgram({ ...program(), path: '/tmp/anything.vst3' }), /version 1/);
  assert.throws(() => parseNativeProgram({ ...program(), slots: [{ ...program().slots[0], pickle: 'execute' }] }), /slot/);
  assert.throws(() => parseNativeProgram(program(first, 'AB==')), /encoding/);
  assert.throws(() => parseNativeProgram(program(first, 'AAAA===')), /slot/);
  assert.throws(() => parseNativePrint({ ...effect(), id: second }), /different/);
  assert.throws(() => parseNativeProgram(program(first, Buffer.alloc(NATIVE_PROGRAM_BYTES + 1).toString('base64'))), /2 MiB/);
  const a = effect(), b = parseNativePrint({ ...a, program: program(first, 'AwQ=') });
  assert.notEqual(nativeMonitorIdentity(a), nativeMonitorIdentity(b));
  assert.equal(nativeMonitorIdentity(a), nativeMonitorIdentity({ ...a, automation: [] }));
});

test('the project program allowance counts every monitor, frozen insert and Timeline print occurrence', () => {
  const settings = parseNativePrint({ ...effect(), program: program(first, Buffer.alloc(NATIVE_PROGRAM_BYTES).toString('base64')) });
  assert.equal(nativeProgramBytes(settings.program!), NATIVE_PROGRAM_BYTES);
  assert.equal(NATIVE_PROJECT_PROGRAM_BYTES, 4 * NATIVE_PROGRAM_BYTES);
  const studio = emptyStudio();
  studio.tracks = Array.from({ length: 3 }, (_, i) => ({ ...newTrack('synth', 'State ' + i, FACTORY_PRESETS[0]), nativeMonitor: { effect: settings } }));
  const asset = { id: 'f'.repeat(64), name: 'print.wav', channels: 2 as const, sampleRate: 44100, frames: 44100, duration: 1, bytes: 58 + 8 * 44100 };
  studio.tracks[0].frozen = { sourceKey: freezeSourceKey(studio, studio.tracks[0], 120), bpm: 120, asset,
    nativeInsert: { plugin: settings, latencyFrames: 0, bypass: false } };
  const make = (timeline = emptyTimeline()) => makeProject('Bounded programs', FACTORY_PRESETS[0], emptyPhrase(), defaultMidiSettings(), undefined, studio, undefined, timeline);
  const permitted = make();
  assert.equal(parseProject(serializeProject(permitted)).version, 18, '8 MiB can be saved and reopened within the existing metadata budget');
  const timeline = addTimelineTake(emptyTimeline(), null, asset, 0);
  timeline.tracks[0].takes[0].nativePrint = settings;
  assert.throws(() => make(timeline), /8 MiB/, 'a repeated print still consumes its serialized occurrence');
  delete studio.tracks[2].nativeMonitor;
  assert.equal(make(timeline).version, 18, 'two monitors, one frozen insert and one Timeline print fit exactly');
});

function raster(value: NativeFrameAutomation, start: number, count: number, block: number) {
  const result: number[] = [];
  for (let frame = start; frame < start + count; frame += block) {
    const frames = Math.min(block, start + count - frame), events = nativeBlockEvents(value, frame, frames);
    let level = 0, index = 0;
    for (let offset = 0; offset < frames; offset++) {
      while (index < events.length && events[index].offset <= offset) level = events[index++].parameters.gain;
      result.push(level);
    }
  }
  return result;
}

test('live and offline block geometries chase identical source-frame ramps and exact held changes', () => {
  const lanes = parseNativeAutomation([{ parameter: 'gain', points: [
    { beat: 0, value: 0.2, curve: 'linear' }, { beat: 1.003, value: 0.9, curve: 'hold' },
    { beat: 1.117, value: 0.4, curve: 'linear' }, { beat: 2, value: 0.7, curve: 'hold' },
  ] }]);
  const value = compileNativeAutomation(lanes, (beat) => (97 + beat * 1000) / 48000, 48000, { gain: 0.6 });
  assert.deepEqual(raster(value, 0, 4096, 256), raster(value, 0, 4096, 1024));
  assert.deepEqual(raster(value, 1234, 1200, 512), raster(value, 0, 4096, 1024).slice(1234, 2434));
  const observed = raster(value, 0, 4096, 512);
  assert.equal(observed[96], 0.6);
  assert.equal(observed[97], 0.2);
  assert.equal(observed[1213], 0.9);
  assert.equal(observed[1214], 0.4);
});

test('seek, stop and restart plans replace future automation while preserving already queued source frames', () => {
  const plan = (gain: number, origin = 0): NativeFrameAutomation => ({ origin, lanes: [{ parameter: 'gain', defaultValue: gain, points: [{ frame: origin, value: gain, curve: 'hold' }] }] });
  const queue = new NativeAutomationPlans();
  queue.replace(0, plan(0.2));
  queue.replace(2000, plan(0.8, 2000), { gain: 0.5 });
  queue.replace(3000, plan(0.1, 3000));
  queue.replace(2500, plan(0.6, 2500));
  const events = queue.events(1900, 1200);
  assert.equal(events[0].parameters.gain, 0.2);
  assert.equal(events.find((e) => e.offset === 100)?.parameters.gain, 0.8);
  assert.equal(events.find((e) => e.offset === 600)?.parameters.gain, 0.6);
  assert.ok(events.filter((e) => e.offset >= 600).every((e) => e.parameters.gain === 0.6));
  queue.replace(3111, { origin: 0, lanes: [] }, { gain: 0.5 });
  const stopped = queue.events(3100, 512);
  assert.deepEqual(stopped.find((e) => e.offset === 11), { offset: 11, parameters: { gain: 0.5 } });
  assert.ok(!stopped.some((e) => e.offset > 11));
  assert.deepEqual(queue.events(3612, 512), []);
  queue.replace(4200, plan(0.7, 4200));
  assert.equal(queue.events(4124, 512).find((e) => e.offset === 76)?.parameters.gain, 0.7);
});

test('the live rack maps each native lane to that track\'s post-pad input clock and restores bases on stop', () => {
  const tracks = [0, 1].map(index => ({
    ...newTrack('synth', 'Delayed pad ' + index, FACTORY_PRESETS[0]),
    nativeMonitor: { effect: parseNativePrint({ ...effect(index ? second : first), parameters: { gain: index ? .61 : .42 } }) },
  }));
  const rate = 48000, padFrames = new Map([[tracks[0].id, 64], [tracks[1].id, 512]]);
  let mode = 'arrangement', origin = 1;
  const clock = { now: 2 };
  const position = () => ({ mode, timeAtBeat: (beat: number) => origin + beat / 2,
    trackTimeAtBeat: (id: string, beat: number) => origin + beat / 2 + padFrames.get(id)! / rate });
  type Message = { type: string; at: number; value: NativeFrameAutomation; restore: Record<string, number> };
  const messages = new Map(tracks.map(track => [track.id, [] as Message[]]));
  // Use the production rack adapter with test doubles for the external host and
  // transport. No native device, network connection or browser audio is opened.
  const rack = liveTrackRack(clock as never, { nativeRackPosition: position } as never) as unknown as {
    controller: AbortController; state: { rate: number }; tracks: typeof tracks;
    streams: Map<string, unknown>; scheduleAutomation(): void;
  };
  rack.controller = new AbortController(); rack.state = { rate }; rack.tracks = tracks;
  rack.streams = new Map(tracks.map(track => [track.id, {
    worker: { postMessage: (message: Message) => messages.get(track.id)!.push(message) },
    parameters: {}, defaults: [{ id: 'gain', value: .3 }], automation: '', automatedParameters: [],
  }]));
  rack.scheduleAutomation();
  for (const track of tracks) {
    const [message] = messages.get(track.id)!;
    assert.equal(message.at, 96000, 'activation uses absolute source time, without adding native lead');
    assert.equal(message.value.origin, 48000 + padFrames.get(track.id)!);
    assert.deepEqual(message.value.lanes[0].points.map(point => point.frame),
      [48000 + padFrames.get(track.id)!, 144000 + padFrames.get(track.id)!]);
    assert.equal(message.value.lanes[0].defaultValue, track.nativeMonitor.effect.parameters.gain);
  }
  rack.scheduleAutomation();
  assert.ok([...messages.values()].every(list => list.length === 1), 'unchanged plans are not resent');
  clock.now = 2.25; mode = 'off'; rack.scheduleAutomation();
  for (const track of tracks) {
    const stop = messages.get(track.id)![1];
    assert.equal(stop.at, 108000); assert.deepEqual(stop.value, { origin: 0, lanes: [] });
    assert.deepEqual(stop.restore, { gain: track.nativeMonitor.effect.parameters.gain });
  }
  clock.now = 3; mode = 'arrangement'; origin = 2.5; rack.scheduleAutomation();
  for (const track of tracks) {
    const restart = messages.get(track.id)![2];
    assert.equal(restart.at, 144000);
    assert.equal(restart.value.origin, 120000 + padFrames.get(track.id)!);
    assert.deepEqual(restart.restore, {});
  }
});

test('automation rejects duplicate parameters, reversed knots and nonfinite normalized values', () => {
  const lane = { parameter: 'gain', points: [{ beat: 0, value: 0.5, curve: 'hold' }] };
  assert.throws(() => parseNativeAutomation([lane, lane]), /different/);
  assert.throws(() => parseNativeAutomation([{ ...lane, points: [...lane.points, ...lane.points] }]), /increasing/);
  assert.throws(() => parseNativeAutomation([{ ...lane, points: [{ beat: 1, value: NaN, curve: 'linear' }] }]), /increasing/);
  assert.throws(() => compileNativeAutomation(parseNativeAutomation([lane]), (b) => b, 48000, {}), /no longer exposes/);
});
