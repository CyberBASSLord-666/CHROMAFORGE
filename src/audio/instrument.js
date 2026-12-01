// All time-critical synthesis runs on the audio rendering thread. Events carry
// absolute sample positions. The UI receives envelope snapshots, never clock ticks.
const POLYPHONY = 16;
const CONTROL_STRIDE = 8;
const TABLE_SIZE = 2048;
const sine = Float64Array.from({ length: TABLE_SIZE + 1 }, (_, i) =>
  Math.sin((i * 2 * Math.PI) / TABLE_SIZE),
);
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
function mappedDegree(note, map) {
  const delta = note - map.middleKey,
    size = map.degree.length;
  if (!size) return delta;
  const cycle = Math.floor(delta / size),
    entry = map.degree[delta - cycle * size];
  return entry === null ? null : entry + cycle * map.formalOctave;
}
function centsAt(steps, degree) {
  const cycle = Math.floor(degree / steps.length),
    index = degree - cycle * steps.length;
  return cycle * steps[steps.length - 1] + (index ? steps[index - 1] : 0);
}
function hz(note, tuning) {
  if (!tuning) return 440 * 2 ** ((note - 69) / 12);
  let cents;
  const map = tuning.keyboardMap;
  if (map) {
    if (note < map.firstKey || note > map.lastKey) return 440 * 2 ** ((note - 69) / 12);
    const degree = mappedDegree(note, map);
    if (degree === null) return null;
    cents =
      centsAt(tuning.cents, degree) -
      centsAt(tuning.cents, mappedDegree(tuning.referenceNote, map));
  } else {
    cents = centsAt(tuning.cents, note - tuning.referenceNote);
  }
  // Keep extreme repeated periods finite. The limits are far outside the audio band.
  return tuning.referenceHz * 2 ** clamp(cents / 1200, -64, 64);
}
function sinus(p) {
  const index = p * TABLE_SIZE;
  const i = index | 0;
  return sine[i] + (sine[i + 1] - sine[i]) * (index - i);
}
// Polynomial corrections at each discontinuity suppress the audible aliases
// of naive digital saw and pulse oscillators.
function blep(p, dt) {
  if (p < dt) {
    const x = p / dt;
    return 2 * x - x * x - 1;
  }
  if (p > 1 - dt) {
    const x = (p - 1) / dt;
    return x * x + 2 * x + 1;
  }
  return 0;
}
// Digital sine FM implements the carrier phase displacement in radians. The
// modulator has its own continuous phase, including for inharmonic ratios.
function fmCarrier(carrier, modulator, index) {
  const phase = carrier + (sinus(modulator) * index) / (2 * Math.PI);
  return sinus(phase - Math.floor(phase));
}

// The four-operator path is separate from the established two-operator oscillator.
// Keep this class in the self-contained worklet asset: live and offline rendering
// instantiate the same implementation at their own (possibly oversampled) rate.
const fm4Routes = {
  stack: { sources: [2, 4, 8, 0], carriers: 1 },
  pairs: { sources: [2, 0, 8, 0], carriers: 5 },
  fan: { sources: [14, 0, 0, 0], carriers: 1 },
  additive: { sources: [0, 0, 0, 0], carriers: 15 },
};
const fm4Defaults = [
  { ratio: 1, level: 1, attack: 0.004, decay: 1.1, sustain: 0.42, release: 0.6 },
  { ratio: 2, level: 0.34, attack: 0.003, decay: 0.45, sustain: 0.06, release: 0.28 },
  { ratio: 1, level: 0.6, attack: 0.004, decay: 0.8, sustain: 0.36, release: 0.5 },
  { ratio: 3, level: 0.2, attack: 0.002, decay: 0.24, sustain: 0.03, release: 0.19 },
];
const fm4Bound = (value, fallback, min, max) => Number.isFinite(value) ? clamp(value, min, max) : fallback;

export class Fm4Voice {
  constructor(rate, config = null, phase = 0) {
    this.rate = rate;
    this.smooth = 1 - Math.exp(-1 / (0.008 * rate));
    this.base = 0;
    this.held = true;
    this.previous4 = 0;
    this.feedback = 0;
    this.phases = new Float64Array(4);
    this.envelopes = new Float64Array(4);
    this.attacking = new Uint8Array([1, 1, 1, 1]);
    this.releaseSteps = new Float64Array(4);
    this.ratios = new Float64Array(4);
    this.levels = new Float64Array(4);
    this.steps = new Float64Array(4);
    this.bandGains = new Float64Array(4);
    this.output = new Float64Array(4);
    this.routing = new Float64Array(16);
    this.carriers = new Float64Array(4);
    this.configure(config, true);
    for (let i = 0; i < 4; i++) this.phases[i] = (phase * this.ratios[i]) % 1;
  }

  configure(config, instant = false) {
    const selected = config && Object.hasOwn(fm4Routes, config.algorithm) ? config.algorithm : 'pairs';
    this.route = fm4Routes[selected];
    this.targetFeedback = fm4Bound(config?.feedback, 0, 0, 0.95);
    this.operators = fm4Defaults.map((fallback, i) => {
      const op = config?.operators?.[i];
      return {
        ratio: fm4Bound(op?.ratio, fallback.ratio, 0.125, 16),
        level: fm4Bound(op?.level, fallback.level, 0, 1),
        attack: 1 / (this.rate * fm4Bound(op?.attack, fallback.attack, 0.001, 10)),
        decay: 1 - Math.exp(-4.6 / (this.rate * fm4Bound(op?.decay, fallback.decay, 0.005, 20))),
        sustain: fm4Bound(op?.sustain, fallback.sustain, 0, 1),
        release: this.rate * fm4Bound(op?.release, fallback.release, 0.005, 20),
      };
    });
    if (instant) {
      this.feedback = this.targetFeedback;
      for (let i = 0; i < 4; i++) {
        this.ratios[i] = this.operators[i].ratio;
        this.levels[i] = this.operators[i].level;
        this.carriers[i] = this.route.carriers & (1 << i) ? 1 : 0;
        for (let j = i + 1; j < 4; j++) this.routing[i * 4 + j] = this.route.sources[i] & (1 << j) ? 1 : 0;
      }
    }
  }

  setFrequency(frequency) {
    this.base = Number.isFinite(frequency) ? Math.max(0, frequency) : 0;
  }

  sample(held, brightness = 1) {
    if (this.held && !held) {
      for (let i = 0; i < 4; i++) this.releaseSteps[i] = this.envelopes[i] / this.operators[i].release;
    }
    this.held = held;
    this.feedback += (this.targetFeedback - this.feedback) * this.smooth;
    for (let i = 0; i < 4; i++) {
      const op = this.operators[i];
      let env = this.envelopes[i];
      if (!held) env = Math.max(0, env - this.releaseSteps[i]);
      else if (this.attacking[i]) {
        env = Math.min(1, env + op.attack);
        if (env === 1) this.attacking[i] = 0;
      } else env += (op.sustain - env) * op.decay;
      this.envelopes[i] = env;
      this.ratios[i] += (op.ratio - this.ratios[i]) * this.smooth;
      this.levels[i] += (op.level - this.levels[i]) * this.smooth;
      const requested = this.base * this.ratios[i];
      // Fade an operator out near Nyquist instead of folding an out-of-band
      // requested ratio back into the audible register.
      this.bandGains[i] = clamp((0.49 - requested) / 0.06, 0, 1);
      this.steps[i] = Math.min(0.49, requested);
      const carrier = this.route.carriers & (1 << i) ? 1 : 0;
      this.carriers[i] += (carrier - this.carriers[i]) * this.smooth;
      for (let j = i + 1; j < 4; j++) {
        const target = this.route.sources[i] & (1 << j) ? 1 : 0;
        const n = i * 4 + j;
        this.routing[n] += (target - this.routing[n]) * this.smooth;
      }
    }
    let mixed = 0, carriers = 0;
    for (let i = 3; i >= 0; i--) {
      let modulation = 0, bandwidth = 0, fastest = 0;
      for (let j = i + 1; j < 4; j++) {
        const amount = 8 * this.routing[i * 4 + j] * brightness;
        modulation += this.output[j] * amount;
        const depth = this.envelopes[j] * this.levels[j] * this.bandGains[j] * amount;
        bandwidth += depth * this.steps[j];
        if (depth > 1e-6) fastest = Math.max(fastest, this.steps[j]);
      }
      if (i === 3 && this.feedback > 1e-6) {
        // A bounded one-sample-delayed path; no instantaneous recursive solve.
        const feedback = Math.tanh(this.previous4 * this.feedback * 4);
        modulation += feedback;
        bandwidth += this.steps[i] * this.feedback * 4;
        fastest = this.steps[i];
      }
      const room = Math.max(0, 0.47 - this.steps[i] - fastest);
      const taper = bandwidth > room && bandwidth > 0 ? room / bandwidth : 1;
      const phase = this.phases[i] + modulation * taper / (2 * Math.PI);
      const value = sinus(phase - Math.floor(phase)) * this.envelopes[i] * this.levels[i] * this.bandGains[i];
      this.output[i] = value;
      mixed += value * this.carriers[i];
      carriers += this.carriers[i];
      this.phases[i] += this.steps[i];
      if (this.phases[i] >= 1) this.phases[i]--;
    }
    this.previous4 = this.output[3];
    return mixed / Math.max(1, carriers);
  }
}

