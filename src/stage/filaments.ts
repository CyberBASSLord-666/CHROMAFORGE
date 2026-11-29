/** The stage samples the voice envelopes on the audio timeline. Rendering never
 * schedules synth events or owns any part of the performance clock. */
export interface LightVoice {
  bend?: number;
  slide?: number;
  pressure?: number;
  note: number;
  velocity: number;
  level: number;
}
export interface LightFrame {
  voices: readonly LightVoice[];
  level: number;
  edge: number;
  space: number;
  motion: number;
  x: number;
  y: number;
  hue: number;
  reduced: boolean;
  quality: 'low' | 'medium' | 'high';
  palette?: 'spectrum' | 'aurora' | 'ember';
  pitchHues?: readonly number[];
  wave?: Float32Array;
}

const TAU = Math.PI * 2;
const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
const hueColor = (h: number, light: number, opacity: number) =>
  `hsla(${Math.round(((h % 360) + 360) % 360)}, 100%, ${light}%, ${opacity})`;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const SPECTRUM = [
  [0, 12],
  [0.13, 27],
  [0.25, 4],
  [0.4, 329],
  [0.56, 279],
  [0.69, 248],
  [0.79, 209],
  [0.9, 172],
  [1, 157],
];
const gradients = new WeakMap<
  CanvasRenderingContext2D,
  { key: string; main: CanvasGradient; highlight: CanvasGradient; back: CanvasGradient }
>();

function palette(
  ctx: CanvasRenderingContext2D,
  width: number,
  hue: number,
  light: number,
  alpha: number,
  mode: LightFrame['palette'],
) {
  const grad = ctx.createLinearGradient(width * 0.035, 0, width * 0.965, 0);
  // Long spectral transitions keep the crossings legible with and without notes.
  for (const [stop, h] of SPECTRUM) {
    const basis =
      mode === 'aurora'
        ? 170 + Math.sin(stop * 5 - 0.5) * 48
        : mode === 'ember'
          ? 2 + 34 * Math.sin(stop * 7 - 0.35)
          : h;
    grad.addColorStop(stop, hueColor(basis + hue, light, alpha));
  }
  return grad;
}

