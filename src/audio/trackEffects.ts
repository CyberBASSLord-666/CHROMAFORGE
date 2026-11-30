import { parametricQ } from '../studio/parametricEq';
import { motionValue, type MotionEffect, type TrackEffect } from '../studio/trackEffects';
import type { ArrangementClock } from '../studio/tempoClock';

type Clock = Pick<ArrangementClock, 'secondsAt' | 'beatAt' | 'bpmAt'>;
type Schedule = (clock: Clock, from: number, to: number, at: (beat: number) => number) => void;
interface Unit {
  id: string;
  key: string;
  input: AudioNode;
  output: AudioNode;
  set: (effect: TrackEffect, initial: boolean) => void;
  schedule?: Schedule;
  tempo?: (bpm: number, at: number) => void;
  dispose: () => void;
}
interface Path { units: Unit[]; level: GainNode }
const layout = (e: TrackEffect) => e.kind === 'filter' ? e.kind + '/' + e.type
  : e.kind === 'motion' ? e.kind + '/' + e.mode : e.kind;
const saturateCurve = Float32Array.from({ length: 32769 }, (_, i) => Math.tanh(4 * (i / 16384 - 1)));
const identityCurve = Float32Array.from({ length: 32769 }, (_, i) => 64 * (i / 16384 - 1));
const db = (value: number) => 10 ** (value / 20);

/** Native stereo nodes shared by monitored, frozen and offline Studio strips.
 * The motion schedule uses the song clock, not wall-clock timers or oscillator phase. */
export class TrackEffects {
  private current?: Path;
  private retiring?: Path;
  private timer?: ReturnType<typeof setTimeout>;
  private previous?: readonly TrackEffect[];
  private bpm = 120;
  private lastWindow?: { clock: Clock; from: number; to: number; at: (beat: number) => number };
  constructor(private ctx: BaseAudioContext, private input: AudioNode, private output: AudioNode) {}

  private adjust(param: AudioParam, value: number, initial: boolean) {
    const now = this.ctx.currentTime;
    if (initial) param.setValueAtTime(value, now);
    else param.setTargetAtTime(value, now, 0.008);
  }

  private unit(effect: TrackEffect): Unit {
    const ctx = this.ctx, common = { id: effect.id, key: layout(effect) };
    if (effect.kind === 'filter') {
      const filter = ctx.createBiquadFilter();
      filter.type = effect.type;
      return { ...common, input: filter, output: filter,
        set: (next, initial) => {
          if (next.kind !== 'filter') return;
          this.adjust(filter.frequency, Math.min(next.frequency, ctx.sampleRate * 0.499), initial);
          this.adjust(filter.Q, parametricQ(next.type, next.q), initial);
        }, dispose: () => filter.disconnect() };
    }
    if (effect.kind === 'saturation') {
      const input = ctx.createGain(), drive = ctx.createGain(), shape = ctx.createWaveShaper(),
        dryScale = ctx.createGain(), dryShape = ctx.createWaveShaper(),
        dry = ctx.createGain(), wet = ctx.createGain(), output = ctx.createGain();
      // Oversampling reduces the nonlinear stage's fold-back on bright material.
      shape.curve = saturateCurve;
      shape.oversample = '4x';
      // Match the wet resampling filter's delay in the dry path. Scaling around
      // the identity table retains 36 dB of floating-point input headroom.
      dryScale.gain.value = 1 / 64;
      dryShape.curve = identityCurve;
      dryShape.oversample = '4x';
      input.connect(dryScale).connect(dryShape).connect(dry).connect(output);
      input.connect(drive).connect(shape).connect(wet).connect(output);
      return { ...common, input, output,
        set: (next, initial) => {
          if (next.kind !== 'saturation') return;
          this.adjust(drive.gain, db(next.drive) / 4, initial);
          this.adjust(dry.gain, 1 - next.mix, initial);
          this.adjust(wet.gain, next.mix, initial);
          this.adjust(output.gain, db(next.output), initial);
        }, dispose: () => { for (const n of [input, drive, shape, dryScale, dryShape, dry, wet, output]) n.disconnect(); } };
    }
    let settings: MotionEffect = effect;
    const node = effect.mode === 'pan' ? ctx.createStereoPanner() : ctx.createGain();
    const parameter = 'pan' in node ? node.pan : node.gain;
    // Isolated pad/source auditions have no transport. They still offer motion,
    // using a local oscillator until the song scheduler supplies its first window.
    const oscillator = ctx.createOscillator(), depth = ctx.createGain();
    oscillator.connect(depth).connect(parameter);
    let scheduled = false, endTime = -Infinity, fallbackStopAt = Infinity;
    let bpm = this.bpm;
    let waveKey = '';
    const stopFallback = (at: number) => {
      if (at >= fallbackStopAt) return;
      fallbackStopAt = at;
      oscillator.stop(at);
    };
    const configureFallback = (initial: boolean) => {
      if (scheduled) return;
      const key = settings.shape + '/' + settings.phase;
      if (key !== waveKey) {
        waveKey = key;
        const real = new Float32Array(64), imaginary = new Float32Array(64);
        const phase = settings.phase * Math.PI / 180;
        for (let harmonic = 1; harmonic < 64; harmonic += 2) {
          if (settings.shape === 'sine' && harmonic !== 1) break;
          const coefficient = settings.shape === 'sine' ? 1
            : 8 / Math.PI ** 2 / harmonic ** 2 * (-1) ** ((harmonic - 1) / 2);
          real[harmonic] = coefficient * Math.sin(phase * harmonic);
          imaginary[harmonic] = coefficient * Math.cos(phase * harmonic);
        }
        oscillator.setPeriodicWave(ctx.createPeriodicWave(real, imaginary, { disableNormalization: true }));
      }
      this.adjust(oscillator.frequency, settings.sync ? bpm / 60 / settings.beats : settings.rate, initial);
      this.adjust(depth.gain, settings.depth * (settings.mode === 'pan' ? 1 : 0.5), initial);
      this.adjust(parameter, settings.mode === 'pan' ? 0 : 1 - settings.depth / 2, initial);
    };
    oscillator.start();
    return { ...common, input: node, output: node,
      set: (next, initial) => {
        if (next.kind !== 'motion') return;
        settings = next;
        configureFallback(initial);
      },
      tempo: (next, at) => {
        bpm = next;
        if (!scheduled && settings.sync) oscillator.frequency.setValueAtTime(bpm / 60 / settings.beats, at);
      },
      schedule: (clock, from, to, at) => {
        const rawStart = at(from), finish = at(to);
        if (finish <= rawStart || finish <= ctx.currentTime) return;
        scheduled = true;
        stopFallback(Math.max(ctx.currentTime, rawStart));
        let start = Math.max(rawStart, ctx.currentTime);
        // Consecutive scheduler boundaries are mathematically equal but can
        // differ by a floating-point ulp; native curves may not overlap.
        if (Math.abs(start - endTime) < 1e-7) start = endTime;
        if (start >= finish) return;
        if (start < endTime - 1e-7) parameter.cancelAndHoldAtTime(start);
        const frequency = settings.sync
          ? Math.max(clock.bpmAt(from), clock.bpmAt(to)) / 60 / settings.beats : settings.rate;
        const count = Math.max(3, Math.ceil((finish - start) * Math.max(64, frequency * 64)) + 1);
        const values = new Float32Array(count);
        const songStart = clock.secondsAt(from);
        for (let i = 0; i < count; i++) {
          const absolute = start + ((finish - start) * i) / (count - 1);
          const seconds = songStart + absolute - rawStart;
          values[i] = motionValue(settings, clock.beatAt(seconds), seconds);
        }
        parameter.setValueCurveAtTime(values, start, finish - start);
        endTime = finish;
      },
      dispose: () => {
        stopFallback(ctx.currentTime);
        oscillator.disconnect(); depth.disconnect(); node.disconnect();
      },
    };
  }