/** A static routing/level preview, deliberately excluding envelopes and feedback. */
export function previewFm4Sample(config, phase) {
  const route = fm4Routes[config?.algorithm] ?? fm4Routes.pairs;
  const values = [0, 0, 0, 0];
  let mixed = 0, carriers = 0;
  for (let i = 3; i >= 0; i--) {
    const op = config?.operators?.[i] ?? fm4Defaults[i];
    let modulation = 0;
    for (let j = i + 1; j < 4; j++) if (route.sources[i] & (1 << j)) modulation += values[j] * 8;
    values[i] = Math.sin(phase * op.ratio * 2 * Math.PI + modulation) * op.level;
    if (route.carriers & (1 << i)) { mixed += values[i]; carriers++; }
  }
  return mixed / carriers;
}
// Each frame contains sine and cosine amplitudes for harmonics 1..32.
// Tables recombine original additive spectra, or the bounded Fourier projection
// of an imported cycle. Every mip retains only harmonics safe for its register.
const WT_SIZE = 512;
const WT_PARTIALS = 32;
const wtSine = Float64Array.from({ length: WT_SIZE }, (_, i) =>
  Math.sin((2 * Math.PI * i) / WT_SIZE),
);
const tableBanks = new Map();
let latestImported;
let latestImportedKey;
let latestImportedRef;
function authoredFrames(name) {
  return Array.from({ length: 5 }, (_, frame) => {
    const t = frame / 4;
    const band = (n, center, width) => Math.exp(-0.5 * ((n - center) / width) ** 2);
    const coefficients = [];
    for (let n = 1; n <= WT_PARTIALS; n++) {
      let amplitude;
      // Keep a playable fundamental through every scan. The vowel formants
      // are expressed relative to the carrier, so the spectrum follows pitch.
      if (name === 'reed')
        amplitude =
          n === 1
            ? 1
            : ((n % 2 ? 0.93 : 0.08 + 0.46 * t) * (1 + 0.55 * band(n, 3 + 6 * t, 1.45))) /
              n ** (0.96 - 0.3 * t);
      else if (name === 'fold')
        amplitude =
          n === 1
            ? 1
            : ((n % 2 ? 1 : -0.39) * Math.sin(n * (0.31 + 0.43 * t)) * (0.3 + 1.3 * t)) / n ** 0.64;
      else if (name === 'hollow')
        amplitude =
          n === 1
            ? 1
            : n % 2
              ? (0.35 + 1.46 * band(n, 3 + 10 * t, 1.7)) / n ** 0.72
              : (0.028 * t) / n;
      else if (name === 'vowel')
        amplitude =
          n === 1
            ? 1
            : (0.13 +
                1.07 * band(n, 2 + 4 * t, 0.85) +
                1.51 * band(n, 10 - 3 * t, 1.55) +
                0.69 * band(n, 14 + 6 * t, 1.6)) /
              Math.sqrt(n);
      else if (name === 'alloy')
        amplitude =
          n === 1
            ? 0.8
            : ((0.14 + 1.51 * band(n, 3 + 3 * t, 1.1) + 1.59 * band(n, 11 + 11 * t, 1.2)) *
                (0.53 + 0.47 * Math.cos(n * 1.38))) /
              n ** 0.47;
      else
        amplitude =
          n === 1
            ? 1
            : ((0.16 + 0.84 * (0.5 + 0.5 * Math.cos((n * Math.PI) / (1.07 + 2.1 * t)))) *
                (0.33 + 0.98 * t)) /
              n ** 0.82;
      const phase = name === 'alloy' ? 0.83 * n : name === 'fold' ? 0.37 * n : 0;
      coefficients.push(amplitude * Math.sin(phase), amplitude * Math.cos(phase));
    }
    return coefficients;
  });
}
function compileTable(frames) {
  return frames.map((coefficients) => {
    const cycle = new Float64Array(WT_SIZE),
      levels = [];
    for (let n = 1; n <= WT_PARTIALS; n++) {
      const a = coefficients[2 * n - 2],
        b = coefficients[2 * n - 1];
      for (let i = 0; i < WT_SIZE; i++) {
        const k = (i * n) & (WT_SIZE - 1);
        cycle[i] += a * wtSine[(k + WT_SIZE / 4) & (WT_SIZE - 1)] + b * wtSine[k];
      }
      if ((n & (n - 1)) === 0) {
        const samples = new Float32Array(WT_SIZE + 1);
        samples.set(cycle);
        samples[WT_SIZE] = samples[0];
        levels.push(samples);
      }
    }
    let peak = 0;
    for (const sample of cycle) peak = Math.max(peak, Math.abs(sample));
    const gain = 0.96 / Math.max(0.000001, peak);
    for (const samples of levels) for (let i = 0; i <= WT_SIZE; i++) samples[i] *= gain;
    return levels;
  });
}
function selectTable(name, custom) {
  if (name === 'custom' && custom?.frames?.length) {
    if (custom === latestImportedRef) return latestImported;
    latestImportedRef = custom;
    const key = JSON.stringify(custom.frames);
    if (key !== latestImportedKey) {
      latestImported = compileTable(custom.frames);
      latestImportedKey = key;
    }
    return latestImported;
  }
  name = name || 'prism';
  if (!tableBanks.has(name)) tableBanks.set(name, compileTable(authoredFrames(name)));
  return tableBanks.get(name);
}
function readCycle(table, index, fraction) {
  return table[index] + (table[index + 1] - table[index]) * fraction;
}
function readMip(frame, lower, upper, blend, index, fraction) {
  const a = readCycle(frame[lower], index, fraction);
  return a + (readCycle(frame[upper], index, fraction) - a) * blend;
}
function sampleTable(bank, phase, position, mip) {
  const f = position * (bank.length - 1),
    frame = f | 0;
  const step = phase * WT_SIZE,
    i = step | 0,
    frac = step - i;
  const upper = Math.min(5, mip | 0),
    lower = Math.max(0, upper - 1),
    t = Math.min(1, mip - upper);
  const a = readMip(bank[frame], lower, upper, t, i, frac);
  const b = readMip(bank[Math.min(bank.length - 1, frame + 1)], lower, upper, t, i, frac);
  return a + (b - a) * (f - frame);
}
export function previewTableSample(patch, phase) {
  return sampleTable(
    selectTable(patch.waveTable, patch.waveFrames),
    phase - Math.floor(phase),
    patch.wavePosition ?? 0.5,
    6,
  );
}

function pluckRamp(t, x) {
  return t < x ? (2 * t) / x - 1 : 1 - (2 * (t - x)) / (1 - x);
}
function contactPulse(t, width) {
  const d = Math.min(t, 1 - t);
  return d < width ? 0.5 + 0.5 * Math.cos((Math.PI * d) / width) : 0;
}
/** Shape of the initial displacement or velocity pulse on a periodic string.
 * A pluck displaces a point; the two linear segments return to the bridge.
 * A hammer transfers two counter-travelling, finite-width contact pulses. */
export function stringExcitation(phase, position, exciter, velocity = 0.8) {
  const t = phase - Math.floor(phase),
    x = clamp(position, 0.06, 0.5);
  if (exciter === 'hammer') {
    const width = 0.085 + 0.062 * (1 - velocity);
    const shifted = t - x - Math.floor(t - x);
    return contactPulse(t, width) - contactPulse(shifted, width);
  }
  const displacement = pluckRamp(t, x);
  if (exciter !== 'pick') return displacement;
  const edge = 0.018 + 0.018 * (1 - velocity);
  const next = (t + edge) % 1,
    before = (t - edge + 1) % 1;
  return (
    0.66 * displacement +
    0.34 * clamp(((pluckRamp(next, x) - pluckRamp(before, x)) * 0.09) / edge, -1, 1)
  );
}

