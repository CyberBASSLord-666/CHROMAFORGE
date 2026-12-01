import { TrackEffects, registerProductionEffects, measureProductionEffectLatency, channelSettingsLatencyFrames,
  type EffectSampler } from '../../src/audio/trackEffects';
import { captureRackVariation, effectiveTrackEffects, newTrackEffect, recallRackVariation, type TrackEffect } from '../../src/studio/trackEffects';
import { ArrangementClock } from '../../src/studio/tempoClock';
import { mixValueAt, type MixPoint } from '../../src/studio/mixAutomation';
import { ReturnBus } from '../../src/audio/returnBus';
import { defaultRouting, type StudioRouting } from '../../src/studio/routing';
import { neutralChannel, type ChannelSettings } from '../../src/studio/channelSettings';
import { ChannelDevices } from '../../src/audio/channelDevices';
import { delayStorageUsage } from '../../src/audio/delayBudget';

const rate = 48000, duration = 3, frames = rate * duration;
const clock = new ArrangementClock([{ beat: 0, bpm: 100, rampTo: 160 }, { beat: 6, bpm: 160 }]);
type Signal = (frame: number, channel: number) => number;
const tone: Signal = (i, c) => 0.05 * Math.sin(2 * Math.PI * (c ? 330 : 220) * i / rate);
const impulse: Signal = (i, c) => i === 960 ? c ? 0.25 : 1 : 0;
const checks: { name: string; passed: boolean; metrics?: unknown; error?: string }[] = [];
function insist(value: boolean, message: string) { if (!value) throw Error(message); }
function rms(data: Float32Array, from: number, to: number) {
  let sum = 0, count = 0;
  for (let i = Math.floor(from * rate); i < Math.min(data.length, to * rate); i++) { sum += data[i] ** 2; count++; }
  return Math.sqrt(sum / Math.max(1, count));
}
function difference(a: readonly Float32Array[], b: readonly Float32Array[]) {
  let error = 0, energy = 0, peak = 0;
  for (let c = 0; c < a.length; c++) for (let i = 0; i < a[c].length; i++) {
    const delta = a[c][i] - b[c][i]; error += delta ** 2; energy += a[c][i] ** 2; peak = Math.max(peak, Math.abs(delta));
  }
  return { relative: Math.sqrt(error / Math.max(1e-30, energy)), peak };
}
async function render(effects: TrackEffect[], signal: Signal = tone, sample?: EffectSampler, windows?: number[], channel?: Readonly<ChannelSettings>) {
  const ctx = new OfflineAudioContext(2, frames, rate);
  await registerProductionEffects(ctx);
  const input = ctx.createBuffer(2, frames, rate);
  for (let c = 0; c < 2; c++) {
    const data = input.getChannelData(c);
    for (let i = 0; i < frames; i++) data[i] = signal(i, c);
  }
  const source = ctx.createBufferSource(); source.buffer = input;
  const graph = channel ? new ChannelDevices(ctx, ctx.destination) : new TrackEffects(ctx, source, ctx.destination);
  if (graph instanceof ChannelDevices) { graph.set({ ...channel!, effects }, true); source.connect(graph.input); }
  else graph.set(effects, true);
  const boundaries = [0, ...(windows ?? []), clock.beatAt(duration)];
  for (let i = 1; i < boundaries.length; i++) {
    if (graph instanceof ChannelDevices) graph.scheduleEffects(clock, boundaries[i - 1], boundaries[i], beat => clock.secondsAt(beat), sample);
    else graph.schedule(clock, boundaries[i - 1], boundaries[i], beat => clock.secondsAt(beat), sample);
  }
  source.start();
  const output = await ctx.startRendering();
  const result = { pcm: [output.getChannelData(0).slice(), output.getChannelData(1).slice()], latency: graph.latencyFrames };
  graph.dispose();
  insist(delayStorageUsage(ctx).usedBytes === 0, 'Disposed effect graph retained delay storage');
  for (const plane of result.pcm) insist(plane.every(Number.isFinite), 'Non-finite rendered PCM');
  return result;
}
async function check(name: string, run: () => Promise<unknown>) {
  const item = document.createElement('li'); item.textContent = name + ' — running'; document.querySelector('#checks')!.append(item);
  try { const metrics = await run(); checks.push({ name, passed: true, metrics }); item.textContent = name + ' — PASS'; item.className = 'pass'; }
  catch (error) { checks.push({ name, passed: false, error: String(error) }); item.textContent = name + ' — FAIL: ' + error; item.className = 'fail'; }
}
function withoutMacros(effects: readonly TrackEffect[]): TrackEffect[] {
  return effects.map(effect => effect.kind === 'rack' ? { ...effect, macros: undefined,
    chains: effect.chains.map(chain => ({ ...chain, effects: withoutMacros(chain.effects) })) } : effect);
}
async function renderBus(routing: StudioRouting, destination: 'group' | 'echo') {
  const ctx = new OfflineAudioContext(2, frames, rate); await registerProductionEffects(ctx);
  const input = ctx.createBuffer(2, frames, rate);
  for (let c = 0; c < 2; c++) {
    const data = input.getChannelData(c);
    for (let i = 0; i < frames; i++) data[i] = tone(i, c);
  }
  const source = ctx.createBufferSource(); source.buffer = input;
  const bus = new ReturnBus(ctx, ctx.destination); bus.configure(routing, true, 120);
  source.connect(destination === 'echo' ? bus.echo : bus.group({ group: 'group', echo: 0, room: 0 }));
  const steady = new ArrangementClock([{ beat: 0, bpm: 120 }]);
  bus.scheduleEffects(steady, 0, 6, beat => beat / 2); source.start();
  const result = await ctx.startRendering(), pcm = [result.getChannelData(0).slice(), result.getChannelData(1).slice()];
  bus.dispose(); insist(delayStorageUsage(ctx).usedBytes === 0, 'Disposed return graph retained delay storage'); return pcm;
}