  private build(effects: readonly TrackEffect[]) {
    let source = this.input;
    const units = effects.map((e) => {
      const unit = this.unit(e);
      unit.set(e, true);
      source.connect(unit.input);
      source = unit.output;
      return unit;
    });
    const level = this.ctx.createGain();
    source.connect(level).connect(this.output);
    return { units, level };
  }
  private release(path?: Path) {
    if (!path) return;
    this.input.disconnect(path.units[0]?.input ?? path.level);
    for (const unit of path.units) unit.dispose();
    path.level.disconnect();
  }
  private refreshMotion(path: Path) {
    if (!this.lastWindow) return;
    const { clock, from, to, at } = this.lastWindow;
    // An edit must take over at the audible instant, not at the future edge of
    // the last look-ahead window. This also updates a currently decaying tail.
    const nowBeat = clock.beatAt(clock.secondsAt(from) + this.ctx.currentTime - at(from));
    if (nowBeat >= to) return;
    for (const unit of path.units) unit.schedule?.(clock, nowBeat, to, at);
  }
  set(effects: readonly TrackEffect[], immediate = false) {
    if (effects === this.previous) return;
    this.previous = effects;
    const active = effects.filter((e) => e.enabled), previous = this.current;
    const changed = !previous || active.length !== previous.units.length || active.some((e, i) =>
      e.id !== previous.units[i].id || layout(e) !== previous.units[i].key);
    if (!changed) {
      for (const [i, effect] of active.entries()) previous.units[i].set(effect, immediate);
      this.refreshMotion(previous);
      return;
    }
    const path = this.build(active);
    this.current = path;
    this.refreshMotion(path);
    clearTimeout(this.timer);
    this.release(this.retiring);
    this.retiring = undefined;
    if (!previous || immediate || this.ctx.state !== 'running') {
      this.release(previous);
      return;
    }
    const now = this.ctx.currentTime;
    path.level.gain.setValueAtTime(0, now);
    path.level.gain.linearRampToValueAtTime(1, now + 0.012);
    previous.level.gain.cancelAndHoldAtTime(now);
    previous.level.gain.linearRampToValueAtTime(0, now + 0.012);
    this.retiring = previous;
    this.timer = setTimeout(() => { this.release(this.retiring); this.retiring = undefined; }, 24);
  }
  setTempo(bpm: number, at: number) {
    this.bpm = bpm;
    for (const unit of this.current?.units ?? []) unit.tempo?.(bpm, at);
  }
  schedule(clock: Clock, from: number, to: number, at: (beat: number) => number) {
    this.lastWindow = { clock, from, to, at };
    for (const unit of this.current?.units ?? []) unit.schedule?.(clock, from, to, at);
  }
  dispose() {
    clearTimeout(this.timer);
    this.release(this.current); this.release(this.retiring);
    this.current = this.retiring = undefined;
  }
}