/** Single travelling-wave loop. Its symmetric loss filter has exactly one
 * sample of phase delay. The fractional allpass is tuned at the fundamental;
 * no oscillator is mixed into the waveguide to fake the measured pitch. */
class PluckedString {
  constructor(rate) {
    this.rate = rate;
    this.line = new Float32Array(Math.ceil(rate / 8) + 8);
  }
  tune(step, damping, decay) {
    step = clamp(step, 8 / this.rate, 0.465);
    if (step === this.step && damping === this.damping && decay === this.decay) return;
    this.step = step;
    this.damping = damping;
    this.decay = decay;
    const period = 1 / step,
      delay = period - 1,
      omega = 2 * Math.PI * step;
    this.integer = Math.floor(delay);
    const fraction = delay - this.integer;
    const a = Math.tan(omega * 0.5),
      b = Math.tan(fraction * omega * 0.5);
    this.ap = fraction < 1e-7 ? 1 : (a - b) / (a + b);
    const fundamentalGain = Math.exp((-6.907755278982137 * period) / (this.rate * decay));
    // Cap the loss filter at the requested fundamental decay so compensation
    // never gives DC or any other partial a round-trip gain greater than one.
    const bend = 1 - Math.cos(omega);
    this.loss = Math.min(
      0.015 + 0.475 * damping,
      (0.96 * (1 - fundamentalGain)) / Math.max(1e-10, bend),
    );
    this.loopGain = fundamentalGain / (1 - this.loss * bend);
    const sympatheticPhase = Math.PI * 2 * Math.min(0.47, step * 1.0014);
    const r = Math.exp(-6.907755278982137 / (this.rate * (0.36 + decay * 1.35)));
    this.dcPole = Math.exp((-2 * Math.PI * Math.min(12, step * this.rate * 0.045)) / this.rate);
    this.poleCos = r * Math.cos(sympatheticPhase);
    this.poleSin = r * Math.sin(sympatheticPhase);
    this.couple = 2 * (1 - r);
  }
  strike(step, p, velocity) {
    this.step = 0;
    this.tune(step, p.stringDamping, p.stringDecay);
    this.write = 0;
    this.x1 = this.y1 = this.f1 = this.f2 = this.modeX = this.modeY = this.dcIn = this.dcOut = 0;
    // Seed the initial string virtually. Materialize each initial sample at its
    // first read, keeping a simultaneous low chord out of the note-on callback.
    this.age = 0;
    this.startStep = this.step;
    this.pickPoint = p.stringPosition;
    this.initialCount = Math.ceil(1 / this.step) + 3;
    this.exciter = p.stringExciter;
    this.velocity = velocity;
  }
  sample(sympathy) {
    const line = this.line;
    let read = this.write - this.integer;
    if (read < 0) read += line.length;
    const sourceAge = this.age - this.integer;
    const input =
      sourceAge >= 0
        ? line[read]
        : sourceAge >= -this.initialCount
          ? stringExcitation(
              sourceAge * this.startStep,
              this.pickPoint,
              this.exciter,
              this.velocity,
            )
          : 0;
    if (this.age < line.length) this.age++;
    // Bypass a zero-length fractional delay. This avoids a hidden unit pole
    // when the fundamental period lands on an integer sample count.
    const y = this.ap === 1 ? input : this.ap * (input - this.y1) + this.x1;
    this.x1 = input;
    this.y1 = y;
    line[this.write] =
      this.loopGain * ((1 - this.loss) * this.f1 + 0.5 * this.loss * (y + this.f2));
    this.f2 = this.f1;
    this.f1 = y;
    if (++this.write === line.length) this.write = 0;
    // A physical pickup senses motion, not a stationary offset in a short
    // sampled string. Remove DC outside the loop so its tuning is unchanged.
    const pickup = y - this.dcIn + this.dcPole * this.dcOut;
    this.dcIn = y;
    this.dcOut = pickup;
    if (sympathy < 0.0001) {
      this.modeX = this.modeY = 0;
      return pickup;
    }
    // A second lightly detuned resonant mode receives energy from the main
    // string. Unlike an added pitched oscillator it is silent without a drive.
    const real = this.poleCos * this.modeX - this.poleSin * this.modeY + this.couple * pickup;
    this.modeY = this.poleSin * this.modeX + this.poleCos * this.modeY;
    this.modeX = real;
    return pickup + 0.55 * sympathy * real;
  }
}

function oscillator(shape, p, dt, fm = 0, wt = 0, string = 0, fm4 = 0) {
  if (shape === 'string') return string;
  if (shape === 'wavetable') return wt;
  if (shape === 'fm') return fm;
  if (shape === 'fm4') return fm4;
  if (shape === 'sine') return sinus(p);
  if (shape === 'triangle') return 1 - 4 * Math.abs(p - 0.5);
  if (shape === 'sawtooth') return 2 * p - 1 - blep(p, dt);
  return (p < 0.5 ? 1 : -1) + blep(p, dt) - blep(p < 0.5 ? p + 0.5 : p - 0.5, dt);
}
function envelopeStep(level, held, attack, decay, sustain, release, stage) {
  if (!held) return Math.max(0, level - release);
  if (stage) return Math.min(1, level + attack);
  return level + (sustain - level) * decay;
}
// Immutable source PCM is shared by all instruments in this AudioWorkletGlobalScope.
const recordedBanks = new Map();
export function registerRecordedBank(bank) {
  for (const zone of bank.zones) for (const take of zone.takes) {
    if (take.right && (!(take.right instanceof Int16Array) || take.right.length !== take.pcm.length))
      throw Error('A stereo recording needs matching left and right PCM frames.');
  }
  recordedBanks.set(bank.id, bank.zones);
  const evicted = [];
  if (bank.id.startsWith('user-sample-')) {
    const userBanks = [...recordedBanks.keys()].filter((id) => id.startsWith('user-sample-'));
    // Keep the upcoming song available even before its first note instantiates a
    // voice. Retain at most 16 idle banks when there is no large active session.
    const protectedIds = new Set(bank.keep);
    protectedIds.add(bank.id);
    const limit = Math.max(16, protectedIds.size);
    for (const id of userBanks) {
      if (userBanks.length - evicted.length <= limit) break;
      if (!protectedIds.has(id)) {
        recordedBanks.delete(id);
        evicted.push(id);
      }
    }
  }
  return evicted;
}
const initial = {
  fm4: null,
  recordedBank: null,
  tuning: null,
  stringPosition: 0.19,
  stringDamping: 0.42,
  stringDecay: 2.4,
  stringSympathy: 0.15,
  stringExciter: 'finger',
  trimDb: 0,
  waveTable: 'prism',
  wavePosition: 0.5,
  waveFrames: null,
  mode: 'poly',
  glide: 0,
  osc1: 'sawtooth',
  osc2: 'triangle',
  fmRatio: 2,
  fmIndex: 2,
  fmDecay: 0,
  tune1: 0,
  tune2: 0,
  detune: 7,
  mix: 0.4,
  sub: 0.15,
  noise: 0,
  attack: 0.008,
  decay: 0.22,
  sustain: 0.65,
  release: 0.2,
  filterType: 'lowpass',
  cutoff: 1800,
  resonance: 0.8,
  filterAttack: 0.014,
  filterDecay: 0.24,
  filterSustain: 0.3,
  filterRelease: 0.2,
  filterAmount: 0.38,
  lfoShape: 'sine',
  lfoRate: 2,
  lfoSync: false,
  lfoDivision: 0.5,
  lfoDepth: 0.03,
  lfoTarget: 'cutoff',
  drive: 0.12,
  chorus: 0.2,
  delay: 0.15,
  delayDivision: 0.75,
  feedback: 0.32,
  reverb: 0.15,
  volume: 0.7,
  velocitySensitivity: 0.75,
  bendRange: 2,
};
const smoothKeys = [
  'stringDamping',
  'stringDecay',
  'stringSympathy',
  'wavePosition',
  'trimDb',
  'fmRatio',
  'fmIndex',
  'mix',
  'sub',
  'noise',
  'cutoff',
  'resonance',
  'detune',
  'drive',
  'chorus',
  'delay',
  'reverb',
  'volume',
  'feedback',
  'filterAmount',
  'lfoDepth',
  'tune1',
  'tune2',
  'sustain',
  'filterSustain',
];
const shapeSat = (x) => x / (1 + Math.abs(x));
function sampleDelay(line, position) {
  const wrapped = position < 0 ? position + line.length : position;
  const i = wrapped | 0;
  const a = line[i];
  return a + ((line[i + 1] ?? line[0]) - a) * (wrapped - i);
}

