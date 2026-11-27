import type { LightFrame } from './filaments';

const TAU = 2 * Math.PI;
const labels = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];

function color(frame: LightFrame, pc: number, light: number, opacity: number) {
  const hue = (frame.pitchHues?.[pc] ?? pc * 30) + frame.hue;
  const shade =
    frame.palette === 'ember'
      ? 22 + 22 * Math.cos((hue * Math.PI) / 180)
      : frame.palette === 'aurora'
        ? 185 + 42 * Math.sin((hue * Math.PI) / 180)
        : hue;
  return 'hsla(' + shade + ', 90%,' + light + '%,' + opacity + ')';
}

/** Each spoke is a pitch class. Notes move outwards with increasing register. */
export function drawPitchMap(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  _time: number,
  frame: LightFrame,
) {
  ctx.clearRect(0, 0, w, h);
  ctx.save();
  const radius = Math.max(8, Math.min(w * 0.4, (h - 32) * 0.4));
  const small = h < 175;
  const cx = w / 2,
    cy = h / 2;
  ctx.translate(cx, cy);
  ctx.lineWidth = 1;
  ctx.strokeStyle = '#bec2ee2c';
  for (const fraction of [0.3, 0.55, 0.8, 1]) {
    ctx.beginPath();
    ctx.arc(0, 0, radius * fraction, 0, TAU);
    ctx.stroke();
  }
  ctx.font = (small ? 10 : 12) + 'px "IBM Plex Mono", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let pc = 0; pc < 12; pc++) {
    const angle = (pc * TAU) / 12 - Math.PI / 2;
    const x = Math.cos(angle),
      y = Math.sin(angle);
    ctx.strokeStyle = color(frame, pc, 60, 0.24);
    ctx.beginPath();
    ctx.moveTo(x * radius * 0.15, y * radius * 0.15);
    ctx.lineTo(x * radius, y * radius);
    ctx.stroke();
    ctx.fillStyle = color(frame, pc, 79, 0.95);
    ctx.fillText(labels[pc], x * (radius + 11), y * (radius + 11));
  }
  const voices = frame.voices
    .slice(0, 16)
    .map((v) => {
      const pitch = v.note + (v.bend ?? 0);
      const angle = (pitch * TAU) / 12 - Math.PI / 2;
      const ring = radius * (0.23 + 0.73 * Math.max(0, Math.min(1, (pitch - 24) / 84)));
      return { ...v, angle, x: Math.cos(angle) * ring, y: Math.sin(angle) * ring };
    })
    .sort((a, b) => (a.angle % TAU) - (b.angle % TAU));
  if (voices.length > 1) {
    ctx.beginPath();
    voices.forEach((v, i) => (i ? ctx.lineTo(v.x, v.y) : ctx.moveTo(v.x, v.y)));
    ctx.closePath();
    ctx.fillStyle = 'rgba(186,153,255,.09)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(222,212,255,.57)';
    ctx.stroke();
  }
  for (const v of voices) {
    const pc = v.note % 12;
    const size = 2 + Math.sqrt(Math.max(0, v.level)) * (small ? 7 : 10);
    ctx.beginPath();
    ctx.fillStyle = color(frame, pc, 57, 0.13 + 0.12 * v.velocity);
    ctx.arc(v.x, v.y, size * 2.4, 0, TAU);
    ctx.fill();
    ctx.beginPath();
    ctx.fillStyle = color(frame, pc, 74, 0.9);
    ctx.arc(v.x, v.y, size, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = '#ffffffcd';
    ctx.stroke();
  }
  ctx.restore();
}

/** Fixed vertical gain and a rising zero crossing make soft and loud notes comparable. */
export function drawScope(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  _time: number,
  frame: LightFrame,
) {
  ctx.clearRect(0, 0, w, h);
  const wave = frame.wave;
  if (!wave || wave.length < 2) return;
  ctx.save();
  const left = 12,
    right = Math.max(left + 1, w - 12);
  const baseline = h / 2,
    amplitude = Math.max(1, h * 0.36);
  ctx.strokeStyle = '#bbc0ca2b';
  ctx.lineWidth = 1;
  for (const gain of [-1, -0.5, 0, 0.5, 1]) {
    const y = baseline - amplitude * gain;
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(right, y);
    ctx.stroke();
  }
  let start = 0;
  for (let i = 1; i < wave.length / 3; i++) {
    if (wave[i - 1] < 0 && wave[i] >= 0) {
      start = i;
      break;
    }
  }
  const count = Math.min(wave.length - start, Math.floor((wave.length * 2) / 3));
  const gradient = ctx.createLinearGradient(left, 0, right, 0);
  for (const pc of [0, 4, 8, 11]) gradient.addColorStop(pc / 11, color(frame, pc, 73, 1));
  ctx.beginPath();
  for (let i = 0; i < count; i++) {
    const x = left + ((right - left) * i) / Math.max(1, count - 1);
    const y = baseline - amplitude * Math.max(-1, Math.min(1, wave[start + i]));
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.strokeStyle = gradient;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();
}
