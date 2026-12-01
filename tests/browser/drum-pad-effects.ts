import { DrumPadDevices } from '../../src/audio/drumPadDevices';
import { ChannelDevices } from '../../src/audio/channelDevices';
import { MixStem } from '../../src/audio/stem';
import { drumRackLatencyFrames, measureProductionEffectLatency, registerProductionEffects } from '../../src/audio/trackEffects';
import { neutralChannel, type ChannelSettings } from '../../src/studio/channelSettings';
import type { DrumPad } from '../../src/studio/drumRack';
import { newTrackEffect } from '../../src/studio/trackEffects';
import { ArrangementClock } from '../../src/studio/tempoClock';
import { delayStorageUsage } from '../../src/audio/delayBudget';

const rate = 48000, duration = 1.5, frames = rate * duration;
const clock = new ArrangementClock([{ beat: 0, bpm: 120 }]);
const checks: { name: string; passed: boolean; metrics?: unknown; error?: string }[] = [];
type Signal = (frame: number, channel: number) => number;
interface Hit { note: number; at: number; seconds: number; signal: Signal }
function insist(value: boolean, message: string) { if (!value) throw Error(message); }
function difference(a: readonly Float32Array[], b: readonly Float32Array[]) {
  let error = 0, energy = 0, peak = 0;
  for (let c = 0; c < a.length; c++) for (let i = 0; i < a[c].length; i++) {
    const d = a[c][i] - b[c][i]; error += d * d; energy += a[c][i] ** 2; peak = Math.max(peak, Math.abs(d));
  }
  return { relative: Math.sqrt(error / Math.max(1e-30, energy)), peak };
}
function rms(data: Float32Array, from: number, to: number) {
  let sum = 0; for (let i = Math.floor(from * rate); i < Math.floor(to * rate); i++) sum += data[i] ** 2;
  return Math.sqrt(sum / Math.round((to - from) * rate));
}
function buffer(ctx: BaseAudioContext, seconds: number, signal: Signal) {
  const result = ctx.createBuffer(2, Math.round(seconds * rate), rate);
  for (let c = 0; c < 2; c++) {
    const data = result.getChannelData(c); for (let i = 0; i < data.length; i++) data[i] = signal(i, c);
  }
  return result;
}
async function output(ctx: OfflineAudioContext) {
  const result = await ctx.startRendering(), pcm = [result.getChannelData(0).slice(), result.getChannelData(1).slice()];
  for (const channel of pcm) insist(channel.every(Number.isFinite), 'Non-finite pad audio'); return pcm;
}
async function check(name: string, run: () => Promise<unknown>) {
  const item = document.createElement('li'); item.textContent = name + ' — running'; document.querySelector('#checks')!.append(item);
  try { const metrics = await run(); checks.push({ name, passed: true, metrics }); item.textContent = name + ' — PASS'; item.className = 'pass'; }
  catch (error) { checks.push({ name, passed: false, error: String(error) }); item.textContent = name + ' — FAIL: ' + error; item.className = 'fail'; }
}
async function padRender(rack: DrumPad[], hits: Hit[]) {
  const ctx = new OfflineAudioContext(2, frames, rate); await registerProductionEffects(ctx);
  const graph = new DrumPadDevices(ctx, ctx.destination); graph.set(rack, true);
  graph.scheduleEffects(clock, 0, duration * 2, beat => beat / 2);
  for (const hit of hits) {
    const source = ctx.createBufferSource(); source.buffer = buffer(ctx, hit.seconds, hit.signal);
    source.connect(graph.input(hit.note)); source.start(hit.at); source.stop(hit.at + hit.seconds);
    source.onended = () => source.disconnect();
  }
  const latency = graph.latencyFrames, pcm = await output(ctx); graph.dispose();
  insist(delayStorageUsage(ctx).usedBytes === 0, 'Disposed pad graph retained delay storage'); return { pcm, latency };
}
async function compressorReference(settings: ChannelSettings, hits: Hit[], shared: boolean) {
  const ctx = new OfflineAudioContext(2, frames, rate); await registerProductionEffects(ctx);
  const strips: ChannelDevices[] = [];
  const strip = () => {
    const value = new ChannelDevices(ctx, ctx.destination); value.set(settings, true);
    value.scheduleEffects(clock, 0, duration * 2, beat => beat / 2); strips.push(value); return value;
  };
  const combined = shared ? strip() : undefined;
  for (const hit of hits) {
    const source = ctx.createBufferSource(); source.buffer = buffer(ctx, hit.seconds, hit.signal);
    source.connect((combined ?? strip()).input); source.start(hit.at); source.stop(hit.at + hit.seconds);
  }
  const pcm = await output(ctx); for (const value of strips) value.dispose();
  insist(delayStorageUsage(ctx).usedBytes === 0, 'Disposed reference strips retained delay storage'); return pcm;
}
async function stemRender(rack: DrumPad[], hits: Hit[], raw = false, frozen?: Float32Array[]) {
  const ctx = new OfflineAudioContext(2, frames, rate); await registerProductionEffects(ctx);
  let fault: string | undefined;
  const stem = new MixStem(ctx, ctx.destination, message => { fault = message; }, false, raw);
  stem.setSourceChannels(2); stem.setDrumRack(rack); stem.mix(1, 0);
  const gain = stem.mixAutomation().gain; gain.cancelScheduledValues(0); gain.setValueAtTime(1, 0);
  stem.scheduleEffects(clock, 0, duration * 2, beat => beat / 2 + stem.padLatencyFrames / rate, undefined, beat => beat / 2);
  if (frozen) {
    const cached = ctx.createBuffer(2, frozen[0].length, rate);
    for (let c = 0; c < 2; c++) cached.copyToChannel(frozen[c], c);
    stem.playFrozen(cached, 0, 0);
  } else for (const hit of hits) stem.percussion(buffer(ctx, hit.seconds, hit.signal), hit.at, 1, hit.note, hit.note,
    rack.find(pad => pad.note === hit.note));
  const latency = stem.padLatencyFrames, pcm = await output(ctx); stem.dispose();
  insist(delayStorageUsage(ctx).usedBytes === 0, 'Disposed stem retained pad delay storage');
  if (fault) throw Error(fault); return { pcm, latency };
}