export class InstrumentDSP {
  constructor(rate, voiceLimit = POLYPHONY) {
    this.rate = rate;
    this.voiceLimit = clamp(voiceLimit, 1, POLYPHONY);
    this.target = { ...initial };
    this.p = { ...initial };
    this.bpm = 120;
    this.voices = [];
    this.stringPool = [];
    this.nextTake = new Map();
    this.sources = new Map();
    this.keys = [];
    this.queue = [];
    this.phase = 0;
    this.chorusPhase = 0;
    this.seed = 0x56abc23;
    this.shapes = {
      osc1: { previous: initial.osc1, fade: 1 },
      osc2: { previous: initial.osc2, fade: 1 },
      filterType: { previous: initial.filterType, fade: 1 },
    };
    this.shapeFadeStep = 1 / (0.008 * rate);
    this.lastL = this.lastR = this.panicL = this.panicR = this.panicFade = 0;
    this.smooth = 1 - Math.exp(-CONTROL_STRIDE / (rate * 0.012));
    this.cutoffTable = Float64Array.from({ length: TABLE_SIZE + 1 }, (_, i) =>
      Math.tan(Math.PI * Math.min(0.435, (20 * 2 ** ((i * 10.5) / TABLE_SIZE)) / rate)),
    );
    this.chorusL = new Float32Array(Math.ceil(0.036 * rate));
    this.chorusR = new Float32Array(this.chorusL.length);
    this.cpos = 0;
    // Bound delay line memory per synth, including at slow conductor tempos.
    this.echoL = new Float32Array(8 * rate + 4);
    this.echoR = new Float32Array(this.echoL.length);
    this.epos = 0;
    this.echoDampL = this.echoDampR = 0;
    this.delaySamples = Math.round(rate * 0.375);
    this.oldDelay = this.delaySamples;
    this.delayFade = 1;
    // Decorrelated delay lengths and an orthogonal feedback matrix form a diffuse,
    // inexpensive stereo room. Each feedback path has its own damping state.
    this.room = [0.03113, 0.03791, 0.04327, 0.05303].map(
      (t) => new Float32Array(Math.round(rate * t)),
    );
    this.roomPos = [0, 0, 0, 0];
    this.roomDamp = [0, 0, 0, 0];
    this.updateControls();
  }

  enqueue(event, frame) {
    if (event.type === 'cancelScheduleGroup') {
      this.queue = this.queue.filter(item => item.event.scheduleGroup !== event.group || item.frame < frame);
      return;
    }
    if (event.type === 'panic') {
      // Silence performance events without losing an edit or tempo change that
      // arrived in the same render quantum. Looper automation carries a source.
      this.queue = this.queue.filter(
        ({ event }) =>
          event.type === 'tempo' || (event.type === 'patch' && event.source === undefined),
      );
    } else if (event.type === 'cutTrack') {
      this.queue = this.queue.filter((item) => item.frame < frame || (event.scheduleGroup &&
        !item.event.scheduleGroup && (item.event.type === 'tempo' || item.event.type === 'patch' && item.event.source === undefined)));
    } else if (event.type === 'clearSource') {
      this.queue = this.queue.filter(
        (item) => item.event.source !== event.source || item.frame < frame,
      );
    }
    if (this.queue.length >= 8192) {
      // An abusive control flood must never lock a note on.
      this.queue.length = 0;
      this.reset();
    }
    let index = this.queue.length;
    while (index > 0 && this.queue[index - 1].frame > frame) index--;
    this.queue.splice(index, 0, { event, frame });
  }

  source(id) {
    if (!this.sources.has(id)) {
      this.sources.set(id, { sustain: false, bend: 0, mod: 0, pressure: 0, pitch: 0, slide: 64 / 127, zonePressure: 0 });
    }
    return this.sources.get(id);
  }

  reset() {
    // Hold the last output sample for a short de-click ramp, outside the FX
    // chain. Released oscillators must not re-excite a freshly cleared room.
    this.panicL = this.lastL;
    this.panicR = this.lastR;
    this.panicFade = 1;
    for (const voice of this.voices) this.recycleStrings(voice);
    this.voices.length = 0;
    this.keys.length = 0;
    this.sources.clear();
    for (const line of [this.chorusL, this.chorusR, this.echoL, this.echoR, ...this.room])
      line.fill(0);
    this.echoDampL = this.echoDampR = 0;
    this.roomDamp.fill(0);
  }

  recycleStrings(v) {
    if (v.stringA) {
      this.stringPool.push(v.stringA);
      v.stringA = null;
    }
    if (v.stringB) {
      this.stringPool.push(v.stringB);
      v.stringB = null;
    }
  }
  stringFor(v, slot, step) {
    if (!v[slot]) {
      const line = this.stringPool.pop() || new PluckedString(this.rate);
      line.strike(step, this.p, v.velocity);
      v[slot] = line;
    } else v[slot].tune(step, this.p.stringDamping, this.p.stringDecay);
  }
  release(v, seconds) {
    if (!v.held && !seconds) return;
    v.held = false;
    v.ampDrop = v.amp / Math.max(1, this.rate * (seconds || Math.max(0.005, this.p.release)));
    v.filterDrop =
      v.env / Math.max(1, this.rate * (seconds || Math.max(0.005, this.p.filterRelease)));
  }

  setKey(v, key) {
    v.id = key.id;
    v.source = key.source;
    v.note = key.note;
    v.velocity = key.velocity;
    v.targetHz = hz(key.note, this.p.tuning);
    v.expr = this.source(key.source);
    v.key = key;
  }

  recordedZones(note, velocity) {
    const zones = this.recordingZones ??= recordedBanks.get(this.p.recordedBank);
    if (!zones) return [];
    const strike = clamp(Math.round(velocity * 127), 1, 127);
    const layers = [];
    for (const zone of zones) {
      const layer = zone.layer ?? 1;
      if (!Number.isInteger(layer) || layer < 1 || layer > 8 ||
          strike < zone.lowVelocity || strike > zone.highVelocity ||
          note < (zone.lowKey ?? 0) || note > (zone.highKey ?? 127)) continue;
      const existing = layers[layer - 1];
      const distance = Math.abs(note - zone.root);
      if (!existing || distance < Math.abs(note - existing.root) ||
          (distance === Math.abs(note - existing.root) && zone.root < existing.root)) {
        layers[layer - 1] = zone;
      }
    }
    return layers.filter(Boolean);
  }

  recordedZone(note, velocity) {
    return this.recordedZones(note, velocity)[0];
  }

  recordedAttack(selected) {
    if (!selected || !selected.takes.length) return null;
    const index = this.nextTake.get(selected) || 0;
    this.nextTake.set(selected, (index + 1) % selected.takes.length);
    const take = selected.takes[index];
    const last = take.pcm.length - 1;
    const start = Math.min(last - 1, Math.floor((selected.start ?? 0) * take.pcm.length + 1e-9));
    const end = clamp(Math.ceil((selected.end ?? 1) * take.pcm.length - 1e-9) - 1, start + 1, last);
    const loopStart = selected.loopStart === undefined ? start
      : clamp(Math.floor(selected.loopStart * take.pcm.length + 1e-9), start, end - 1);
    const loopEnd = selected.loopEnd === undefined ? end
      : clamp(Math.ceil(selected.loopEnd * take.pcm.length - 1e-9) - 1, loopStart + 1, end);
    const crossfade = selected.loop ? Math.min(take.rate * 0.005, (loopEnd - loopStart) / 4) : 0;
    return {
      take, rootHz: hz(selected.root), position: start, step: 1, start, end, loopStart, loopEnd,
      gain: 10 ** ((selected.gainDb ?? 0) / 20), crossfade,
      continuous: selected.loopMode === 'continuous', crossing: false, done: false,
    };
  }

