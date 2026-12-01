import { useEffect, useRef } from 'react';
import { previewFm4Sample, previewTableSample, stringExcitation } from '../audio/instrument.js';
import { recordedBankInfo } from '../model/recorded';
import { RecordedSourceInfo } from './RecordedSource';
import { Headphones } from 'lucide-react';
import type { OscillatorWave, Patch } from '../model/types';
import type { LibraryEntry } from '../model/banks/search';

const waveNames = {
  sine: 'Sine',
  triangle: 'Triangle',
  square: 'Pulse',
  sawtooth: 'Saw',
  fm: 'FM',
  fm4: 'Four-op FM',
  wavetable: 'Wavetable',
  string: 'Modeled string',
};
function oscillator(shape: OscillatorWave, phase: number, patch: Patch) {
  const t = phase - Math.floor(phase),
    a = t * 2 * Math.PI;
  switch (shape) {
    case 'sine':
      return Math.sin(a);
    case 'triangle':
      return 1 - 4 * Math.abs(t - 0.5);
    case 'sawtooth':
      return 2 * t - 1;
    case 'square':
      return t < 0.5 ? 1 : -1;
    case 'string':
      return stringExcitation(phase, patch.stringPosition ?? 0.19, patch.stringExciter ?? 'finger');
    case 'wavetable':
      return previewTableSample(patch, phase);
    case 'fm':
      return Math.sin(a + patch.fmIndex * Math.sin(phase * patch.fmRatio * 2 * Math.PI));
    case 'fm4':
      return previewFm4Sample(patch.fm4, phase);
  }
}
function OscillatorPreview({ patch }: { patch: Patch }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = canvas.current,
      ctx = el?.getContext('2d');
    if (!el || !ctx) return;
    const w = el.width,
      h = el.height,
      hue = (patch.visual.pitchHues[0] + patch.visual.hueOffset) % 360;
    ctx.clearRect(0, 0, w, h);
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#8293a02c';
    ctx.beginPath();
    for (let x = 0; x < w; x += w / 12) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
    }
    for (let y = h / 2; y < h; y += h / 4) {
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
    }
    ctx.moveTo(0, h / 4);
    ctx.lineTo(w, h / 4);
    ctx.stroke();
    const gradient = ctx.createLinearGradient(0, 0, w, 0);
    gradient.addColorStop(0, 'hsl(' + hue + ' 78% 76%)');
    gradient.addColorStop(1, 'hsl(' + ((hue + 78) % 360) + ' 83% 73%)');
    ctx.strokeStyle = gradient;
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let x = 0; x < w; x++) {
      const t = (2 * x) / (w - 1);
      const a = oscillator(patch.osc1, t * 2 ** (patch.tune1 / 12), patch);
      const b = oscillator(
        patch.osc2,
        t * 2 ** (patch.tune2 / 12 + patch.detune / 1200) + 0.19,
        patch,
      );
      const y = h / 2 - (a * (1 - patch.mix) + b * patch.mix) * h * 0.36;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }, [patch]);
  return (
    <canvas
      ref={canvas}
      width={560}
      height={124}
      role="img"
      aria-label={
        'Oscillator blend for ' +
        patch.name +
        ': ' +
        waveNames[patch.osc1] +
        ' and ' +
        waveNames[patch.osc2]
      }
    />
  );
}
export function SoundProfile({
  entry,
  loaded,
  audition,
  load,
}: {
  entry: LibraryEntry;
  loaded: boolean;
  audition?: (p: Patch) => void;
  load: (p: Patch) => void;
}) {
  const { patch, info, role, pack } = entry;
  const bank = recordedBankInfo(patch.recordedBank, patch.userInstrument);
  const description = bank?.description ?? info?.description;
  return (
    <aside className="cf-sound-profile" aria-label="Sound details">
      <div className="cf-profile-type">
        <span>{role}</span>
        <span>{loaded ? 'Loaded sound' : 'Browsing'}</span>
      </div>
      <h3>{patch.name}</h3>
      {bank ? <RecordedSourceInfo bank={bank} /> : <OscillatorPreview patch={patch} />}
      <div className="cf-profile-waves">
        <span>
          {bank ? 'Recorded instrument' : waveNames[patch.osc1] + ' / ' + waveNames[patch.osc2]}
        </span>
        <span>{patch.mode === 'poly' ? 'Polyphonic' : 'Monophonic'}</span>
      </div>
      {description && <p>{description}</p>}
      <dl>
        <div>
          <dt>Pack</dt>
          <dd>{pack}</dd>
        </div>
        {(bank || info) && (
          <>
            <div>
              <dt>Family</dt>
              <dd>{bank?.name ?? info?.family}</dd>
            </div>
            <div>
              <dt>Articulation</dt>
              <dd>{patch.userInstrument ? 'User-mapped recordings' : bank ? 'Velocity-layered' : info?.articulation}</dd>
            </div>
          </>
        )}
      </dl>
      <div className="cd-actions">
        {audition && (
          <button type="button" onClick={() => audition(patch)}>
            <Headphones size={14} />
            {patch.userInstrument ? 'Audition mapped notes' : bank ? 'Compare velocity layers' : 'Audition sound'}
          </button>
        )}
        <button type="button" disabled={loaded} onClick={() => load(patch)}>
          Load sound
        </button>
      </div>
    </aside>
  );
}