try {
  await check('Configured but unstruck pad effects align factory and processed pad timing', async () => {
    const devices = { ...neutralChannel, effects: [{ ...newTrackEffect('saturation'), mix: 0, output: 0 }] };
    const rack = [{ note: 36, assetId: 'source', gain: 1, devices }];
    const hit = { note: 42, at: 0, seconds: 0.1, signal: (i: number, c: number) => i === 960 ? c ? 0.125 : 0.25 : 0 };
    const fallback = await padRender(rack, [hit]), processed = await padRender(rack, [{ ...hit, note: 36 }]);
    const estimate = drumRackLatencyFrames(rack, await measureProductionEffectLatency(rate));
    const peak = (pcm: Float32Array[]) => pcm[0].reduce((best, value, i) => Math.abs(value) > Math.abs(pcm[0][best]) ? i : best, 0);
    insist(fallback.latency === estimate && estimate > 0, 'Pad latency estimate mismatch');
    insist(peak(fallback.pcm) === 960 + estimate && peak(processed.pcm) === 960 + estimate, 'Pad arrivals are not aligned');
    const bypass = await padRender([{ ...rack[0], devices: { ...devices, enabled: false } }], [hit]);
    insist(bypass.latency === 0 && peak(bypass.pcm) === 960, 'Pad bypass retained latency');
    return { estimate, fallbackPeak: peak(fallback.pcm), processedPeak: peak(processed.pcm), bypassPeak: peak(bypass.pcm) };
  });
  await check('Overlapping voices feed one shared pad compressor', async () => {
    const settings = { ...neutralChannel, effects: [{ ...newTrackEffect('compressor'), threshold: -18, ratio: 8, knee: 0, attack: 1, release: 50 }] };
    const signal: Signal = (i, c) => (c ? 0.15 : 0.3) * Math.sin(2 * Math.PI * 330 * i / rate);
    const hits = [{ note: 36, at: 0.1, seconds: 0.8, signal }, { note: 36, at: 0.3, seconds: 0.8, signal }];
    const shared = await padRender([{ note: 36, assetId: 'source', gain: 1, devices: settings }], hits);
    const expected = await compressorReference(settings, hits, true), separate = await compressorReference(settings, hits, false);
    const error = difference(expected, shared.pcm), individualDifference = difference(shared.pcm, separate);
    insist(error.peak < 1e-7, 'Pad processor does not equal the shared sum ' + JSON.stringify(error));
    insist(individualDifference.relative > 0.15, 'Polyphony failed to exercise shared nonlinear processing');
    return { sharedError: error, individualDifference };
  });
  await check('Source choke preserves the persistent pad delay tail', async () => {
    const delay = { ...newTrackEffect('delay'), sync: false, time: 100, feedback: 0.5, mix: 1 };
    const first = { note: 36, assetId: 'source', gain: 1, choke: 1 };
    const second = { note: 38, assetId: 'silence', gain: 1, choke: 1 };
    const hits = [{ note: 36, at: 0.1, seconds: 0.5, signal: (i: number, c: number) => (c ? 0.04 : 0.08) * Math.sin(2 * Math.PI * 330 * i / rate) },
      { note: 38, at: 0.18, seconds: 0.1, signal: () => 0 }];
    const dry = await stemRender([first, second], hits);
    const wet = await stemRender([{ ...first, devices: { ...neutralChannel, effects: [delay] } }, second], hits);
    const stopped = rms(dry.pcm[0], 0.32, 0.38), tail = rms(wet.pcm[0], 0.32, 0.38);
    insist(stopped === 0, 'Choke did not stop the original source');
    insist(tail > 0.005, 'Pad delay tail was disconnected with the source ' + tail);
    return { stoppedSourceRms: stopped, continuingTailRms: tail };
  });
  await check('Raw freeze captures pad processing once and frozen replay bypasses its graph', async () => {
    const settings = { ...neutralChannel, effects: [{ ...newTrackEffect('saturation'), drive: 18, output: -10, mix: 1 },
      { ...newTrackEffect('delay'), sync: false, time: 120, feedback: 0.2, mix: 0.3 }] };
    const rack = [{ note: 36, assetId: 'source', gain: 1, devices: settings }];
    const hits = [{ note: 36, at: 0.1, seconds: 0.3,
      signal: (i: number, c: number) => (c ? 0.07 : 0.1) * Math.sin(2 * Math.PI * 220 * i / rate) }];
    const live = await stemRender(rack, hits), frozen = await stemRender(rack, hits, true);
    const sourceError = difference(live.pcm, frozen.pcm);
    insist(sourceError.peak === 0, 'Freeze tap missed or duplicated pad processing ' + JSON.stringify(sourceError));
    const trimmed = frozen.pcm.map(channel => channel.slice(frozen.latency));
    const replay = await stemRender(rack, [], false, trimmed);
    const expected = trimmed.map(channel => { const full = new Float32Array(frames); full.set(channel); return full; });
    const replayError = difference(expected, replay.pcm);
    insist(replayError.peak === 0, 'Frozen playback reapplied pad FX or latency ' + JSON.stringify(replayError));
    return { sourceError, replayError, latencyTrimmedOnce: frozen.latency };
  });
} catch (error) { checks.push({ name: 'Fixture setup', passed: false, error: String(error) }); }
const passed = checks.filter(check => check.passed).length;
document.querySelector('#status')!.textContent = `${passed}/${checks.length} checks passed`;
document.querySelector('#report')!.textContent = JSON.stringify({ passed, total: checks.length, checks }, null, 2);
document.documentElement.dataset.result = passed === checks.length ? 'pass' : 'fail';
