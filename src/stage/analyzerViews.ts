import type { AnalysisFrame } from '../audio/masterAnalysis';
import { spectrumLevel, type PitchReading } from './analyzerMath';

function background(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#10151beb';
  ctx.fillRect(0, 0, w, h);
  ctx.font = '11px "IBM Plex Mono", monospace';
  ctx.lineWidth = 1;
}
export function drawSpectrum(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  frame?: AnalysisFrame,
) {
  background(ctx, w, h);
  const x0 = 39,
    y0 = 32,
    x1 = Math.max(x0 + 4, w - 15),
    y1 = Math.max(y0 + 4, h - 38);
  const maxHz = Math.min(20000, (frame?.sampleRate ?? 44100) / 2);
  const xAt = (hz: number) => x0 + ((x1 - x0) * Math.log(hz / 20)) / Math.log(maxHz / 20);
  const yAt = (db: number) => y1 - ((y1 - y0) * (Math.max(-96, Math.min(0, db)) + 96)) / 96;
  ctx.fillStyle = '#aab9c5';
  ctx.textAlign = 'right';
  for (const db of [0, -24, -48, -72, -96]) {
    const y = yAt(db);
    ctx.fillText(String(db), x0 - 4, y + 4);
    ctx.strokeStyle = '#324149';
    ctx.beginPath();
    ctx.moveTo(x0, y);
    ctx.lineTo(x1, y);
    ctx.stroke();
  }
  ctx.textAlign = 'center';
  for (const hz of w < 420 ? [30, 100, 1000, 10000] : [30, 100, 300, 1000, 3000, 10000]) {
    if (hz > maxHz) continue;
    const x = xAt(hz);
    ctx.strokeStyle = '#2c3841';
    ctx.beginPath();
    ctx.moveTo(x, y0);
    ctx.lineTo(x, y1);
    ctx.stroke();
    ctx.fillText(hz >= 1000 ? hz / 1000 + 'k' : String(hz), x, y1 + 16);
  }
  if (!frame) return;
  const step = frame.sampleRate / frame.fftSize;
  const bins = Math.min(180, Math.max(40, Math.floor((x1 - x0) / 3)));
  const points: Array<[number, number]> = [];
  for (let i = 0; i < bins; i++) {
    const f0 = 20 * (maxHz / 20) ** (i / bins),
      f1 = 20 * (maxHz / 20) ** ((i + 1) / bins);
    const a = Math.max(1, Math.ceil(f0 / step)),
      b = Math.min(frame.left.length - 1, Math.floor(f1 / step));
    let value = -100;
    if (a <= b) {
      for (let j = a; j <= b; j++) value = Math.max(value, spectrumLevel(frame, j));
    } else {
      const center = Math.sqrt(f0 * f1) / step,
        lo = Math.min(frame.left.length - 2, Math.floor(center)),
        fraction = center - lo;
      value = spectrumLevel(frame, lo) * (1 - fraction) + spectrumLevel(frame, lo + 1) * fraction;
    }
    points.push([x0 + ((i + 0.5) * (x1 - x0)) / bins, yAt(value)]);
  }
  const gradient = ctx.createLinearGradient(x0, 0, x1, 0);
  gradient.addColorStop(0, '#68bbff');
  gradient.addColorStop(0.42, '#74efcf');
  gradient.addColorStop(0.72, '#ddee78');
  gradient.addColorStop(1, '#f994c3');
  ctx.beginPath();
  ctx.moveTo(x0, y1);
  for (const [x, y] of points) ctx.lineTo(x, y);
  ctx.lineTo(x1, y1);
  ctx.strokeStyle = gradient;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.closePath();
  ctx.fillStyle = gradient;
  ctx.globalAlpha = 0.13;
  ctx.fill();
  ctx.globalAlpha = 1;
}
export function drawTuner(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  pitch: PitchReading | null,
  reference: number,
) {
  background(ctx, w, h);
  const cx = w / 2,
    cy = h * 0.41,
    gauge = h * 0.7,
    half = Math.max(20, Math.min(w * 0.41, 285));
  ctx.textAlign = 'center';
  ctx.fillStyle = pitch ? '#e4f3e8' : '#8996a0';
  ctx.font = '600 ' + Math.round(Math.min(72, Math.max(31, h * 0.25))) + 'px "DM Sans",sans-serif';
  ctx.fillText(pitch?.note ?? '—', cx, cy);
  ctx.font = '13px "IBM Plex Mono",monospace';
  ctx.fillText(pitch ? pitch.hz.toFixed(1) + ' Hz' : 'Play one steady note', cx, cy + 23);
  ctx.strokeStyle = '#5e747a';
  ctx.beginPath();
  ctx.moveTo(cx - half, gauge);
  ctx.lineTo(cx + half, gauge);
  ctx.stroke();
  for (let cents = -50; cents <= 50; cents += 5) {
    const x = cx + (cents / 50) * half,
      major = cents % 25 === 0;
    ctx.strokeStyle = cents === 0 ? '#c6ffbd' : '#7e8d91';
    ctx.beginPath();
    ctx.moveTo(x, gauge - (major ? 8 : 4));
    ctx.lineTo(x, gauge + (major ? 8 : 4));
    ctx.stroke();
    if (major) {
      ctx.font = '10px monospace';
      ctx.fillText((cents > 0 ? '+' : '') + cents, x, gauge + 21);
    }
  }
  if (pitch) {
    const x = cx + (pitch.cents / 50) * half;
    ctx.fillStyle = Math.abs(pitch.cents) <= 3 ? '#c6ffbd' : '#ffc692';
    ctx.beginPath();
    ctx.moveTo(x, gauge - 3);
    ctx.lineTo(x - 5, gauge - 17);
    ctx.lineTo(x + 5, gauge - 17);
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = '#bccbc4';
  ctx.font = '11px monospace';
  ctx.fillText('CENTS  ·  A4 ' + reference + ' Hz', cx, Math.min(h - 10, gauge + 39));
}