try {
  await check('Nested parallel racks preserve unity and stereo', async () => {
    const rack = newTrackEffect('rack'); rack.chains[1].effects = [newTrackEffect('rack')];
    const dry = await render([]), wet = await render([rack]);
    const error = difference(dry.pcm, wet.pcm);
    insist(error.peak < 1e-7, 'Unity rack error ' + error.peak); return error;
  });
  await check('Whole rack bypass restores the dry source', async () => {
    const rack = newTrackEffect('rack'); rack.chains[0].effects = [newTrackEffect('saturation'), newTrackEffect('reverb')];
    rack.enabled = false;
    const error = difference((await render([])).pcm, (await render([rack])).pcm);
    insist(error.peak === 0, 'Bypass changed PCM'); return error;
  });
  await check('Parallel saturation aligns native oversampling latency', async () => {
    const saturation = { ...newTrackEffect('saturation'), drive: 0, mix: 1, output: 0 };
    const signal: Signal = (i, c) => 0.01 * Math.sin(2 * Math.PI * (c ? 7000 : 8000) * i / rate);
    const rack = newTrackEffect('rack'); rack.chains[0].effects = [saturation];
    const wet = await render([saturation], signal), parallel = await render([rack], signal);
    const expected = wet.pcm.map((data, c) => Float32Array.from(data, (v, i) =>
      0.5 * v + 0.5 * (i < wet.latency ? 0 : signal(i - wet.latency, c))));
    const error = difference(expected, parallel.pcm);
    insist(error.relative < 1e-4, 'Parallel alignment error ' + error.relative);
    return { delayFrames: wet.latency, ...error };
  });
  await check('Stereo delay emits its first repeat at the selected time', async () => {
    const delay = { ...newTrackEffect('delay'), sync: false, time: 100, feedback: 0, mix: 1 };
    const output = await render([delay], impulse); let peak = 0;
    output.pcm[0].forEach((value, index) => { if (Math.abs(value) > Math.abs(output.pcm[0][peak])) peak = index; });
    insist(Math.abs(peak - (960 + 4800)) <= 1, 'Delay first repeat at ' + peak);
    insist(Math.abs(output.pcm[1][peak] / output.pcm[0][peak] - 0.25) < 1e-6, 'Stereo image changed');
    return { repeatFrame: peak, expectedFrame: 5760 };
  });
  await check('Room decay changes the measured tail and remains stable', async () => {
    const short = await render([{ ...newTrackEffect('reverb'), decay: 0.3, mix: 1 }], impulse);
    const long = await render([{ ...newTrackEffect('reverb'), decay: 3, mix: 1 }], impulse);
    const shortTail = rms(short.pcm[0], 1, 1.5), longTail = rms(long.pcm[0], 1, 1.5);
    const early = rms(long.pcm[0], 0.3, 0.8), late = rms(long.pcm[0], 2.5, 3);
    const metrics = { shortTail, longTail, early, late, lateToEarly: late / early };
    insist(longTail > shortTail * 20 + 1e-8, 'Room decay did not change the tail ' + JSON.stringify(metrics));
    insist(late < early, 'Room feedback grew ' + JSON.stringify(metrics));
    return metrics;
  });
  await check('Chorus widens a mono source and repeats deterministically', async () => {
    const chorus = newTrackEffect('chorus'), mono: Signal = i => 0.08 * Math.sin(2 * Math.PI * 440 * i / rate);
    const a = await render([chorus], mono), b = await render([chorus], mono);
    const stereo = difference([a.pcm[0]], [a.pcm[1]]), repeat = difference(a.pcm, b.pcm);
    insist(stereo.relative > 0.01, 'Chorus stayed mono'); insist(repeat.peak === 0, 'Repeated chorus render differs');
    return { stereoDifference: stereo.relative, repeatedPeakError: repeat.peak };
  });
  await check('Worklet compressor links channels and adds no signal delay', async () => {
    const comp = { ...newTrackEffect('compressor'), threshold: -24, ratio: 8, knee: 0, attack: 1, release: 50 };
    const step: Signal = (i, c) => i >= 960 && i < rate * 2 ? c ? 0.15 : 0.3 : 0;
    const output = await render([comp], step), first = output.pcm[0].findIndex(v => v !== 0);
    insist(first === 960, 'Compressor introduced latency');
    insist(rms(output.pcm[0], 0.5, 1) < 0.12, 'Compression did not reduce signal');
    insist(Math.abs(output.pcm[1][rate] / output.pcm[0][rate] - 0.5) < 1e-6, 'Stereo link changed balance');
    return { firstFrame: first, steadyLevel: output.pcm[0][rate] };
  });
  await check('Noise gate opens on either channel and closes through its range', async () => {
    const gate = { ...newTrackEffect('gate'), threshold: -35, hold: 10, release: 30, range: 60 };
    const signal: Signal = (i, c) => i >= rate * 0.5 && i < rate ? c ? 0.3 : 0.03 : 0.0001;
    const output = await render([gate], signal);
    const open = rms(output.pcm[0], 0.8, 0.9), closed = rms(output.pcm[0], 2, 2.5);
    insist(open > 0.029, 'Gate did not open'); insist(closed < 1.01e-7, 'Gate range not reached');
    return { open, closed };
  });
  await check('Automated LFO rate and depth match across arbitrary scheduler windows', async () => {
    const motion = { ...newTrackEffect('motion'), mode: 'tremolo' as const, sync: false };
    const lanes: Record<string, MixPoint[]> = {
      rate: [{ beat: 0, value: 0.2, curve: 'linear' }, { beat: 3, value: 8, curve: 'hold' }],
      depth: [{ beat: 0, value: 0.2, curve: 'hold' }, { beat: 1.137, value: 1, curve: 'linear' },
        { beat: 3.33, value: 0.8, incomingValue: 0.4, curve: 'hold' }],
    };
    const sample: EffectSampler = Object.assign((id: string, key: string, beat: number) =>
      id === motion.id && lanes[key] ? mixValueAt(lanes[key], beat, motion[key as 'rate' | 'depth']) : undefined,
    { points: (id: string, key: string) => id === motion.id ? lanes[key] ?? [] : [] });
    const whole = await render([motion], tone, sample), windowed = await render([motion], tone, sample, [0.333, 0.792, 1.505, 2.987, 3.657, 4.121]);
    const error = difference(whole.pcm, windowed.pcm);
    insist(error.relative < 1e-5, 'Automation window dependence ' + error.relative); return error;
  });
  await check('Group inserts process the combined source before the group fader', async () => {
    const devices = { ...neutralChannel, effects: [{ ...newTrackEffect('saturation'), drive: 24, output: -6, mix: 1 }] };
    const group = { id: 'group', name: 'Group', gain: 1, mute: false, devices };
    const full = await renderBus({ ...defaultRouting, groups: [group] }, 'group');
    const half = await renderBus({ ...defaultRouting, groups: [{ ...group, gain: 0.5 }] }, 'group');
    const expected = full.map(data => Float32Array.from(data, v => v / 2)), error = difference(expected, half);
    insist(error.peak < 1e-7, 'Group fader changes effect drive ' + JSON.stringify(error));
    const dry = await renderBus({ ...defaultRouting, groups: [{ id: 'group', name: 'Group', gain: 1, mute: false }] }, 'group');
    const original = [Float32Array.from({ length: frames }, (_, i) => tone(i, 0)), Float32Array.from({ length: frames }, (_, i) => tone(i, 1))];
    const legacy = difference(original, dry); insist(legacy.peak === 0, 'Legacy group changed PCM');
    return { processedPeakError: error.peak, legacyPeakError: legacy.peak };
  });
  await check('Echo return inserts precede its fader and preserve independent settings', async () => {
    const echoDevices = { ...neutralChannel, effects: [{ ...newTrackEffect('saturation'), drive: 24, output: -6, mix: 1 }] };
    const routing = { ...defaultRouting, feedback: 0, echoGain: 1, roomGain: 0, echoDevices };
    const full = await renderBus(routing, 'echo'), half = await renderBus({ ...routing, echoGain: 0.5 }, 'echo');
    const expected = full.map(data => Float32Array.from(data, v => v / 2)), error = difference(expected, half);
    insist(error.peak < 1e-7, 'Return fader changes insert drive ' + JSON.stringify(error));
    insist(rms(full[0], 1, 2) > 0.1, 'Return insert did not process audio'); return error;
  });
  await check('Pre-allocation latency estimates match nested channel graphs and bypass', async () => {
    const measured = await measureProductionEffectLatency(rate);
    const ctx = new OfflineAudioContext(2, 1024, rate); await registerProductionEffects(ctx);
    const rack = newTrackEffect('rack'), nested = newTrackEffect('rack');
    nested.chains[0].effects = [newTrackEffect('saturation'), newTrackEffect('saturation')];
    rack.chains[1].effects = [nested]; rack.chains[1].enabled = false;
    const devices = { ...neutralChannel, compressor: true, ratio: 1, effects: [newTrackEffect('saturation'), rack] };
    const strip = new ChannelDevices(ctx, ctx.destination); strip.set(devices, true);
    const estimate = channelSettingsLatencyFrames(devices, measured), actual = strip.latencyFrames;
    insist(estimate === actual && actual > 0, 'Channel latency mismatch ' + JSON.stringify({ estimate, actual, measured }));
    const bypass = { ...devices, enabled: false }; strip.set(bypass, true);
    insist(channelSettingsLatencyFrames(bypass, measured) === strip.latencyFrames && strip.latencyFrames === 0, 'Bypass retains latency');
    strip.dispose(); insist(delayStorageUsage(ctx).usedBytes === 0, 'Disposed strip retained delay storage');
    return { ...measured, estimated: estimate, actual };
  });
  await check('Nested static macros and recalled variations match the resolved device graph', async () => {
    const rack = newTrackEffect('rack'), nested = newTrackEffect('rack'), filter = newTrackEffect('filter');
    rack.chains = [rack.chains[0]]; rack.chains[0].gain = 1;
    nested.chains = [nested.chains[0]]; nested.chains[0].gain = 1;
    nested.chains[0].effects = [filter]; rack.chains[0].effects = [nested]; rack.macro1 = 0.28;
    rack.macros = [{ key: 'macro1', name: 'Color', mappings: [
      { effectId: nested.id, key: 'macro2', min: 1, max: 0 },
      { effectId: rack.chains[0].id, key: 'gain', min: 0.3, max: 1.2 },
    ] }];
    nested.macros = [{ key: 'macro2', name: 'Brightness', mappings: [{ effectId: filter.id, key: 'frequency', min: 100, max: 9000 }] }];
    rack.variations = [captureRackVariation(rack, 'Color')];
    const original = await render([rack]), expected = await render(withoutMacros(effectiveTrackEffects([rack])));
    const staticError = difference(expected.pcm, original.pcm);
    insist(staticError.peak < 1e-7, 'Static macro graph mismatch ' + JSON.stringify(staticError));
    const recalled = recallRackVariation({ ...rack, macro1: 0.9 }, rack.variations[0].id);
    const recallError = difference(original.pcm, (await render([recalled])).pcm);
    insist(recallError.peak === 0, 'Variation recall changed PCM ' + JSON.stringify(recallError));
    return { staticError, recallError };
  });
  await check('Automated inverted macros preserve held jumps and accumulated motion phase', async () => {
    const rack = newTrackEffect('rack'), motion = { ...newTrackEffect('motion'), mode: 'tremolo' as const, sync: false, depth: 0.9 };
    rack.chains = [rack.chains[0]]; rack.chains[0].gain = 1; rack.chains[0].effects = [motion]; rack.macro1 = 0.25;
    rack.macros = [{ key: 'macro1', name: 'Speed', mappings: [{ effectId: motion.id, key: 'rate', min: 8, max: 0.05 }] }];
    const points: MixPoint[] = [{ beat: 0.47, value: 0.2, curve: 'hold' }, { beat: 1.137, value: 0.8, curve: 'linear' },
      { beat: 3.33, value: 0.4, incomingValue: 0.6, curve: 'hold' }];
    const mapped = (value: number) => 8 - 7.95 * value;
    const directPoints = points.map(point => ({ ...point, value: mapped(point.value),
      ...(point.incomingValue === undefined ? {} : { incomingValue: mapped(point.incomingValue) }) }));
    const macroSample: EffectSampler = Object.assign((id: string, key: string, beat: number) =>
      id === rack.id && key === 'macro1' ? mixValueAt(points, beat, 0.25) : undefined,
    { points: (id: string, key: string) => id === rack.id && key === 'macro1' ? points : [] });
    const directSample: EffectSampler = Object.assign((id: string, key: string, beat: number) =>
      id === motion.id && key === 'rate' ? mixValueAt(directPoints, beat, mapped(0.25)) : undefined,
    { points: (id: string, key: string) => id === motion.id && key === 'rate' ? directPoints : [] });
    const automated = await render([rack], tone, macroSample, [0.333, 0.792, 1.505, 2.987, 3.657, 4.121]);
    const direct = await render(withoutMacros(effectiveTrackEffects([rack])), tone, directSample);
    const error = difference(direct.pcm, automated.pcm);
    insist(error.relative < 1e-5, 'Macro automation differs from direct envelope ' + JSON.stringify(error)); return error;
  });
  await check('Direct device automation overrides mapped controls before and after its first knot', async () => {
    const rack = newTrackEffect('rack'), motion = { ...newTrackEffect('motion'), mode: 'tremolo' as const, sync: false, depth: 0.7 };
    rack.chains = [rack.chains[0]]; rack.chains[0].gain = 1; rack.chains[0].effects = [motion]; rack.macro1 = 0.15;
    rack.macros = [{ key: 'macro1', name: 'Depth', mappings: [{ effectId: motion.id, key: 'depth', min: 1, max: 0 }] }];
    const macroPoints: MixPoint[] = [{ beat: 0, value: 0.2, curve: 'linear' }, { beat: 4, value: 0.9, curve: 'hold' }];
    const directPoints: MixPoint[] = [{ beat: 1.123, value: 0.3, curve: 'linear' },
      { beat: 3.237, value: 0.8, incomingValue: 0.6, curve: 'hold' }];
    const directSample: EffectSampler = Object.assign((id: string, key: string, beat: number) =>
      id === motion.id && key === 'depth' ? mixValueAt(directPoints, beat, motion.depth) : undefined,
    { points: (id: string, key: string) => id === motion.id && key === 'depth' ? directPoints : [] });
    const sample: EffectSampler = Object.assign((id: string, key: string, beat: number) =>
      id === rack.id && key === 'macro1' ? mixValueAt(macroPoints, beat, rack.macro1!) : directSample(id, key, beat),
    { points: (id: string, key: string) => id === rack.id && key === 'macro1' ? macroPoints : directSample.points!(id, key) });
    const reference = await render(withoutMacros([rack]), tone, directSample), overridden = await render([rack], tone, sample);
    const error = difference(reference.pcm, overridden.pcm);
    insist(error.peak < 1e-7, 'Direct automation lost priority ' + JSON.stringify(error)); return error;
  });
  await check('Serial motion follows source samples through native saturation and channel compressor latency', async () => {
    const motion = { ...newTrackEffect('motion'), mode: 'tremolo' as const, sync: false, rate: 2, depth: 0.8 };
    const saturation = { ...newTrackEffect('saturation'), mix: 0, output: 0 };
    const signal: Signal = (i, channel) => i < 960 ? 0 : tone(i, channel);
    const cases = [
      { effects: [saturation], channel: undefined },
      { effects: [] as TrackEffect[], channel: { ...neutralChannel, compressor: true, ratio: 1 } },
    ];
    const metrics = [];
    for (const item of cases) {
      const dry = await render(item.effects, signal, undefined, undefined, item.channel);
      const processed = await render([...item.effects, motion], signal, undefined, [0.333, 0.792, 1.505, 2.987, 3.657], item.channel);
      const expected = dry.pcm.map(data => Float32Array.from(data, (value, i) => value *
        (1 - motion.depth / 2 + motion.depth / 2 * Math.sin(2 * Math.PI * motion.rate * (i - dry.latency) / rate))));
      const error = difference(expected, processed.pcm);
      insist(error.relative < 5e-5, 'Intrinsic delay changed modulation phase ' + JSON.stringify({ latency: dry.latency, error }));
      metrics.push({ delayFrames: dry.latency, ...error });
    }
    return metrics;
  });
  await check('Rack output automation lands after its aligned parallel signal delay', async () => {
    const rack = newTrackEffect('rack'); rack.chains[0].effects = [{ ...newTrackEffect('saturation'), mix: 0, output: 0 }];
    const points: MixPoint[] = [{ beat: 0, value: 0, curve: 'hold' }, { beat: 1.123, value: -12, curve: 'hold' }];
    const sample: EffectSampler = Object.assign((id: string, key: string, beat: number) =>
      id === rack.id && key === 'output' ? mixValueAt(points, beat, 0) : undefined,
    { points: (id: string, key: string) => id === rack.id && key === 'output' ? points : [] });
    const dry = await render([rack]), processed = await render([rack], tone, sample);
    const expectedFrame = Math.ceil(clock.secondsAt(points[1].beat) * rate + dry.latency);
    const expected = dry.pcm.map((data, channel) => Float32Array.from(data, (value, i) =>
      Math.abs(i - expectedFrame) <= 1 ? processed.pcm[channel][i] : value * (i < expectedFrame ? 1 : 10 ** (-12 / 20))));
    const error = difference(expected, processed.pcm);
    const changedFrame = processed.pcm[0].findIndex((value, i) => i >= expectedFrame - dry.latency - 4 && Math.abs(value - dry.pcm[0][i]) > 1e-5);
    insist(error.peak < 1e-7 && Math.abs(changedFrame - expectedFrame) <= 1,
      'Rack output envelope missed its source sample ' + JSON.stringify({ error, expectedFrame, changedFrame }));
    return { ...error, expectedFrame, changedFrame, rackLatency: dry.latency };
  });
} catch (error) { checks.push({ name: 'Fixture setup', passed: false, error: String(error) }); }
const passed = checks.filter(c => c.passed).length;
document.querySelector('#status')!.textContent = `${passed}/${checks.length} checks passed`;
document.querySelector('#report')!.textContent = JSON.stringify({ passed, total: checks.length, checks }, null, 2);
document.documentElement.dataset.result = passed === checks.length ? 'pass' : 'fail';
