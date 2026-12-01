import { MixStem } from '../../src/audio/stem';
import { ReturnBus } from '../../src/audio/returnBus';
import { LiveTrackGraph } from '../../src/audio/liveTrackGraph';
import { delayStorageUsage } from '../../src/audio/delayBudget';
import { measureProductionEffectLatency, registerProductionEffects, TrackEffects } from '../../src/audio/trackEffects';
import { neutralChannel } from '../../src/studio/channelSettings';
import { defaultRouting, directRoute } from '../../src/studio/routing';
import { StudioPlayback } from '../../src/studio/playback';
import { emptyStudio, newTrack, type StudioState } from '../../src/studio/model';
import type { DrumPad } from '../../src/studio/drumRack';
import { FACTORY_PRESETS } from '../../src/model/presets';
import { newTrackEffect } from '../../src/studio/trackEffects';
import { studioBeatToSeconds } from '../../src/studio/conductor';
import { openWavBlob } from '../../src/timeline/assets';
import { ArrangementClock } from '../../src/studio/tempoClock';
import { mixEffectSampler, scheduleMixLane } from '../../src/studio/mixAutomation';

const rate = 48000, inputFrame = 2000;
const unityCompressor = { ...neutralChannel, compressor: true, ratio: 1, threshold: 0, makeup: 0 };
const checks: { name: string; pass: boolean; metrics?: unknown; error?: string }[] = [];
const require = (value: boolean, message: string) => { if (!value) throw Error(message); };
const peak = (samples: Float32Array) => samples.reduce((best, value, index) => Math.abs(value) > Math.abs(samples[best]) ? index : best, 0);
function difference(a: readonly Float32Array[], b: readonly Float32Array[]) {
  let error = 0, energy = 0, firstDifference = -1, lastDifference = -1, maximumAt = -1;
  require(a.length === b.length && a.every((channel, i) => channel.length === b[i].length), 'PCM length mismatch');
  for (let c = 0; c < a.length; c++) for (let i = 0; i < a[c].length; i++) {
    const delta = Math.abs(a[c][i] - b[c][i]);
    if (delta > error) { error = delta; maximumAt = i; }
    if (delta > 1e-7) { if (firstDifference < 0 || i < firstDifference) firstDifference = i; lastDifference = Math.max(lastDifference, i); }
    energy += a[c][i] ** 2;
  }
  return { maximumError: error, maximumAt, firstDifference, lastDifference, energy };
}
async function check(name: string, run: () => Promise<unknown>) {
  const item = document.createElement('li'); item.textContent = name + ' — running'; document.querySelector('#checks')!.append(item);
  try { const metrics = await run(); checks.push({ name, pass: true, metrics }); item.textContent = name + ' — PASS'; item.className = 'pass'; }
  catch (error) { checks.push({ name, pass: false, error: String(error) }); item.textContent = name + ' — FAIL: ' + error; item.className = 'fail'; }
  document.querySelector('#results')!.textContent = JSON.stringify({ checks, passed: checks.every(check => check.pass) }, null, 2);
}
function rawCompressor(ctx: BaseAudioContext, master = false) {
  const node = ctx.createDynamicsCompressor();
  node.threshold.value = 0; node.ratio.value = 1; node.knee.value = master ? 2 : 10;
  node.attack.value = master ? .002 : unityCompressor.attack / 1000;
  node.release.value = master ? .085 : unityCompressor.release / 1000;
  return node;
}
function rawDelay(ctx: BaseAudioContext, frames: number) {
  const node = ctx.createDelay(frames / ctx.sampleRate + 1 / ctx.sampleRate);
  node.delayTime.value = frames / ctx.sampleRate; return node;
}
async function alignedPair(options: { stock?: boolean; pad?: boolean; group?: boolean; native?: boolean }) {
  const ctx = new OfflineAudioContext(4, rate / 2, rate); await registerProductionEffects(ctx);
  const calibration = await measureProductionEffectLatency(rate);
  const P = options.pad ? calibration.compressor : 0, D = options.stock ? calibration.compressor : 0;
  const L = P + D, B = options.group ? calibration.compressor : 0, N = options.native ? 273 : 0;
  const production = ctx.createGain(), reference = ctx.createGain(), merger = ctx.createChannelMerger(4);
  for (const [index, input] of [production, reference].entries()) {
    const split = ctx.createChannelSplitter(2); input.connect(split);
    split.connect(merger, 0, index * 2); split.connect(merger, 1, index * 2 + 1);
  }
  merger.connect(ctx.destination);
  const bus = new ReturnBus(ctx, production);
  bus.configure({ ...defaultRouting, groups: [{ id: 'group', name: 'Group', gain: 1, mute: false,
    ...(options.group ? { devices: unityCompressor } : {}) }] }, true);
  bus.setLatencyAlignment(B);
  const left = new MixStem(ctx, bus.group(directRoute), message => { throw Error(message); }),
    right = new MixStem(ctx, bus.group({ ...directRoute, group: 'group' }), message => { throw Error(message); });
  const pad: DrumPad = { note: 36, assetId: 'fixture', gain: 1, devices: unityCompressor };
  if (options.pad) right.setDrumRack([pad]);
  if (options.native) {
    const simulatedReturn = rawDelay(ctx, N);
    const native = new LiveTrackGraph(ctx, production, 128, 2, [{ trackId: 'right', node: simulatedReturn, latencyFrames: 17 }]);
    left.attachLiveInsert(native, 'left'); right.attachLiveInsert(native, 'right');
  }
  left.setSourceChannels(2); right.setSourceChannels(2);
  left.mix(1, -1, L / rate); right.mix(1, 1, L / rate, options.stock ? unityCompressor : undefined);
  left.setLatencyAlignment(L); right.setLatencyAlignment(L);
  const source = ctx.createBuffer(2, rate / 2, rate);
  for (let channel = 0; channel < 2; channel++) source.getChannelData(channel)[inputFrame] = .1;
  left.percussion(source, 0, 1, 36); right.percussion(source, 0, 1, 36, 36, options.pad ? pad : undefined);
  // Native DynamicsCompressorNode still has a stateful startup envelope at
  // ratio 1. Compare with independently wired native processors, not dry PCM.
  for (const side of [-1, 1]) {
    const input = ctx.createBufferSource(); input.buffer = source; let node: AudioNode = input;
    if (side === 1 && P) node = node.connect(rawCompressor(ctx));
    if (N) node = node.connect(rawDelay(ctx, N));
    if (side === 1 && D) node = node.connect(rawCompressor(ctx));
    if (side === -1 && L) node = node.connect(rawDelay(ctx, L));
    const level = ctx.createGain(), pan = ctx.createStereoPanner();
    level.gain.value = 0; level.gain.setTargetAtTime(1, L / rate, .005);
    pan.pan.setTargetAtTime(side, L / rate, .005);
    node.connect(level).connect(pan); node = pan;
    if (B) node = node.connect(side === 1 ? rawCompressor(ctx) : rawDelay(ctx, B));
    node.connect(reference); input.start();
  }
  const output = await ctx.startRendering(), a = output.getChannelData(0), b = output.getChannelData(1);
  const expected = inputFrame + L + B + N, positions = [peak(a), peak(b)],
    error = difference([a, b], [output.getChannelData(2), output.getChannelData(3)]);
  left.dispose(); right.dispose(); bus.dispose();
  require(delayStorageUsage(ctx).usedBytes === 0, 'Alignment or return delay storage was not released');
  require(positions.every(frame => frame === expected), 'Impulse positions ' + positions + ', expected ' + expected);
  require(error.energy > .001 && error.maximumError < 1e-6, 'Aligned paths differ from independent native reference: ' + JSON.stringify({ ...error, expected, positions,
    impulseWindow: [a, b].map(channel => Array.from(channel.slice(expected - 4, expected + 20))) }));
  return { P, D, L, B, N, expected, positions, ...error };
}
async function sidechain(independent: boolean) {
  const calibration = await measureProductionEffectLatency(rate), B = calibration.compressor;
  const count = rate / 2, ctx = new OfflineAudioContext(2, count + B, rate); await registerProductionEffects(ctx);
  await ctx.audioWorklet.addModule(new URL('../../src/audio/ducker.js', import.meta.url).href);
  let bus: ReturnBus | undefined;
  let program: AudioNode, key: AudioNode;
  if (independent) {
    const duck = new AudioWorkletNode(ctx, 'chromaforge-group-ducker', { numberOfInputs: 2, numberOfOutputs: 1,
      outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit',
      parameterData: { threshold: -30, ratio: 12, attack: 1, release: 20 } });
    program = rawDelay(ctx, B); program.connect(duck, 0, 0);
    key = rawCompressor(ctx); key.connect(duck, 0, 1); duck.connect(ctx.destination);
  } else {
    bus = new ReturnBus(ctx, ctx.destination, 'key');
    bus.configure({ ...defaultRouting, groups: [
      { id: 'program', name: 'Program', gain: 1, mute: false, duck: { key: 'key', threshold: -30, ratio: 12, attack: 1, release: 20 } },
      { id: 'key', name: 'Key', gain: 1, mute: false, devices: unityCompressor },
    ] }, true);
    bus.setLatencyAlignment(B);
    program = bus.group({ ...directRoute, group: 'program' }); key = bus.group({ ...directRoute, group: 'key' });
  }
  for (const kind of ['key', 'program']) {
    const buffer = ctx.createBuffer(2, count, rate), source = ctx.createBufferSource();
    for (let c = 0; c < 2; c++) for (let i = 0; i < count; i++) buffer.getChannelData(c)[i] = kind === 'key'
      ? i >= rate / 10 && i < rate / 8 ? .5 : 0 : .1 * Math.sin(2 * Math.PI * 317 * i / rate);
    source.buffer = buffer; source.connect(kind === 'key' ? key : program); source.start();
  }
  const rendered = await ctx.startRendering(), result = [rendered.getChannelData(0).slice(B), rendered.getChannelData(1).slice(B)];
  bus?.dispose(); require(delayStorageUsage(ctx).usedBytes === 0, 'Sidechain delay storage was not released'); return result;
}
async function returnEcho() {
  const calibration = await measureProductionEffectLatency(rate), B = calibration.compressor;
  const ctx = new OfflineAudioContext(2, rate / 2, rate); await registerProductionEffects(ctx);
  const bus = new ReturnBus(ctx, ctx.destination);
  bus.configure({ ...defaultRouting, groups: [], echoGain: 1, feedback: 0, delayBeats: .25,
    echoDevices: unityCompressor }, true, 120); bus.setLatencyAlignment(B);
  for (let channel = 0; channel < 2; channel++) {
    const buffer = ctx.createBuffer(2, rate / 2, rate), source = ctx.createBufferSource();
    buffer.getChannelData(channel)[inputFrame] = .1; source.buffer = buffer;
    source.connect(channel ? bus.echo : bus.group(directRoute)); source.start();
  }
  const rendered = await ctx.startRendering(), direct = peak(rendered.getChannelData(0)), echo = peak(rendered.getChannelData(1));
  bus.dispose();
  require(delayStorageUsage(ctx).usedBytes === 0, 'Return delay storage was not released');
  require(direct === inputFrame + B && echo - direct === rate / 8, 'Return processing changed the musical delay');
  return { direct, echo, musicalDelayFrames: echo - direct, busFrames: B };
}
function wavAsset() {
  const sampleRate = 44100, frames = sampleRate * 2, bytes = new Uint8Array(44 + frames * 4), view = new DataView(bytes.buffer);
  const label = (at: number, text: string) => [...text].forEach((c, index) => bytes[at + index] = c.charCodeAt(0));
  label(0, 'RIFF'); view.setUint32(4, bytes.length - 8, true); label(8, 'WAVEfmt '); view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); view.setUint16(22, 2, true); view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true); view.setUint16(32, 4, true); view.setUint16(34, 16, true);
  label(36, 'data'); view.setUint32(40, frames * 4, true);
  for (let i = 0; i < frames; i++) for (let c = 0; c < 2; c++) view.setInt16(44 + (i * 2 + c) * 2, Math.round(3200 * Math.sin(2 * Math.PI * (c ? 311 : 233) * i / sampleRate)), true);
  let binary = ''; for (let i = 0; i < bytes.length; i += 16384) binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return { id: 'tone', name: 'Tone.wav', mime: 'audio/wav', data: btoa(binary) };
}
async function independentArrangement(studio: StudioState) {
  const sampleRate = 44100, calibration = await measureProductionEffectLatency(sampleRate), C = calibration.compressor;
  const clock = new ArrangementClock(studio.conductor!.tempo), end = clock.secondsAt(4), frames = Math.ceil(end * sampleRate);
  const ctx = new OfflineAudioContext(2, frames + C, sampleRate); await registerProductionEffects(ctx);
  const source = ctx.createBufferSource(), envelope = ctx.createGain(), compressor = rawCompressor(ctx),
    fader = ctx.createGain(), pan = ctx.createStereoPanner(), master = rawCompressor(ctx, true), track = studio.tracks[0];
  const bytes = Uint8Array.from(atob(studio.assets[0].data), c => c.charCodeAt(0));
  source.buffer = await ctx.decodeAudioData(bytes.buffer);
  envelope.gain.setValueAtTime(0, 0); envelope.gain.linearRampToValueAtTime(1, .003);
  envelope.gain.setValueAtTime(1, end - .003); envelope.gain.linearRampToValueAtTime(0, end);
  source.connect(envelope).connect(compressor);
  const effects = new TrackEffects(ctx, compressor, fader); effects.set(track.devices!.effects!, true);
  effects.setTempo(117, 0);
  const at = (beat: number) => clock.secondsAt(beat) + C / sampleRate;
  effects.schedule(clock, 0, 4, at, mixEffectSampler(studio, track.id));
  const gain = studio.automation!.find(lane => lane.target === 'gain')!;
  scheduleMixLane(fader.gain, gain, track.gain, 0, 4, clock, at);
  fader.connect(pan).connect(master).connect(ctx.destination); source.start(); source.stop(end);
  const rendered = await ctx.startRendering(); effects.dispose();
  require(delayStorageUsage(ctx).usedBytes === 0, 'Reference effect storage was not released');
  return [rendered.getChannelData(0).slice(C), rendered.getChannelData(1).slice(C)];
}
async function arrangementRange() {
  const studio = emptyStudio(), track = { ...newTrack('sample', 'Track', FACTORY_PRESETS[0]), id: 'track' };
  const motion = { ...newTrackEffect('motion'), id: 'motion', mode: 'tremolo' as const, beats: 1 as const, phase: 29, depth: .6 };
  studio.scenes[0].bars = 1; track.clips['scene-1'] = { kind: 'sample', assetId: 'tone' };
  track.devices = { ...unityCompressor, effects: [motion] };
  studio.tracks = [track]; studio.assets = [wavAsset()]; studio.arrangement = [{ id: 'one', sceneId: 'scene-1', repeats: 1 }];
  studio.conductor = { tempo: [{ beat: 0, bpm: 117, rampTo: 149 }, { beat: 3.25, bpm: 149 }], meter: [] };
  studio.automation = [
    { target: 'gain', trackId: track.id, points: [{ beat: 0, value: .4, curve: 'linear' }, { beat: 1.375, value: .8, curve: 'linear' }, { beat: 3.5, value: .5, curve: 'hold' }] },
    { target: 'effect/motion/depth', trackId: track.id, effectId: 'motion', points: [{ beat: 0, value: .2, curve: 'linear' }, { beat: 2.125, value: .85, curve: 'hold' }] },
  ];
  const player = new StudioPlayback({ state: 'running', now: 0, onPanic: () => () => {}, start: async () => {} } as never);
  const decode = async (blob: Blob) => (await openWavBlob(blob)).readFrames(0, (blob.size - 58) / 8);
  try {
    player.setSession(studio); player.setTempo(117);
    const full = await decode(await player.renderArrangement({ trackId: track.id, tailSeconds: 0 }));
    const range = { start: .375, end: 3.125 }, first = Math.round(studioBeatToSeconds(studio, range.start, 117) * 44100),
      last = Math.ceil(studioBeatToSeconds(studio, range.end, 117) * 44100);
    const selected = await decode(await player.renderArrangement({ trackId: track.id, tailSeconds: 0, range }));
    const error = difference(full.map(channel => channel.slice(first, last)), selected);
    require(error.maximumError < 1e-6 && error.energy > 1, 'Selected range diverges from full compensated output: ' + JSON.stringify(error));
    const baseline = await independentArrangement(studio);
    const masterPhase = difference(full, baseline);
    require(masterPhase.maximumError < 1e-5, 'Compensated export differs from independent native/control-clock reference: ' + JSON.stringify(masterPhase));
    return { fullFrames: full[0].length, selectedFrames: selected[0].length, expectedSelectedFrames: last - first, ...error, masterPhase };
  } finally { player.dispose(); }
}

await check('Zero-latency paths keep identical PCM', () => alignedPair({}));
await check('Track inserts align dry and processed impulses', () => alignedPair({ stock: true }));
await check('Pad, stock, group and native lead align once', () => alignedPair({ stock: true, pad: true, group: true, native: true }));
await check('Return insert preserves the musical echo interval', returnEcho);
await check('Sidechain program and processed detector remain sample aligned', async () => {
  const error = difference(await sidechain(false), await sidechain(true));
  require(error.maximumError < 1e-6 && error.energy > 1, 'Compensated sidechain diverges: ' + JSON.stringify(error)); return error;
});
await check('Fractional tempo, automation, range trim and legacy master phase agree', arrangementRange);