  noteOn(key) {
    const p = this.p;
    if (p.mode === 'mono') {
      const current = this.voices.find((v) => v.held);
      if (current) {
        this.setKey(current, key);
        return;
      }
    }
    const recordings = p.recordedBank ? key.recordedZones.map(zone => this.recordedAttack(zone)).filter(Boolean) : null;
    if (recordings && !recordings.length) return;
    const live = this.voices.filter((v) => !v.stolen);
    if (live.length >= this.voiceLimit) {
      // Release tails are already on their way out. Next reclaim a pedal-only
      // voice before stealing a key the musician is still physically holding.
      const tails = live.filter((v) => !v.held);
      const candidate = tails.length
        ? tails.reduce((a, b) => (a.amp * a.gain <= b.amp * b.gain ? a : b))
        : live.find((v) => !v.key.down) || live[0];
      candidate.stolen = true;
      this.release(candidate, 0.003);
      // A simultaneous large chord can steal several voices within one quantum.
      if (this.voices.length >= this.voiceLimit + 4) {
        const index = this.voices.findIndex((v) => v.stolen);
        this.recycleStrings(this.voices[index]);
        this.voices.splice(index, 1);
      }
    }
    const pan = (((key.note * 17) % 11) - 5) * 0.023;
    const v = {
      recording: recordings?.[0],
      // Layered samplers share the note's envelope, filter, expression and voice budget.
      // Only notes playing several samples take the multichannel mixing path.
      recordingLayers: recordings?.length > 1 ? recordings : null,
      stereoRecording: recordings?.some(layer => !!layer.take.right) ?? false,
      amp: 0,
      env: 0,
      held: true,
      attack: true,
      filterAttack: true,
      ampDrop: 0,
      filterDrop: 0,
      p1: 0,
      p2: 0.19,
      modPhase1: 0,
      modPhase2: 0,
      fmEnv: 1,
      ps: 0,
      ic1: 0,
      ic2: 0,
      ic1R: 0,
      ic2R: 0,
      freq: hz(key.note, this.p.tuning),
      bend: 0,
      pressure: 0,
      mod: 0,
      freq1: 0,
      freq2: 0,
      freqSub: 0,
      gain: 0,
      panL: Math.sqrt(0.5 - pan),
      panR: Math.sqrt(0.5 + pan),
    };
    this.setKey(v, key);
    // Controllers already engaged at attack apply from its first sample.
    v.bend = v.expr.bend * p.bendRange + v.expr.pitch + key.pitch;
    v.slide = v.expr.slide + key.slide - 128 / 127;
    v.pressure = Math.max(v.expr.pressure, v.expr.zonePressure, key.pressure, key.fingerPressure);
    v.mod = v.expr.mod;
    v.gain = 1 - p.velocitySensitivity + p.velocitySensitivity * v.velocity ** 1.35;
    this.voiceControls(v);
    this.voices.push(v);
  }

  reconcileMono() {
    const voice = this.voices.find((v) => v.held);
    const top =
      this.keys.findLast((key) => key.down && !key.exhausted) ||
      (voice && this.keys.includes(voice.key)
        ? voice.key
        : this.keys.findLast((key) => !key.exhausted));
    if (!top) {
      if (voice) this.release(voice);
    } else if (!voice) this.noteOn(top);
    else if (voice.key !== top) this.setKey(voice, top);
  }

  changeMode() {
    if (this.p.mode === 'mono') {
      const top = this.keys.findLast((key) => key.down) || this.keys.at(-1);
      for (const voice of this.voices)
        if (voice.held && voice.key !== top) this.release(voice, 0.006);
      this.reconcileMono();
      return;
    }
    // Restore the sounding chord when leaving mono. Reserve the available
    // voices for held keys before considering older, pedal-only notes.
    const keys = this.keys
      .filter((key) => !key.down)
      .concat(this.keys.filter((key) => key.down))
      .slice(-this.voiceLimit);
    for (const key of keys)
      if (!key.exhausted && !this.voices.some((v) => v.held && v.key === key)) this.noteOn(key);
  }

  apply(e) {
    if (e.type === 'forgetSource') {
      this.sources.delete(e.source);
      return;
    }
    if (e.type === 'cutTrack') {
      this.keys.length = 0;
      this.sources.clear();
      for (const v of this.voices) this.release(v, e.natural ? undefined : 0.005);
      return;
    }
    if (e.type === 'panic') {
      this.reset();
      return;
    }
    if (e.type === 'patch') {
      if ('recordedBank' in e.values && (e.values.recordedBank ?? null) !== this.p.recordedBank) {
        this.reset();
        this.nextTake.clear();
        this.recordingZones = recordedBanks.get(e.values.recordedBank);
      }
      const previousMode = this.p.mode;
      for (const [key, value] of Object.entries(e.values)) {
        if (!(key in initial)) continue;
        if (this.shapes[key] && this.p[key] !== value) {
          this.shapes[key].previous = this.p[key];
          this.shapes[key].fade = e.instant ? 1 : 0;
        }
        this.target[key] = value;
        if (!smoothKeys.includes(key)) this.p[key] = value;
      }
      if (
        ('waveTable' in e.values || 'waveFrames' in e.values || !this.table) &&
        (this.p.osc1 === 'wavetable' || this.p.osc2 === 'wavetable' || this.table)
      ) {
        const bank = selectTable(this.p.waveTable, this.p.waveFrames);
        if (this.table !== bank) {
          this.oldTable = this.table;
          this.tableFade = e.instant || !this.table ? 1 : 0;
          this.table = bank;
        }
      }
      // Avoid ramping from the default patch before the first note.
      if (e.instant) Object.assign(this.p, this.target);
      if ('fm4' in e.values) for (const v of this.voices) {
        v.fm4A?.configure(this.p.fm4, e.instant);
        v.fm4B?.configure(this.p.fm4, e.instant);
      }
      if ('tuning' in e.values) {
        if (this.p.tuning?.keyboardMap)
          this.keys = this.keys.filter((k) => hz(k.note, this.p.tuning) !== null);
        for (const v of this.voices) {
          const next = hz(v.note, this.p.tuning);
          if (next === null) this.release(v, 0.006);
          else v.targetHz = next;
        }
        if (this.p.mode === 'mono' && this.p.tuning?.keyboardMap) this.reconcileMono();
      }
      this.updateControls();
      if (previousMode !== this.p.mode) this.changeMode();
      return;
    }
    if (e.type === 'tempo') {
      this.bpm = clamp(e.value, 10, 1000);
      return;
    }
    if (e.type === 'clearSource') {
      this.keys = this.keys.filter((k) => k.source !== e.source);
      this.sources.delete(e.source);
      if (this.p.mode === 'mono') this.reconcileMono();
      else for (const v of this.voices) if (v.source === e.source) this.release(v, 0.008);
      return;
    }
    const controller = this.source(e.source);
    if (e.type === 'noteOn') {
      const recordedZones = this.p.recordedBank ? this.recordedZones(e.note, e.velocity) : null;
      if (recordedZones && !recordedZones.length) return;
      if (this.p.tuning?.keyboardMap && hz(e.note, this.p.tuning) === null) return;
      // Poly pressure is addressed by pitch rather than note ID. An overlapping
      // strike on the same still-held pitch inherits its current pressure.
      const pressed = this.keys.findLast(
        (key) => key.down && key.source === e.source && key.note === e.note,
      );
      const key = { ...e, down: true, pressure: pressed?.pressure ?? 0, pitch: 0, fingerPressure: 0, slide: 64 / 127, recordedZones };
      this.keys.push(key);
      if (this.keys.length > 512) this.keys.shift();
      this.noteOn(key);
    } else if (e.type === 'noteOff') {
      const key = this.keys.find((k) => k.down && k.source === e.source && k.id === e.id);
      if (!key) return;
      key.down = false;
      if (!controller.sustain) this.keys.splice(this.keys.indexOf(key), 1);
      if (this.p.mode === 'mono') this.reconcileMono();
      else if (!controller.sustain) {
        const v = this.voices.find((voice) => voice.held && voice.key === key);
        if (v) this.release(v);
      }
    } else if (e.type === 'sustain') {
      controller.sustain = e.value >= 0.5;
      if (!controller.sustain) {
        this.keys = this.keys.filter((k) => k.source !== e.source || k.down);
        if (this.p.mode === 'mono') this.reconcileMono();
        else
          for (const v of this.voices) {
            if (
              v.source === e.source &&
              !this.keys.some((k) => k.source === v.source && k.id === v.id)
            )
              this.release(v);
          }
      }
    } else if (e.type === 'noteExpression') {
      const key = this.keys.find(k => k.source === e.source && k.id === e.id && k.note === e.note);
      if (!key) return;
      key[e.dimension === 'pressure' ? 'fingerPressure' : e.dimension] = e.value;
      // The setup gestures follow their attack in the same audio quantum.
      const v = this.voices.find(v => v.key === key && v.amp === 0);
      if (v) {
        v.bend = controller.bend * this.p.bendRange + controller.pitch + key.pitch;
        v.slide = controller.slide + key.slide - 128 / 127;
        v.pressure = Math.max(controller.pressure, controller.zonePressure, key.fingerPressure, key.pressure);
        this.voiceControls(v);
      }
    } else if (e.type === 'zoneExpression') {
      controller[e.dimension === 'pressure' ? 'zonePressure' : e.dimension] = e.value;
    } else if (e.type === 'pressure' && e.note !== undefined) {
      for (const key of this.keys)
        if (key.source === e.source && key.note === e.note) key.pressure = e.value;
    } else if (['bend', 'mod', 'pressure'].includes(e.type)) controller[e.type] = e.value;
  }