export function drawFilaments(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  time: number,
  frame: LightFrame,
) {
  if (width <= 1 || height <= 1) return;
  const { quality, reduced } = frame;
  const ratio = width / Math.max(height, 1);
  const isNarrow = ratio < 1.85;
  const density = quality === 'high' ? 69 : quality === 'medium' ? 49 : 31;
  const segments = quality === 'high' ? 132 : quality === 'medium' ? 96 : 64;
  const energy = clamp01(frame.level);
  const edge = clamp01(frame.edge);
  const voices = frame.voices.filter((n) => n.level > 0.002).slice(0, 16);
  const strength = clamp01(voices.reduce((sum, v) => sum + v.level * (0.5 + 0.5 * v.velocity), 0));
  const phase = reduced ? 0.14 : time * (0.08 + 0.23 * frame.motion);
  ctx.clearRect(0, 0, width, height);

  // Traces are projected from a twisting open sheet. Each transverse slice
  // has a common centerline and local rotation, computed only once per frame.
  const stride = 11;
  const spine = new Float32Array((segments + 1) * stride);
  const h = height * (isNarrow ? 0.81 : 0.91);
  const middle = height * 0.52 + (frame.y - 0.5) * height * 0.11;
  const slide = (frame.x - 0.5) * 0.26;
  for (let i = 0; i <= segments; i++) {
    const u = i / segments;
    const a = TAU * u;
    const env = Math.pow(Math.sin(Math.PI * u), 0.58);
    const turn =
      a * (1.64 + edge * 0.2) +
      1.56 * Math.sin(a * 0.89 - 1.38 + slide) +
      0.65 * Math.sin(a * 1.73 + phase * 0.5) +
      phase * 0.39 +
      1.05;
    const x = width * (0.025 + 0.95 * u);
    const center =
      (0.146 * Math.sin(a * 1.33 + 1.39 + 0.35 * Math.sin(phase)) +
        0.112 * Math.sin(a * 2.31 - 0.46 + 0.27 * Math.sin(phase * 0.78)) +
        0.036 * Math.sin(a * 3.04 + 0.62)) *
      (0.63 + 0.37 * env);
    const span =
      env * (0.161 + 0.055 * Math.sin(a * 1.55 + 0.37) + 0.057 * Math.cos(a * 1.12 - 0.4)) + 0.027;
    const k = i * stride;
    spine[k] = x;
    spine[k + 1] = middle + h * center;
    spine[k + 2] = span * h * (1.12 + 0.4 * strength);
    spine[k + 3] = turn;
    spine[k + 4] = env;
    spine[k + 5] = u;
    spine[k + 6] = a;
    const wave = frame.wave;
    const sample =
      wave && wave.length ? wave[Math.min(wave.length - 1, Math.floor(u * (wave.length - 1)))] : 0;
    spine[k + 7] =
      sample * h * env * (reduced ? 0.012 : 0.06) +
      energy * 0.045 * h * Math.sin(u * 31 + phase) * env;
    spine[k + 8] = 1.12 + 0.68 * Math.sin(a * 1.07 + phase * 0.41);
    spine[k + 9] = 0.45 * Math.sin(a * 1.39 + 2.1 - phase * 0.21);
    spine[k + 10] = Math.sin(a * 1.88 + phase * 0.42) * (0.35 + frame.space * 0.2);
  }

  ctx.lineCap = 'round';
  ctx.globalCompositeOperation = 'lighter';
  const key = [width, ctx.canvas.width, frame.hue, frame.palette].join('/');
  let colors = gradients.get(ctx);
  if (!colors || colors.key !== key) {
    colors = {
      key,
      main: palette(ctx, width, frame.hue, 63, 1, frame.palette),
      highlight: palette(ctx, width, frame.hue, 76, 1, frame.palette),
      back: palette(ctx, width, frame.hue - 9, 56, 1, frame.palette),
    };
    gradients.set(ctx, colors);
  }

  // Adjacent traces spiral around each other, creating a woven volume with
  // visible intersections. Active notes add separate ribbons below.
  const trace = (v: number, kind: number, register = 0) => {
    for (let i = 0; i <= segments; i++) {
      const k = i * stride;
      const env = spine[k + 4];
      const t = spine[k + 3] + (kind === 1 ? 1.96 : kind === 2 ? register * 0.55 : 0);
      const bend = kind === 1 ? spine[k + 9] : 0;
      const twist = t + v * spine[k + 8] + bend;
      const fan = Math.sin(twist) * v + 0.52 * Math.cos(twist) * (1 - v * v);
      const wave = kind === 1 ? spine[k + 10] : 0;
      const pointX = spine[k] + Math.cos(twist) * v * env * width * (isNarrow ? 0.051 : 0.027);
      const pointY =
        spine[k + 1] +
        spine[k + 2] * (fan + wave) +
        (kind === 2 ? register * 0.074 * h * (0.45 + 0.55 * env) : 0) +
        spine[k + 7];
      if (i === 0) ctx.moveTo(pointX, pointY);
      else ctx.lineTo(pointX, pointY);
    }
  };
  for (let sheet = 1; sheet >= 0; sheet--) {
    const count = sheet === 0 ? density : Math.round(density * 0.49);
    for (let j = 0; j < count; j++) {
      const v = (2 * j) / (count - 1) - 1;
      const rim = Math.abs(v);
      ctx.globalAlpha =
        ((sheet === 0 ? 0.41 : 0.15) + rim * rim * (sheet === 0 ? 0.37 : 0.23)) *
        (1 - strength * 0.4);
      ctx.lineWidth = (sheet ? 0.65 : 0.8) + rim * 0.15;
      ctx.strokeStyle = sheet ? colors.back : j % 9 === 0 ? colors.highlight : colors.main;
      ctx.beginPath();
      trace(v, sheet);
      ctx.stroke();
    }
  }
  for (const voice of voices) {
    const pitch = voice.note + (voice.bend ?? 0),
      lower = Math.floor(pitch);
    const pc = ((lower % 12) + 12) % 12,
      upper = (pc + 1) % 12;
    const a = frame.pitchHues?.[pc] ?? pc * 30,
      b = frame.pitchHues?.[upper] ?? upper * 30;
    const hue = a + (((b - a + 540) % 360) - 180) * (pitch - lower) + frame.hue;
    const register = Math.max(-3, Math.min(3, (pitch - 60) / 12));
    // Bound the total work at high polyphony while retaining every pitch.
    const n = Math.max(2, Math.min(quality === 'low' ? 3 : 6, Math.floor(24 / voices.length)));
    ctx.strokeStyle = hueColor(hue, 64 + 10 * (voice.pressure ?? 0), 1);
    ctx.globalAlpha = clamp01(voice.level * (0.42 + voice.velocity * 0.58));
    ctx.beginPath();
    ctx.lineWidth = 1.05 + 0.7 * voice.velocity + 0.5 * (voice.pressure ?? 0);
    for (let j = 0; j < n; j++) {
      trace(mix(-0.63, 0.61, pc / 11) + j * 0.031 + (voice.slide ?? 0) * 0.17, 2, register);
    }
    ctx.stroke();

    // A note's marker has a stable pitch-class position. A diamond marks a
    // chromatic key and a circle marks a natural key, even in monochrome.
    const k = Math.round((0.1 + (0.8 * pc) / 11) * segments) * stride;
    const v = mix(-0.63, 0.61, pc / 11);
    const twist = spine[k + 3] + register * 0.55 + v * spine[k + 8];
    const x = spine[k] + Math.cos(twist) * v * spine[k + 4] * width * (isNarrow ? 0.051 : 0.027);
    const y =
      spine[k + 1] +
      spine[k + 2] * (Math.sin(twist) * v + 0.52 * Math.cos(twist) * (1 - v * v)) +
      register * 0.074 * h * (0.45 + 0.55 * spine[k + 4]) +
      spine[k + 7];
    const radius = 2.1 + 1.6 * voice.velocity;
    ctx.fillStyle = hueColor(hue, 84, 1);
    ctx.beginPath();
    if ([1, 3, 6, 8, 10].includes(pc)) {
      ctx.moveTo(x, y - radius);
      ctx.lineTo(x + radius, y);
      ctx.lineTo(x, y + radius);
      ctx.lineTo(x - radius, y);
      ctx.closePath();
    } else ctx.arc(x, y, radius, 0, TAU);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
}
