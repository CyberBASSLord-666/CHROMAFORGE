import { TimelineAudioGraph, timelineLatencyFrames } from '../../src/timeline/audioGraph';
import { TimelineMixer, MIX_RATE, type OpenPCM } from '../../src/timeline/dsp';
import { emptyTimeline, newTimelineTrack, type TimelineState, parseTimeline } from '../../src/timeline/model';
import { measureProductionEffectLatency, registerProductionEffects } from '../../src/audio/trackEffects';
import { defaultTrackEffect } from '../../src/studio/trackEffects';
import { neutralChannel } from '../../src/studio/channelSettings';
import { InputMonitor } from '../../src/timeline/inputMonitor';
import { encodeWav } from '../../src/audio/wav';
import { inspectTimelineAudio, persistAudioBatch, openWavBlob } from '../../src/timeline/assets';
import { exportTimeline, RenderStream } from '../../src/timeline/render';
import { delayStorageUsage } from '../../src/audio/delayBudget';

const rate = MIX_RATE, frames = rate;
const pcm = [0, 1].map(channel => Float32Array.from({ length: frames }, (_, i) =>
  0.15 * Math.sin(2 * Math.PI * (channel ? 8701 : 7907) * i / rate)));
const open: OpenPCM = async () => ({ readFrames: async (start, count) => pcm.map(channel => channel.slice(start, start + count)) });
function fixture(): TimelineState {
  const timeline = emptyTimeline(60);
  timeline.lengthBeats = 1;
  timeline.assets = [{ id: 'verification-tone', name: 'Verification tone', channels: 2,
    sampleRate: rate, duration: 1, frames, bytes: frames * 8 + 58 }];
  const track = newTimelineTrack('Processed recording');
  track.id = 'recording'; track.pan = 0.27; track.gain = 0.4;
  track.takes = [{ id: 'take', name: 'Tone', assetId: timeline.assets[0].id, startBeat: 0,
    warp: [{ beat: 0, second: 0 }, { beat: 1, second: 1 }] }];
  track.sections = [{ id: 'comp', takeId: 'take', startBeat: 0, endBeat: 1 }];
  timeline.tracks = [track]; return timeline;
}
function difference(a: readonly Float32Array[], b: readonly Float32Array[]) {
  let peak = 0, energy = 0;
  for (let channel = 0; channel < a.length; channel++) for (let i = 0; i < a[channel].length; i++) {
    peak = Math.max(peak, Math.abs(a[channel][i] - b[channel][i])); energy += a[channel][i] ** 2;
  }
  return { peak, energy };
}
const insist = (condition: boolean, message: string) => { if (!condition) throw Error(message); };
async function render(timeline: TimelineState, chunk = 16384, additionalAlignment = 0, outputRate = rate) {
  const calibration = await measureProductionEffectLatency(outputRate);
  const padding = timelineLatencyFrames(timeline, calibration) + additionalAlignment;
  const outputFrames = Math.round(frames / rate * outputRate);
  const ctx = new OfflineAudioContext(2, outputFrames + padding, outputRate);
  await registerProductionEffects(ctx);
  const graph = new TimelineAudioGraph(ctx, timeline, ctx.destination, undefined, outputRate),
    mixer = new TimelineMixer(timeline, outputRate, open);
  graph.setLatencyAlignment(padding);
  try {
    for (let start = 0; start < outputFrames; start += chunk) {
      const count = Math.min(chunk, outputFrames - start);
      graph.queue(await mixer.readTracks(start, count), start, count, start / outputRate);
    }
    const output = await ctx.startRendering();
    return [output.getChannelData(0).slice(padding), output.getChannelData(1).slice(padding)];
  } finally {
    graph.dispose();
    insist(delayStorageUsage(ctx).usedBytes === 0, 'Timeline delay storage was not released.');
  }
}
/** A native DynamicsCompressor is not a unity-gain wire at ratio 1: its
 * browser-owned startup gain remains audible. Keep that legacy behavior and
 * compare PDC with an independently wired native reference, never a dry sum. */