  updateControls() {
    const p = this.p;
    for (const key of smoothKeys) p[key] += (this.target[key] - p[key]) * this.smooth;
    this.attackStep = 1 / Math.max(1, this.rate * Math.max(0.002, p.attack));
    this.decayStep = Math.min(1, 4.6 / Math.max(1, this.rate * p.decay));
    this.fAttackStep = 1 / Math.max(1, this.rate * Math.max(0.001, p.filterAttack));
    this.fDecayStep = Math.min(1, 4.6 / Math.max(1, this.rate * p.filterDecay));
    this.glideStep =
      p.glide < 0.001 ? 1 : 1 - Math.exp(-CONTROL_STRIDE / (this.rate * p.glide * 0.22));
    this.lfoStep =
      (p.lfoSync ? this.bpm / (60 * Math.max(0.0625, p.lfoDivision)) : p.lfoRate) / this.rate;
    this.outputGain = p.trimDb === 0 ? p.volume : p.volume * 10 ** (p.trimDb / 20);
    this.lfo = oscillator(p.lfoShape, this.phase, this.lfoStep);
    this.cutIndex = Math.log2(Math.max(20, p.cutoff) / 20);
    this.qInv = 1 / clamp(p.resonance, 0.1, 16);
    this.fmA = p.osc1 === 'fm' || (this.shapes.osc1.previous === 'fm' && this.shapes.osc1.fade < 1);
    this.fmB = p.osc2 === 'fm' || (this.shapes.osc2.previous === 'fm' && this.shapes.osc2.fade < 1);
    this.fm4A = p.osc1 === 'fm4' || (this.shapes.osc1.previous === 'fm4' && this.shapes.osc1.fade < 1);
    this.fm4B = p.osc2 === 'fm4' || (this.shapes.osc2.previous === 'fm4' && this.shapes.osc2.fade < 1);
    this.wtA =
      p.osc1 === 'wavetable' ||
      (this.shapes.osc1.previous === 'wavetable' && this.shapes.osc1.fade < 1);
    this.wtB =
      p.osc2 === 'wavetable' ||
      (this.shapes.osc2.previous === 'wavetable' && this.shapes.osc2.fade < 1);
    this.stringA =
      p.osc1 === 'string' || (this.shapes.osc1.previous === 'string' && this.shapes.osc1.fade < 1);
    this.stringB =
      p.osc2 === 'string' || (this.shapes.osc2.previous === 'string' && this.shapes.osc2.fade < 1);
    this.fmDecayFactor = p.fmDecay > 0 ? Math.exp(-CONTROL_STRIDE / (this.rate * p.fmDecay)) : 1;
    this.osc1Ratio = 2 ** (p.tune1 / 12 - p.detune / 2400);
    this.osc2Ratio = 2 ** (p.tune2 / 12 + p.detune / 2400);
    const delay = clamp(
      Math.round((this.rate * 60 * p.delayDivision) / this.bpm),
      1,
      this.echoL.length - 2,
    );
    if (delay !== this.delaySamples) {
      this.oldDelay = this.delaySamples;
      this.delaySamples = delay;
      this.delayFade = 0;
    }
    this.chorusReadL = this.rate * (0.016 + 0.0028 * sinus(this.chorusPhase));
    this.chorusReadR = this.rate * (0.019 + 0.0035 * sinus((this.chorusPhase + 0.25) % 1));
    for (const v of this.voices) this.voiceControls(v);
  }

  voiceControls(v) {
    const p = this.p;
    v.pressure += (Math.max(v.expr.pressure, v.expr.zonePressure, v.key.pressure, v.key.fingerPressure) - v.pressure) * this.smooth;
    v.mod += (v.expr.mod - v.mod) * this.smooth;
    const lfoDepth = Math.min(1, p.lfoDepth + 0.75 * v.mod);
    v.slide += (v.expr.slide + v.key.slide - 128 / 127 - v.slide) * this.smooth;
    v.bend += (v.expr.bend * p.bendRange + v.expr.pitch + v.key.pitch - v.bend) * this.smooth;
    v.freq += (v.targetHz - v.freq) * this.glideStep;
    const pitch = v.bend + (p.lfoTarget === 'pitch' ? this.lfo * lfoDepth * 0.8 : 0);
    const freq = (v.freq * 2 ** (pitch / 12)) / this.rate;
    if (v.recordingLayers) {
      for (const layer of v.recordingLayers) layer.step = freq * layer.take.rate / layer.rootHz;
    } else if (v.recording) {
      v.recording.step = freq * v.recording.take.rate / v.recording.rootHz;
    }
    v.freq1 = Math.min(0.465, freq * this.osc1Ratio);
    v.freq2 = Math.min(0.465, freq * this.osc2Ratio);
    v.freqSub = Math.min(0.465, freq * 0.5);
    if (!v.recording && this.fm4A) {
      if (!v.fm4A) v.fm4A = new Fm4Voice(this.rate, p.fm4, v.p1);
      v.fm4A.setFrequency(v.freq1);
    } else v.fm4A = null;
    if (!v.recording && this.fm4B) {
      if (!v.fm4B) v.fm4B = new Fm4Voice(this.rate, p.fm4, v.p2);
      v.fm4B.setFrequency(v.freq2);
    } else v.fm4B = null;
    if (!v.recording && this.stringA) this.stringFor(v, 'stringA', v.freq1);
    else if (v.stringA) {
      this.stringPool.push(v.stringA);
      v.stringA = null;
    }
    if (!v.recording && this.stringB) this.stringFor(v, 'stringB', v.freq2);
    else if (v.stringB) {
      this.stringPool.push(v.stringB);
      v.stringB = null;
    }
    if (this.wtA || this.wtB) {
      v.tablePos = clamp(
        p.wavePosition + (p.lfoTarget === 'wavePosition' ? 0.5 * this.lfo * lfoDepth : 0),
        0,
        1,
      );
      if (this.wtA) v.mip1 = Math.max(0, Math.min(6, Math.log2(0.465 / v.freq1)));
      if (this.wtB) v.mip2 = Math.max(0, Math.min(6, Math.log2(0.465 / v.freq2)));
    }
    if (this.fmA || this.fmB) {
      if (p.fmDecay > 0) v.fmEnv *= this.fmDecayFactor;
      else v.fmEnv += (1 - v.fmEnv) * this.smooth;
      const depth = p.fmIndex * v.fmEnv * (1 - 0.55 * p.velocitySensitivity * (1 - v.velocity));
      // Taper the upper sidebands near Nyquist; preserve the unshifted carrier
      // when there is no spectral room for the requested modulation.
      if (this.fmA) {
        v.modStep1 = Math.min(0.49, v.freq1 * p.fmRatio);
        v.index1 = Math.min(depth, Math.max(0, (0.47 - v.freq1) / (v.freq1 * p.fmRatio) - 1));
      }
      if (this.fmB) {
        v.modStep2 = Math.min(0.49, v.freq2 * p.fmRatio);
        v.index2 = Math.min(depth, Math.max(0, (0.47 - v.freq2) / (v.freq2 * p.fmRatio) - 1));
      }
    }
    const fc =
      this.cutIndex +
      3.5 * v.env * p.filterAmount +
      v.pressure * 1.45 + clamp(v.slide, -1, 1) * 4 +
      (p.lfoTarget === 'cutoff' ? this.lfo * lfoDepth * 2 : 0);
    const g = this.cutoffTable[clamp(((fc * TABLE_SIZE) / 10.5) | 0, 0, TABLE_SIZE)];
    v.a1 = 1 / (1 + g * (g + this.qInv));
    v.a2 = g * v.a1;
    v.a3 = g * v.a2;
    const tremolo = p.lfoTarget === 'amp' ? 1 - (1 - this.lfo) * 0.46 * lfoDepth : 1;
    const targetGain =
      (1 - p.velocitySensitivity + p.velocitySensitivity * v.velocity ** 1.35) * tremolo;
    v.gain += (targetGain - v.gain) * this.smooth;
  }

