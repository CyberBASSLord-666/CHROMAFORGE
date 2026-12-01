import { showAppModal, watchAppModals } from '../ui/modalVisibility';
import { recordedControl } from '../model/recordedPatch';
import { optionalSoundDefault } from '../model/types';
import { drawSpectrum, drawTuner } from './analyzerViews';
import { PitchDetector, spectrumPeak } from './analyzerMath';
import type { AnalysisView, AnalysisFrame } from '../audio/masterAnalysis';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent, ReactNode } from 'react';
import { CONTROL_LABELS, CONTROL_TARGETS, getControl } from '../model/types';
import type { ControlTarget, Patch, VisualConfig } from '../model/types';
import { drawFilaments } from './filaments';
import { drawPitchMap, drawScope } from './fieldViews';
import type { LightVoice } from './filaments';
import './stage.css';
import { reportLearnAction } from '../learn/model';

export interface StageProps {
  patch: Patch;
  readAnalysis?: (view: AnalysisView) => AnalysisFrame | undefined;
  releaseAnalysis?: () => void;
  getVisuals: () => {
    voices: readonly LightVoice[];
    peak: number;
    rms: number;
    wave: Float32Array;
  };
  onControl: (target: ControlTarget, normalized: number) => void;
  onVisualChange: (changes: Partial<VisualConfig>) => void;
}

function pitchReference(p: Patch) {
  const tuningHz = p.tuning?.referenceNote === 69 ? p.tuning.referenceHz : 440;
  return p.visual.pitchReference ?? (tuningHz >= 400 && tuningHz <= 480 ? tuningHz : 440);
}
function TunerReference({ value, commit }: { value: number; commit: (v: number) => void }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  return (
    <label className="cf-tuner-reference">
      A4 reference (Hz)
      <input
        aria-label="A4 reference (Hz)"
        type="number"
        min="400"
        max="480"
        step=".1"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
        onBlur={() => {
          const next = Number(draft);
          if (!draft || !Number.isFinite(next)) {
            setDraft(String(value));
            return;
          }
          const bounded = Math.max(400, Math.min(480, Math.round(next * 10) / 10));
          setDraft(String(bounded));
          if (bounded !== value) commit(bounded);
        }}
      />
    </label>
  );
}
const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const clamp = (n: number) => Math.max(0, Math.min(1, n));
const noteName = (note: number) => NOTE_NAMES[note % 12] + (Math.floor(note / 12) - 1);