async function independentCompressorPair(timeline: TimelineState, padding: number) {
  const ctx = new OfflineAudioContext(2, frames + padding, rate);
  const rows = await new TimelineMixer(timeline, rate, open).readTracks(0, frames);
  for (const [index, track] of timeline.tracks.entries()) {
    const buffer = ctx.createBuffer(2, frames, rate), source = ctx.createBufferSource(), level = ctx.createGain();
    buffer.copyToChannel(rows[track.id][0], 0); buffer.copyToChannel(rows[track.id][1], 1);
    source.buffer = buffer; level.gain.value = track.gain; level.connect(ctx.destination);
    if (index === 0) {
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = 0; compressor.ratio.value = 1; compressor.knee.value = 10;
      compressor.attack.value = neutralChannel.attack / 1000;
      compressor.release.value = neutralChannel.release / 1000;
      source.connect(compressor).connect(level);
    } else {
      const delay = ctx.createDelay((padding + 128) / rate);
      delay.delayTime.value = padding / rate;
      source.connect(delay).connect(level);
    }
    source.start();
  }
  const output = await ctx.startRendering();
  return [output.getChannelData(0).slice(padding), output.getChannelData(1).slice(padding)];
}
async function monitor(enabled: boolean) {
  const count = 8192, ctx = new OfflineAudioContext(4, count, rate);
  const source = ctx.createBufferSource(), input = ctx.createBuffer(4, count, rate);
  for (let channel = 0; channel < 4; channel++) input.getChannelData(channel).fill((channel + 1) / 10);
  source.buffer = input;
  const split = ctx.createChannelSplitter(4), dry = ctx.createChannelMerger(4);
  source.connect(split); split.connect(dry, 0, 2); split.connect(dry, 1, 3); dry.connect(ctx.destination);
  const graph = enabled ? new InputMonitor(ctx as unknown as AudioContext, source, 4,
    { channels: [2, 3], gain: 0.5, tempo: [{ beat: 0, bpm: 120 }], beat: 0 }) : undefined;
  source.start();
  const result = await ctx.startRendering(); graph?.dispose();
  return Array.from({ length: 4 }, (_, channel) => result.getChannelData(channel).slice());
}
document.querySelector<HTMLButtonElement>('#run')!.onclick = async () => {
  const button = document.querySelector<HTMLButtonElement>('#run')!, status = document.querySelector('#status')!;
  button.disabled = true;
  const checks: { name: string; pass: boolean; metrics?: unknown; error?: string }[] = [];
  const check = async (name: string, run: () => Promise<unknown>) => {
    status.textContent = name;
    try { checks.push({ name, pass: true, metrics: await run() }); }
    catch (error) { checks.push({ name, pass: false, error: String(error) }); }
    document.querySelector('#report')!.textContent = JSON.stringify(checks, null, 2);
  };
  await check('Neutral channel devices preserve comp, stereo pan and post-insert fader level', async () => {
    const timeline = fixture(), original = await new TimelineMixer(timeline, rate, open).read(0, frames);
    timeline.tracks[0].devices = { ...neutralChannel };
    const metrics = difference(original, await render(timeline));
    insist(metrics.peak < 1e-7 && metrics.energy > 10, JSON.stringify(metrics)); return metrics;
  });
  await check('Recorded audio filter is audible and independent of source chunk boundaries', async () => {
    const timeline = fixture(); timeline.tracks[0].devices = { ...neutralChannel,
      effects: [{ ...defaultTrackEffect('filter', 'filter'), frequency: 1000 }] };
    const a = await render(timeline, 16384), b = await render(timeline, 7777), metrics = difference(a, b);
    const filtered = a.flatMap(channel => [...channel]).reduce((sum, value) => sum + value * value, 0);
    const dry = await render(fixture()), original = dry.flatMap(channel => [...channel]).reduce((sum, value) => sum + value * value, 0);
    insist(metrics.peak < 2e-7 && filtered < original * 0.01 && filtered > 0, JSON.stringify({ ...metrics, filtered, original }));
    return { ...metrics, filteredToDry: filtered / original };
  });
  await check('A native compressor and dry recording match an independent aligned browser graph', async () => {
    const timeline = fixture(), second = structuredClone(timeline.tracks[0]);
    second.id = 'dry-reference'; second.name = 'Dry recording'; timeline.tracks.push(second);
    const calibration = await measureProductionEffectLatency(rate);
    const reference = await independentCompressorPair(timeline, calibration.compressor);
    timeline.tracks[0].devices = { ...neutralChannel, compressor: true, ratio: 1, threshold: 0 };
    const metrics = difference(reference, await render(timeline));
    insist(calibration.compressor > 0 && metrics.energy > 10 && metrics.peak < 3e-6, JSON.stringify(metrics));
    return { ...metrics, latencyFrames: calibration.compressor };
  });
  await check('Shared Studio padding preserves Timeline PCM and duration', async () => {
    const timeline = fixture();
    timeline.tracks[0].devices = { ...neutralChannel, compressor: true, ratio: 1, threshold: 0 };
    const reference = await render(timeline), actual = await render(timeline, 7777, 257);
    const metrics = difference(reference, actual);
    insist(actual[0].length === frames && metrics.peak < 3e-6 && metrics.energy > 10, JSON.stringify(metrics));
    return { ...metrics, additionalAlignmentFrames: 257, outputFrames: actual[0].length };
  });
  await check('48 kHz playback of 44.1 kHz sources has no per-window resampling seams', async () => {
    const timeline = fixture();
    timeline.tracks[0].devices = { ...neutralChannel, compressor: true, ratio: 1, threshold: 0,
      effects: [{ ...defaultTrackEffect('filter', 'filter'), frequency: 3200 }] };
    const whole = await render(timeline, 48000, 0, 48000), chunked = await render(timeline, 7777, 0, 48000);
    const metrics = difference(whole, chunked);
    insist(chunked[0].length === 48000 && metrics.peak < 2e-7 && metrics.energy > 0.01, JSON.stringify(metrics));
    return { ...metrics, sourceRate: rate, outputRate: 48000, outputFrames: chunked[0].length };
  });
  await check('Input monitoring selects the requested pair without altering the dry capture branch', async () => {
    const dry = await monitor(false), wet = await monitor(true);
    const metrics = difference(dry.slice(2), wet.slice(2));
    const left = wet[0][4096], right = wet[1][4096];
    insist(metrics.peak === 0 && metrics.energy > 100 && Math.abs(left - 0.15) < 1e-7 &&
      Math.abs(right - 0.2) < 1e-7, JSON.stringify({ ...metrics, left, right }));
    return { ...metrics, left, right };
  });
  await check('Streamed Timeline WAV contains the same processed PCM as playback', async () => {
    const bytes = new Float32Array(frames * 2);
    for (let i = 0; i < frames; i++) { bytes[2 * i] = pcm[0][i]; bytes[2 * i + 1] = pcm[1][i]; }
    const prepared = await inspectTimelineAudio(encodeWav([bytes.buffer], rate, 'float32'), 'CHROMAFORGE verification tone.wav');
    await persistAudioBatch([prepared]);
    const timeline = fixture(); timeline.assets = [prepared.ref]; timeline.tracks[0].takes[0].assetId = prepared.ref.id;
    timeline.tracks[0].devices = { ...neutralChannel, compressor: true, ratio: 1, threshold: 0,
      effects: [{ ...defaultTrackEffect('filter', 'filter'), frequency: 1800 }] };
    const validated = parseTimeline(timeline), expected = await render(validated);
    const wav = await exportTimeline(validated, { precision: 'float32' });
    const actual = await (await openWavBlob(wav)).readFrames(0, frames), metrics = difference(expected, actual);
    insist(wav.size === frames * 8 + 58 && metrics.peak < 2e-7 && metrics.energy > 0.001,
      JSON.stringify({ ...metrics, bytes: wav.size })); return { ...metrics, bytes: wav.size, frames };
  });
  await check('The production worker honors the live output rate for bounded track windows', async () => {
    const bytes = new Float32Array(frames * 2);
    for (let i = 0; i < frames; i++) { bytes[2 * i] = pcm[0][i]; bytes[2 * i + 1] = pcm[1][i]; }
    const prepared = await inspectTimelineAudio(encodeWav([bytes.buffer], rate, 'float32'), 'CHROMAFORGE verification tone.wav');
    await persistAudioBatch([prepared]);
    const timeline = fixture(); timeline.assets = [prepared.ref]; timeline.tracks[0].takes[0].assetId = prepared.ref.id;
    const stream = new RenderStream(timeline, undefined, 48000);
    try {
      const expected = new TimelineMixer(timeline, 48000, open);
      let peak = 0, energy = 0;
      for (let start = 0; start < stream.total; start += 7777) {
        const count = Math.min(7777, stream.total - start);
        const rows = await stream.readTracks(start, count), reference = await expected.readTracks(start, count);
        const metrics = difference(reference.recording, rows.recording);
        peak = Math.max(peak, metrics.peak); energy += metrics.energy;
      }
      insist(stream.total === 48000 && stream.sampleRate === 48000 && peak < 1e-7 && energy > 10,
        JSON.stringify({ peak, energy, frames: stream.total }));
      return { peak, energy, outputRate: stream.sampleRate, frames: stream.total };
    } finally { stream.close(); }
  });
  status.textContent = `${checks.filter(check => check.pass).length}/${checks.length} checks passed`;
  document.documentElement.dataset.result = checks.every(check => check.pass) ? 'pass' : 'fail';
  button.disabled = false;
};