  readRecording(source, held) {
    if (source.done) return 0;
    const looping = source.crossfade > 0 && (held || source.continuous || source.crossing);
    // Finish an in-progress splice on pedal-up, then let a sustain loop play into its tail.
    if (looping && source.position >= source.loopEnd) {
      const back = source.loopStart + source.crossfade;
      source.position = back + ((source.position - source.loopEnd) % (source.loopEnd - back));
      source.crossing = false;
    }
    if (source.position >= source.end) {
      source.done = true;
      return 0;
    }
    const pcm = source.take.pcm;
    const i = Math.floor(source.position);
    let sample = pcm[i] + (pcm[i + 1] - pcm[i]) * (source.position - i);
    const overlap = source.position - (source.loopEnd - source.crossfade);
    if (looping && overlap >= 0) {
      source.crossing = true;
      const head = source.loopStart + overlap;
      const j = Math.floor(head);
      const next = pcm[j] + (pcm[j + 1] - pcm[j]) * (head - j);
      sample += (next - sample) * (overlap / source.crossfade);
    }
    source.position += source.step;
    return sample * source.gain / 32768;
  }

  recordedSample(v) {
    let sample = 0;
    let playing = false;
    if (v.recordingLayers) {
      for (const layer of v.recordingLayers) {
        sample += this.readRecording(layer, v.held);
        if (!layer.done) playing = true;
      }
    } else {
      sample = this.readRecording(v.recording, v.held);
      playing = !v.recording.done;
    }
    if (!playing) {
      v.key.exhausted = true;
      v.held = false;
      v.amp = 0;
    }
    return sample;
  }

  // Stereo sources retain their two planes and one common playback position.
  // The mono reader and voice path above remain unchanged for existing sounds.
  readStereoRecording(source, held) {
    source.leftSample = source.rightSample = 0;
    if (source.done) return;
    const looping = source.crossfade > 0 && (held || source.continuous || source.crossing);
    if (looping && source.position >= source.loopEnd) {
      const back = source.loopStart + source.crossfade;
      source.position = back + ((source.position - source.loopEnd) % (source.loopEnd - back));
      source.crossing = false;
    }
    if (source.position >= source.end) { source.done = true; return; }
    const left = source.take.pcm, right = source.take.right;
    const i = Math.floor(source.position), fraction = source.position - i;
    let l = left[i] + (left[i + 1] - left[i]) * fraction;
    let r = right[i] + (right[i + 1] - right[i]) * fraction;
    const overlap = source.position - (source.loopEnd - source.crossfade);
    if (looping && overlap >= 0) {
      source.crossing = true;
      const head = source.loopStart + overlap, j = Math.floor(head), fraction = head - j;
      l += (left[j] + (left[j + 1] - left[j]) * fraction - l) * (overlap / source.crossfade);
      r += (right[j] + (right[j + 1] - right[j]) * fraction - r) * (overlap / source.crossfade);
    }
    source.position += source.step;
    source.leftSample = l * source.gain / 32768;
    source.rightSample = r * source.gain / 32768;
  }

  addStereoLayer(v, source) {
    if (source.take.right) {
      this.readStereoRecording(source, v.held);
      // A stereo recording has center-unity channel balance; its captured image
      // is not narrowed by the synthesizer's subtle mono-note pan spread.
      v.sampleL += source.leftSample;
      v.sampleR += source.rightSample;
    } else {
      const mono = this.readRecording(source, v.held);
      v.sampleL += mono * v.panL;
      v.sampleR += mono * v.panR;
    }
  }

  recordedStereoSample(v) {
    v.sampleL = v.sampleR = 0;
    let playing = false;
    if (v.recordingLayers) {
      for (const layer of v.recordingLayers) {
        this.addStereoLayer(v, layer);
        if (!layer.done) playing = true;
      }
    } else {
      this.addStereoLayer(v, v.recording);
      playing = !v.recording.done;
    }
    if (!playing) { v.key.exhausted = true; v.held = false; v.amp = 0; }
  }

  filterStereoPlane(v, x, right) {
    const state1 = right ? v.ic1R : v.ic1, state2 = right ? v.ic2R : v.ic2;
    const v3 = x - state2, v1 = v.a1 * state1 + v.a2 * v3, v2 = state2 + v.a2 * state1 + v.a3 * v3;
    if (right) { v.ic1R = 2 * v1 - state1; v.ic2R = 2 * v2 - state2; }
    else { v.ic1 = 2 * v1 - state1; v.ic2 = 2 * v2 - state2; }
    let filtered = this.p.filterType === 'highpass' ? x - this.qInv * v1 - v2 : this.p.filterType === 'bandpass' ? v1 : v2;
    const swap = this.shapes.filterType;
    if (swap.fade < 1) {
      const old = swap.previous === 'highpass' ? x - this.qInv * v1 - v2 : swap.previous === 'bandpass' ? v1 : v2;
      filtered += (old - filtered) * (1 - swap.fade);
    }
    return filtered * v.amp * v.gain * 0.25;
  }

  oscillatorSample(v) {
    const p = this.p;
    let fm1 = 0,
      fm2 = 0;
    if (this.fmA) {
      fm1 = fmCarrier(v.p1, v.modPhase1, v.index1);
      v.modPhase1 += v.modStep1;
      if (v.modPhase1 >= 1) v.modPhase1--;
    }
    if (this.fmB) {
      fm2 = fmCarrier(v.p2, v.modPhase2, v.index2);
      v.modPhase2 += v.modStep2;
      if (v.modPhase2 >= 1) v.modPhase2--;
    }
    let wt1 = this.wtA ? sampleTable(this.table, v.p1, v.tablePos, v.mip1) : 0;
    let wt2 = this.wtB ? sampleTable(this.table, v.p2, v.tablePos, v.mip2) : 0;
    if (this.tableFade < 1 && this.oldTable) {
      if (this.wtA)
        wt1 += (sampleTable(this.oldTable, v.p1, v.tablePos, v.mip1) - wt1) * (1 - this.tableFade);
      if (this.wtB)
        wt2 += (sampleTable(this.oldTable, v.p2, v.tablePos, v.mip2) - wt2) * (1 - this.tableFade);
    }
    const string1 = this.stringA ? v.stringA.sample(p.stringSympathy) : 0;
    const string2 = this.stringB ? v.stringB.sample(p.stringSympathy) : 0;
    const brightness = 1 - 0.55 * p.velocitySensitivity * (1 - v.velocity);
    const four1 = this.fm4A ? v.fm4A.sample(v.held, brightness) : 0;
    const four2 = this.fm4B ? v.fm4B.sample(v.held, brightness) : 0;
    let osc1 = oscillator(p.osc1, v.p1, v.freq1, fm1, wt1, string1, four1),
      osc2 = oscillator(p.osc2, v.p2, v.freq2, fm2, wt2, string2, four2);
    const swaps = this.shapes;
    if (swaps.osc1.fade < 1)
      osc1 +=
        (oscillator(swaps.osc1.previous, v.p1, v.freq1, fm1, wt1, string1, four1) - osc1) *
        (1 - swaps.osc1.fade);
    if (swaps.osc2.fade < 1)
      osc2 +=
        (oscillator(swaps.osc2.previous, v.p2, v.freq2, fm2, wt2, string2, four2) - osc2) *
        (1 - swaps.osc2.fade);
    let x = osc1 * (1 - p.mix) + osc2 * p.mix + p.sub * sinus(v.ps) * 0.85;
    v.p1 += v.freq1;
    if (v.p1 >= 1) v.p1--;
    v.p2 += v.freq2;
    if (v.p2 >= 1) v.p2--;
    v.ps += v.freqSub;
    if (v.ps >= 1) v.ps--;
    if (p.noise > 0.0001) {
      let s = this.seed;
      s ^= s << 13;
      s ^= s >>> 17;
      s ^= s << 5;
      this.seed = s;
      x += (s / 2147483648) * p.noise * 0.55;
    }
    return x;
  }