function Glyph({ children, size = 16 }: { children: ReactNode; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

function targetValue(p: Patch, t: ControlTarget) {
  const value = p[t] ?? optionalSoundDefault(t);
  if (t === 'cutoff')
    return value >= 1000 ? (value / 1000).toFixed(1) + ' kHz' : Math.round(value) + ' Hz';
  if (t === 'resonance') return value.toFixed(1) + ' Q';
  if(t==='stringDecay')return value.toFixed(2)+' s';
  if (t === 'fmRatio') return Number(value.toFixed(2)) + '×';
  if (t === 'fmIndex') return value.toFixed(2) + ' rad';
  if (t === 'detune') return Math.round(value) + ' ct';
  if (t === 'glide') return Math.round(value * 1000) + ' ms';
  return Math.round(value * 100) + '%';
}

function Settings({
  patch,
  onControl,
  onVisualChange,
  close,
}: Omit<StageProps, 'getVisuals'> & { close: () => void }) {
  const dlg = useRef<HTMLDialogElement>(null);
  const [pc, setPc] = useState(0);
  const labelId = useId();
  useLayoutEffect(() => {
    const dialog = dlg.current;
    if (dialog) return showAppModal(dialog);
  }, []);
  function dismiss() {
    dlg.current?.close();
    close();
  }
  const cfg = patch.visual;
  return (
    <dialog
      ref={dlg}
      className="cf-field-dialog"
      aria-labelledby={labelId}
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
      onClick={(e) => {
        if (e.target === dlg.current) {
          const r = dlg.current.getBoundingClientRect();
          if (
            e.clientX < r.left ||
            e.clientX > r.right ||
            e.clientY < r.top ||
            e.clientY > r.bottom
          )
            dismiss();
        }
      }}
    >
      <div className="cf-field-dialog-head">
        <h2 id={labelId}>Spectral field settings</h2>
        <button type="button" autoFocus aria-label="Close field settings" onClick={dismiss}>
          <Glyph>
            <path d="m6 6 12 12m0-12L6 18" />
          </Glyph>
        </button>
      </div>
      <div className="cf-field-dialog-content">
        <fieldset>
          <legend>XY assignments</legend>
          {(['xTarget', 'yTarget'] as const).map((axis, i) => (
            <div className="cf-field-assignment" key={axis}>
              <label>
                {i ? 'Y axis' : 'X axis'}
                <select
                  value={cfg[axis]}
                  onChange={(e) => onVisualChange({ [axis]: e.target.value as ControlTarget })}
                >
                  {CONTROL_TARGETS.filter((t) => t !== cfg[i ? 'xTarget' : 'yTarget'] && (!patch.recordedBank || recordedControl(t))).map((t) => (
                    <option key={t} value={t}>
                      {CONTROL_LABELS[t]}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {CONTROL_LABELS[cfg[axis]]}
                <span className="cf-field-reading" aria-hidden="true">
                  {targetValue(patch, cfg[axis])}
                </span>
                <input
                  type="range"
                  min="0"
                  max="1000"
                  aria-valuetext={targetValue(patch, cfg[axis])}
                  value={Math.round(getControl(patch, cfg[axis]) * 1000)}
                  onChange={(e) => onControl(cfg[axis], Number(e.target.value) / 1000)}
                />
              </label>
            </div>
          ))}
          <p>
            Drag across the field, or focus it and use the arrow keys. Hold Shift for smaller steps.
          </p>
        </fieldset>
        <fieldset>
          <legend>Pitch colors</legend>
          <div className="cf-field-pitch-settings">
            <label>
              Pitch class
              <select value={pc} onChange={(e) => setPc(Number(e.target.value))}>
                {NOTE_NAMES.map((n, i) => (
                  <option key={n} value={i}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Base hue{' '}
              <span className="cf-field-reading" aria-hidden="true">
                {cfg.pitchHues[pc]}°
              </span>
              <input
                type="range"
                min="0"
                max="359"
                aria-valuetext={cfg.pitchHues[pc] + ' degrees'}
                value={cfg.pitchHues[pc]}
                onChange={(e) => {
                  const pitchHues = [...cfg.pitchHues];
                  pitchHues[pc] = Number(e.target.value);
                  onVisualChange({ pitchHues });
                }}
              />
            </label>
          </div>
          <label>
            Rotate all colors{' '}
            <span className="cf-field-reading" aria-hidden="true">
              {cfg.hueOffset}°
            </span>
            <input
              type="range"
              min="0"
              max="360"
              aria-valuetext={cfg.hueOffset + ' degrees'}
              value={cfg.hueOffset}
              onChange={(e) => onVisualChange({ hueOffset: Number(e.target.value) })}
            />
          </label>
        </fieldset>
        <fieldset>
          <legend>Rendering</legend>
          <label>
            Detail
            <select
              value={cfg.quality}
              onChange={(e) =>
                onVisualChange({ quality: e.target.value as VisualConfig['quality'] })
              }
            >
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
            </select>
          </label>
          <label className="cf-field-check">
            <input
              type="checkbox"
              checked={cfg.reducedMotion}
              onChange={(e) => onVisualChange({ reducedMotion: e.target.checked })}
            />{' '}
            Reduce motion
          </label>
          <p>The field also respects your device’s reduced-motion preference.</p>
        </fieldset>
      </div>
    </dialog>
  );
}

export function Stage(props: StageProps) {
  const { patch, onControl, onVisualChange } = props;
  const cfg = patch.visual;
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const latest = useRef(props);
  const pointer = useRef<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [settings, setSettings] = useState(false);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const [noteInfo, setNoteInfo] = useState({ count: 0, label: '' });
  const [analysisText, setAnalysisText] = useState('');
  const stageId = useId();
  useEffect(() => {
    latest.current = props;
  }, [props]);

  useEffect(() => {
    const host = stage.current,
      layer = canvas.current;
    if (!host || !layer) return;
    const ctx = layer.getContext('2d');
    if (!ctx) return;
    let width = 1,
      height = 1,
      ratio = 1,
      raf = 0,
      last = -Infinity,
      lastLabels = -Infinity;
    let modalOpen = false,
      onScreen = true,
      slowFrames = 0,
      constrained = false;
    let animationTime = 0,
      lastClock = 0,
      previousCount = '',
      previousCfg = latest.current.patch.visual;
    let lastStaticPatch: Patch | undefined;
    const detector = new PitchDetector();
    let analyzing = false;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    const resize = () => {
      const bounds = host.getBoundingClientRect();
      width = Math.max(1, Math.round(bounds.width));
      height = Math.max(1, Math.round(bounds.height));
      const quality = latest.current.patch.visual.quality;
      const pixelBudget =
        constrained || quality === 'low' ? 850_000 : quality === 'medium' ? 1_500_000 : 2_000_000;
      ratio = Math.min(
        window.devicePixelRatio || 1,
        constrained ? 0.85 : quality === 'low' ? 1 : 1.5,
        Math.sqrt(pixelBudget / (width * height)),
      );
      lastStaticPatch = undefined;
      layer.width = Math.round(width * ratio);
      layer.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      last = -Infinity;
    };
    const render = (now: number) => {
      raf = 0;
      if (!onScreen || document.hidden || modalOpen) return;
      raf = requestAnimationFrame(render);
      const { patch: p, getVisuals } = latest.current;
      if (previousCfg.quality !== p.visual.quality) {
        constrained = false;
        slowFrames = 0;
        resize();
      }
      previousCfg = p.visual;
      const reduced = reduce.matches || p.visual.reducedMotion;
      const view = p.visual.stageView;
      const examining = view === 'spectrum' || view === 'tuner';
      if (!examining && analyzing) {
        latest.current.releaseAnalysis?.();
        analyzing = false;
        setAnalysisText('');
      }
      const frameMs = examining
        ? view === 'tuner' || reduced
          ? 110
          : 58
        : reduced || p.visual.quality === 'low' || constrained
          ? 1000 / 24
          : 1000 / 40;
      if (now - last < frameMs - 1) return;
      const sinceLast = lastClock ? Math.min(0.12, (now - lastClock) / 1000) : 0;
      lastClock = now;
      last = now;
      if (view === 'spectrum' || view === 'tuner') {
        analyzing = true;
        lastStaticPatch = undefined;
        const frame = latest.current.readAnalysis?.(view);
        if (view === 'spectrum') {
          const peak = frame ? spectrumPeak(frame) : null;
          drawSpectrum(ctx, width, height, frame);
          setAnalysisText(
            peak
              ? 'Peak ' + peak.hz.toFixed(1) + ' Hz · ' + peak.db.toFixed(1) + ' dBFS'
              : frame
                ? 'No signal'
                : 'Start audio',
          );
        } else {
          const reference = pitchReference(p);
          const pitch = frame ? detector.read(frame, reference) : null;
          drawTuner(ctx, width, height, pitch, reference);
          setAnalysisText(
            pitch
              ? pitch.note +
                  ' · ' +
                  pitch.hz.toFixed(1) +
                  ' Hz · ' +
                  (pitch.cents < -0.5 ? '−' : pitch.cents >= 0.5 ? '+' : '') +
                  Math.abs(Math.round(pitch.cents)) +
                  ' cents'
              : frame
                ? 'Waiting for a steady note'
                : 'Start audio',
          );
        }
        return;
      }
      const snapshot = getVisuals();
      if (!reduced) animationTime += sinceLast;
      const active = snapshot.voices.filter((voice) => voice.level > 0.003);
      const x = getControl(p, p.visual.xTarget),
        y = getControl(p, p.visual.yTarget);
      const staticFrame =
        reduced &&
        active.length === 0 &&
        snapshot.peak < 0.0001 &&
        (p.visual.stageView !== 'oscilloscope' ||
          !snapshot.wave.some((sample) => Math.abs(sample) > 0.0001));
      if (now - lastLabels > 85 || (staticFrame && lastStaticPatch === undefined)) {
        const notes = [...new Set(active.map((v) => v.note))].sort((a, b) => a - b);
        const label =
          notes.slice(0, 6).map(noteName).join(' · ') +
          (notes.length > 6 ? ' +' + (notes.length - 6) : '');
        const key = active.length + ':' + label;
        if (key !== previousCount) {
          previousCount = key;
          setNoteInfo({ count: active.length, label });
        }
        lastLabels = now;
      }
      if (staticFrame && lastStaticPatch === p) return;
      lastStaticPatch = staticFrame ? p : undefined;
      const started = performance.now();
      const draw =
        p.visual.stageView === 'pitch-map'
          ? drawPitchMap
          : p.visual.stageView === 'oscilloscope'
            ? drawScope
            : drawFilaments;
      draw(ctx, width, height, animationTime, {
        voices: active,
        level: snapshot.rms * 1.6,
        edge: clamp(p.edge * 0.4 + p.drive * 0.35 + p.filterAmount * 0.25),
        space: clamp(p.space * 0.28 + p.reverb * 0.4 + p.feedback * 0.32),
        motion: clamp(p.motion * 0.45 + p.lfoDepth * 0.35 + p.chorus * 0.2),
        x,
        y,
        hue: p.visual.hueOffset,
        palette: p.visual.palette,
        quality: constrained ? 'low' : p.visual.quality,
        reduced,
        pitchHues: p.visual.pitchHues,
        wave: snapshot.wave,
      });
      if (performance.now() - started > 15 || (sinceLast > 0.08 && !reduced))
        slowFrames = Math.min(25, slowFrames + 1);
      else slowFrames = Math.max(0, slowFrames - 1);
      if (slowFrames >= 6 && !constrained) {
        constrained = true;
        resize();
      }
    };
    const wake = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      lastClock = 0;
      if (onScreen && !document.hidden && !modalOpen) raf = requestAnimationFrame(render);
      else if (analyzing) {
        latest.current.releaseAnalysis?.();
        analyzing = false;
      }
    };
    const ro = new ResizeObserver(resize);
    ro.observe(host);
    const io =
      typeof IntersectionObserver === 'function'
        ? new IntersectionObserver((entries) => {
            onScreen = entries[0]?.isIntersecting ?? true;
            wake();
          })
        : null;
    io?.observe(host);
    document.addEventListener('visibilitychange', wake);
    resize();
    const stopWatchingModals = watchAppModals((open) => {
      modalOpen = open;
      wake();
    });
    return () => {
      stopWatchingModals();
      cancelAnimationFrame(raf);
      if (analyzing) latest.current.releaseAnalysis?.();
      ro.disconnect();
      io?.disconnect();
      document.removeEventListener('visibilitychange', wake);
    };
  }, []);

  function updatePoint(event: PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = clamp((event.clientX - rect.left) / rect.width);
    const y = clamp(1 - (event.clientY - rect.top) / rect.height);
    onControl(cfg.xTarget, x);
    onControl(cfg.yTarget, y);
    if (
      Math.abs(x - getControl(patch, cfg.xTarget)) > 0.0001 ||
      Math.abs(y - getControl(patch, cfg.yTarget)) > 0.0001
    )
      reportLearnAction('xy-changed');
  }
  function release(event: PointerEvent<HTMLDivElement>) {
    if (pointer.current !== event.pointerId) return;
    pointer.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
  }
  function handleKey(event: KeyboardEvent<HTMLDivElement>) {
    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    const target = event.key === 'ArrowUp' || event.key === 'ArrowDown' ? cfg.yTarget : cfg.xTarget;
    const direction = event.key === 'ArrowUp' || event.key === 'ArrowRight' ? 1 : -1;
    event.preventDefault();
    event.stopPropagation();
    const current = getControl(patch, target);
    const next = clamp(current + direction * (event.shiftKey ? 0.001 : 0.025));
    onControl(target, next);
    if (next !== current) reportLearnAction('xy-changed');
  }
  return (
    <section className="cf-field" aria-labelledby={stageId}>
      <div className="cf-field-head">
        <div className="cf-field-title">
          <Glyph size={21}>
            <path d="m2 13 3.2-3.8L8.1 15l3.4-11.3 3.1 16.4 3.8-11 2.9 4.1" />
          </Glyph>
          <h2 id={stageId}>Spectral field</h2>
        </div>
        <div className="cf-field-tools">
          <label className="cf-field-palette cf-field-view">
            <select
              aria-label="Field view"
              value={cfg.stageView ?? 'ribbons'}
              onChange={(e) =>
                onVisualChange({
                  stageView:
                    e.target.value === 'ribbons'
                      ? undefined
                      : (e.target.value as VisualConfig['stageView']),
                })
              }
            >
              <option value="ribbons">Ribbons</option>
              <option value="pitch-map">Pitch map</option>
              <option value="oscilloscope">Oscilloscope</option>
              <option value="spectrum">Spectrum</option>
              <option value="tuner">Chromatic tuner</option>
            </select>
            <Glyph size={12}>
              <path d="m6 9 6 6 6-6" />
            </Glyph>
          </label>
          <label className="cf-field-palette">
            <span className={'cf-field-palette-dot ' + cfg.palette} aria-hidden="true" />
            <select
              aria-label="Field palette"
              value={cfg.palette}
              onChange={(e) =>
                onVisualChange({ palette: e.target.value as VisualConfig['palette'] })
              }
            >
              <option value="spectrum">Spectrum</option>
              <option value="aurora">Aurora</option>
              <option value="ember">Ember</option>
            </select>
            <Glyph size={12}>
              <path d="m6 9 6 6 6-6" />
            </Glyph>
          </label>
          <button
            type="button"
            className="cf-field-gear"
            aria-label="Open field settings"
            title="Field settings and XY assignments"
            ref={settingsButton}
            aria-haspopup="dialog"
            onClick={() => setSettings(true)}
          >
            <Glyph>
              <path d="M4 7h4m5 0h7M4 17h9m5 0h2" />
              <circle cx="10.5" cy="7" r="2.5" />
              <circle cx="15.5" cy="17" r="2.5" />
            </Glyph>
          </button>
        </div>
      </div>
      <div
        ref={stage}
        className={'cf-field-surface' + (dragging ? ' active' : '')}
        tabIndex={0}
        role="group"
        aria-label={
          'XY performance surface. X controls ' +
          CONTROL_LABELS[cfg.xTarget] +
          ', Y controls ' +
          CONTROL_LABELS[cfg.yTarget] +
          '. Drag or use arrow keys.'
        }
        onKeyDown={handleKey}
        onPointerDown={(e) => {
          if (pointer.current !== null || e.button !== 0) return;
          e.preventDefault();
          pointer.current = e.pointerId;
          e.currentTarget.focus({ preventScroll: true });
          e.currentTarget.setPointerCapture(e.pointerId);
          setDragging(true);
          updatePoint(e);
        }}
        onPointerMove={(e) => {
          if (pointer.current === e.pointerId) updatePoint(e);
        }}
        onPointerUp={release}
        onPointerCancel={release}
        onLostPointerCapture={release}
      >
        <span
          className={'cf-field-halo ' + cfg.palette}
          style={{
            filter: 'hue-rotate(' + cfg.hueOffset + 'deg)',
            opacity: 0.63 + 0.37 * patch.reverb,
          }}
        />
        <canvas ref={canvas} aria-hidden="true" />
        <span className="cf-field-mark tl" />
        <span className="cf-field-mark tr" />
        <span className="cf-field-mark bl" />
        <span className="cf-field-mark br" />
        <span className="cf-field-surface-caption">
          <i />{' '}
          {cfg.stageView === 'spectrum'
            ? 'LOG FREQUENCY / dBFS'
            : cfg.stageView === 'tuner'
              ? 'CHROMATIC / MASTER'
              : cfg.stageView === 'pitch-map'
                ? 'PITCH CLASS / REGISTER'
                : cfg.stageView === 'oscilloscope'
                  ? 'OUTPUT WAVEFORM'
                  : 'XY SURFACE'}
        </span>
        <span className="cf-field-notes">
          {cfg.stageView === 'spectrum' || cfg.stageView === 'tuner' ? '' : noteInfo.label}
        </span>
        <span className="cf-field-drag">
          <Glyph size={12}>
            <path d="M12 3v18M3 12h18m-12-6 3-3 3 3m-6 12 3 3 3-3M6 9l-3 3 3 3m12-6 3 3-3 3" />
          </Glyph>{' '}
          Drag to modulate
        </span>
        {dragging && (
          <span
            className="cf-field-cursor"
            style={{
              left: getControl(patch, cfg.xTarget) * 100 + '%',
              top: (1 - getControl(patch, cfg.yTarget)) * 100 + '%',
            }}
          />
        )}
      </div>
      {(cfg.stageView === 'tuner' || cfg.stageView === 'spectrum') && (
        <div className="cf-analysis-reading">
          <output
            aria-label={cfg.stageView === 'tuner' ? 'Tuner reading' : 'Spectrum reading'}
            aria-live="off"
          >
            {analysisText || 'Start audio'}
          </output>
          {cfg.stageView === 'tuner' && (
            <TunerReference
              value={pitchReference(patch)}
              commit={(pitchReference) => onVisualChange({ pitchReference })}
            />
          )}
        </div>
      )}
      <div className="cf-field-footer">
        <span>
          <b>X</b>
          {CONTROL_LABELS[cfg.xTarget]}
          <em>{targetValue(patch, cfg.xTarget)}</em>
        </span>
        <span>
          <b>Y</b>
          {CONTROL_LABELS[cfg.yTarget]}
          <em>{targetValue(patch, cfg.yTarget)}</em>
        </span>
        {cfg.stageView !== 'spectrum' && cfg.stageView !== 'tuner' && (
          <span className="cf-field-voices">
            <i className={noteInfo.count ? 'lit' : ''} />
            {noteInfo.count} {noteInfo.count === 1 ? 'voice' : 'voices'}
          </span>
        )}
      </div>
      {settings && (
        <Settings
          patch={patch}
          onControl={onControl}
          onVisualChange={onVisualChange}
          close={() => {
            setSettings(false);
            settingsButton.current?.focus({ preventScroll: true });
          }}
        />
      )}
    </section>
  );
}