  sampleVoice(v) {
    const p = this.p;
    v.amp = envelopeStep(
      v.amp,
      v.held,
      this.attackStep,
      this.decayStep,
      p.sustain,
      v.ampDrop,
      v.attack,
    );
    v.env = envelopeStep(
      v.env,
      v.held,
      this.fAttackStep,
      this.fDecayStep,
      p.filterSustain,
      v.filterDrop,
      v.filterAttack,
    );
    if (v.amp >= 1) v.attack = false;
    if (v.env >= 1) v.filterAttack = false;
    if (v.stereoRecording) {
      this.recordedStereoSample(v);
      v.stereoL = this.filterStereoPlane(v, v.sampleL, false);
      v.stereoR = this.filterStereoPlane(v, v.sampleR, true);
      return 0;
    }
    const x = v.recording ? this.recordedSample(v) : this.oscillatorSample(v);
    const swaps = this.shapes;
    const v3 = x - v.ic2;
    const v1 = v.a1 * v.ic1 + v.a2 * v3;
    const v2 = v.ic2 + v.a2 * v.ic1 + v.a3 * v3;
    v.ic1 = 2 * v1 - v.ic1;
    v.ic2 = 2 * v2 - v.ic2;
    let filtered =
      p.filterType === 'highpass' ? x - this.qInv * v1 - v2 : p.filterType === 'bandpass' ? v1 : v2;
    if (swaps.filterType.fade < 1) {
      const old =
        swaps.filterType.previous === 'highpass'
          ? x - this.qInv * v1 - v2
          : swaps.filterType.previous === 'bandpass'
            ? v1
            : v2;
      filtered += (old - filtered) * (1 - swaps.filterType.fade);
    }
    return filtered * v.amp * v.gain * 0.25;
  }

  render(left, right, startFrame) {
    const p = this.p;
    for (let i = 0; i < left.length; i++) {
      const frame = startFrame + i;
      while (this.queue.length && this.queue[0].frame <= frame)
        this.apply(this.queue.shift().event);
      if (frame % CONTROL_STRIDE === 0) this.updateControls();
      let l = 0,
        r = 0;
      for (let j = this.voices.length - 1; j >= 0; j--) {
        const v = this.voices[j];
        if (!v.held && v.amp <= 0.000001) {
          this.recycleStrings(v);
          this.voices.splice(j, 1);
          continue;
        }
        const sample = this.sampleVoice(v);
        if (v.stereoRecording) { l += v.stereoL; r += v.stereoR; }
        else {
          l += sample * v.panL;
          r += sample * v.panR;
        }
      }
      this.shapes.osc1.fade = Math.min(1, this.shapes.osc1.fade + this.shapeFadeStep);
      this.shapes.osc2.fade = Math.min(1, this.shapes.osc2.fade + this.shapeFadeStep);
      this.shapes.filterType.fade = Math.min(1, this.shapes.filterType.fade + this.shapeFadeStep);
      const amount = p.drive * 9;
      if (amount > 0.0001) {
        l =
          l * (1 - p.drive) +
          ((shapeSat(l * (1 + amount)) * (1 + 0.35 * amount)) / (1 + 0.15 * amount)) * p.drive;
        r =
          r * (1 - p.drive) +
          ((shapeSat(r * (1 + amount)) * (1 + 0.35 * amount)) / (1 + 0.15 * amount)) * p.drive;
      }
      this.chorusL[this.cpos] = l;
      this.chorusR[this.cpos] = r;
      l += p.chorus * 0.48 * sampleDelay(this.chorusR, this.cpos - this.chorusReadL);
      r += p.chorus * 0.48 * sampleDelay(this.chorusL, this.cpos - this.chorusReadR);
      if (++this.cpos === this.chorusL.length) this.cpos = 0;
      const size = this.echoL.length,
        idx = (this.epos - this.delaySamples + size) % size;
      let echoL = this.echoL[idx],
        echoR = this.echoR[idx];
      if (this.delayFade < 1) {
        const old = (this.epos - this.oldDelay + size) % size;
        echoL = echoL * this.delayFade + this.echoL[old] * (1 - this.delayFade);
        echoR = echoR * this.delayFade + this.echoR[old] * (1 - this.delayFade);
        this.delayFade = Math.min(1, this.delayFade + 1 / (this.rate * 0.025));
      }
      this.echoDampL += 0.32 * (echoL - this.echoDampL);
      this.echoDampR += 0.32 * (echoR - this.echoDampR);
      this.echoL[this.epos] = l * p.delay + this.echoDampR * p.feedback * 0.83;
      this.echoR[this.epos] = r * p.delay + this.echoDampL * p.feedback * 0.83;
      if (++this.epos === size) this.epos = 0;
      l += echoL * 0.7;
      r += echoR * 0.7;
      const room = this.room,
        pos = this.roomPos,
        d = this.roomDamp;
      for (let j = 0; j < 4; j++) d[j] += 0.35 * (room[j][pos[j]] - d[j]);
      const sendL = l * p.reverb,
        sendR = r * p.reverb;
      room[0][pos[0]] = sendL + (d[0] + d[1] + d[2] + d[3]) * 0.399;
      room[1][pos[1]] = sendR + (d[0] - d[1] + d[2] - d[3]) * 0.399;
      room[2][pos[2]] = -sendR + (d[0] + d[1] - d[2] - d[3]) * 0.399;
      room[3][pos[3]] = sendL + (d[0] - d[1] - d[2] + d[3]) * 0.399;
      for (let j = 0; j < 4; j++) if (++pos[j] === room[j].length) pos[j] = 0;
      this.lastL = (l + (d[0] - d[2]) * 0.32) * this.outputGain + this.panicL * this.panicFade;
      this.lastR = (r + (d[1] + d[3]) * 0.32) * this.outputGain + this.panicR * this.panicFade;
      left[i] = this.lastL;
      right[i] = this.lastR;
      if (this.tableFade < 1) this.tableFade = Math.min(1, this.tableFade + this.shapeFadeStep);
      if (this.panicFade > 0)
        this.panicFade = Math.max(0, this.panicFade - 1 / (this.rate * 0.004));
      this.phase += this.lfoStep;
      if (this.phase >= 1) this.phase -= 1;
      this.chorusPhase += 0.37 / this.rate;
      if (this.chorusPhase >= 1) this.chorusPhase -= 1;
    }
  }

  visualVoices() {
    return this.voices
      .filter((v) => v.amp > 0.001)
      .map((v) => ({
        source: v.source,
        id: v.id,
        note: v.note,
        velocity: v.velocity,
        level: Math.min(1, v.amp * v.gain),
        bend: v.bend,
        ...(v.slide || v.pressure ? { slide:v.slide, pressure:v.pressure } : {}),
      }));
  }
}

export { hz as noteFrequency };

if (typeof AudioWorkletProcessor !== 'undefined') {
  // Factory tables are shared by all stems in this worklet global scope.
  // Prepare them during module loading so a first note never constructs a bank.
  for (const name of ['prism', 'reed', 'fold', 'hollow', 'vowel', 'alloy']) selectTable(name);
  class ChromaforgeInstrument extends AudioWorkletProcessor {
    constructor(options) {
      super();
      this.alive = true;
      this.visuals = options.processorOptions?.visuals !== false;
      this.synth = new InstrumentDSP(sampleRate, options.processorOptions?.voiceLimit);
      this.nextVisual = 0;
      this.visualEpoch = options.processorOptions?.visualEpoch ?? 0;
      this.port.onmessage = ({ data }) => {
        if (data.event.type === 'confirmQueue') {
          // MessagePort ordering guarantees earlier timestamped events are now
          // installed before an offline clock advances past its checkpoint.
          this.port.postMessage({ queueAcknowledged: data.event.sequence });
          return;
        }
        if (data.event.type === 'visualSubscription') {
          this.visuals = data.event.enabled;
          this.visualEpoch = data.event.epoch;
          this.nextVisual = 0;
          return;
        }
        if (data.event.type === 'dispose') {
          this.alive = false;
          this.port.close();
          return;
        }
        this.synth.enqueue(data.event, Math.max(currentFrame, Math.round(data.at * sampleRate)));
      };
    }
    process(_inputs, outputs) {
      if (!this.alive) return false;
      if (!outputs[0]?.[1]) return true;
      this.synth.render(outputs[0][0], outputs[0][1], currentFrame);
      if (this.visuals && currentFrame >= this.nextVisual) {
        this.port.postMessage({
          time: currentFrame / sampleRate,
          voices: this.synth.visualVoices(),
          visualEpoch: this.visualEpoch,
        });
        this.nextVisual = currentFrame + sampleRate / 48;
      }
      return true;
    }
  }
  registerProcessor('chromaforge-instrument', ChromaforgeInstrument);
  class RecordedBankLoader extends AudioWorkletProcessor {
    constructor() {
      super();
      this.port.onmessage = ({ data }) => {
        const evicted = registerRecordedBank(data);
        this.port.postMessage(evicted.length ? { id: data.id, evicted } : data.id);
        this.port.close();
      };
    }
    process() {
      return false;
    }
  }
  registerProcessor('chromaforge-recorded-bank', RecordedBankLoader);
}
