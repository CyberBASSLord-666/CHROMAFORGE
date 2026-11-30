import type { MidiManager } from '../midi/manager';
import { defaultGrains, type GrainSettings } from './granular';
import { SlicePads } from './SlicePads';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Mic, Square, X } from 'lucide-react';
import { reportLearnAction } from '../learn/model';
import type { SampleClip, StudioAsset } from './model';
import type { StudioPlayback } from './playback';
import { captureMicrophone } from './microphone';

export function PeakMeter({
  playback,
  id,
  name,
}: {
  playback: StudioPlayback;
  id: string;
  name: string;
}) {
  const level = useSyncExternalStore(
    playback.subscribe,
    () => Math.round((playback.getSnapshot().meters?.[id] ?? 0) * 20) / 20,
  );
  return (
    <meter
      min="0"
      max="1"
      high={0.86}
      optimum={0.55}
      value={level}
      aria-label={name + ' output peak'}
      title={Math.round(level * 100) + '% peak'}
    />
  );
}
export function MicrophoneTake({
  importFile,
  disabled,
  notify,
}: {
  importFile: (file: File) => Promise<void>;
  disabled: boolean;
  notify: (m: string) => void;
}) {
  const [state, setState] = useState<
    'idle' | 'requesting' | 'recording' | 'finishing'
  >('idle');
  const abort = useRef<AbortController | null>(null),
    stop = useRef<null | (() => void)>(null);
  useEffect(() => () => abort.current?.abort(), []);
  const cancel = () => {
    abort.current?.abort();
    abort.current = null;
    setState('idle');
  };
  async function begin() {
    if (abort.current) return;
    const task = new AbortController();
    abort.current = task;
    setState('requesting');
    try {
      const file = await captureMicrophone(task.signal, (finish) => {
        stop.current = finish;
        setState('recording');
      });
      if (task.signal.aborted) return;
      setState('finishing');
      await importFile(file);
    } catch (e) {
      if (!task.signal.aborted)
        notify(e instanceof Error ? e.message : String(e));
    } finally {
      if (abort.current === task && !task.signal.aborted) {
        abort.current = null;
        stop.current = null;
        setState('idle');
      }
    }
  }
  return (
    <div className="studio-mic">
      <div className="studio-actions">
        {state === 'idle' ? (
          <button disabled={disabled} onClick={() => void begin()}>
            <Mic size={14} />
            Record microphone
          </button>
        ) : (
          <>
            {state === 'recording' && (
              <button
                className="mic-finish"
                onClick={() => {
                  setState('finishing');
                  stop.current?.();
                }}
              >
                <Square size={12} />
                Stop + use take
              </button>
            )}
            {state !== 'finishing' && (
              <button onClick={cancel}>
                <X size={14} />
                Cancel mic take
              </button>
            )}
          </>
        )}
      </div>
      <small role="status">
        {state === 'requesting'
          ? 'Waiting for microphone permission…'
          : state === 'recording'
            ? 'Recording dry microphone · 15 seconds maximum'
            : state === 'finishing'
              ? 'Preparing sample…'
              : 'Dry mono capture · monitoring off'}
      </small>
    </div>
  );
}
function NumberEdit({
  label,
  value,
  min,
  max,
  step = 1,
  commit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  commit: (n: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  function submit() {
    const n = Number(draft);
    if (!draft.trim() || !Number.isFinite(n)) {
      setDraft(String(value));
      return;
    }
    const v = Math.max(min, Math.min(max, Math.round(n / step) * step));
    setDraft(String(v));
    if (v !== value) commit(v);
  }
  return (
    <label>
      {label}
      <input
        aria-label={label}
        type="number"
        min={min}
        max={max}
        step={step}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={submit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
    </label>
  );
}
export function SampleEditor({
  midi,
  trackId,
  clip,
  asset,
  playback,
  change,
}: {
  midi?: MidiManager;
  trackId: string;
  clip: SampleClip;
  asset: StudioAsset;
  playback: StudioPlayback;
  change: (c: SampleClip) => void;
}) {
  const [wave, setWave] = useState<{
      peaks: number[];
      duration: number;
    } | null>(null),
    [error, setError] = useState(''),
    [preview, setPreview] = useState<'idle' | 'starting' | 'playing'>('idle');
  const previewRequest = useRef(0);
  const stopPreview = () => {
    previewRequest.current++;
    playback.stopSampleAudition();
    setPreview('idle');
  };
  async function audition() {
    stopPreview();
    const request = previewRequest.current;
    setError('');
    setPreview('starting');
    try {
      const source = await playback.auditionSamplePad(trackId, clip, asset, undefined, .9);
      if (request !== previewRequest.current) return;
      setPreview(source ? 'playing' : 'idle');
      source?.addEventListener('ended', () => {
        if (request === previewRequest.current) setPreview('idle');
      }, { once: true });
    } catch (e) {
      if (request !== previewRequest.current) return;
      setError(e instanceof Error ? e.message : 'Could not audition the sample.');
      setPreview('idle');
    }
  }
  useEffect(() => {
    let active = true;
    setWave(null);
    setError('');
    playback.samplePeaks(asset, 180).then(
      (v) => {
        if (active) setWave(v);
      },
      (e) => {
        if (active) setError(e instanceof Error ? e.message : String(e));
      },
    );
    return () => {
      active = false;
    };
  }, [asset, playback]);
  useEffect(() => () => { previewRequest.current++; }, []);
  const start = clip.trimStart ?? 0,
    end = clip.trimEnd ?? 1,
    rev = clip.reverse ?? false;
  const edit = (v: Partial<SampleClip>) => {
    change({ ...clip, ...v });
    reportLearnAction('sample-edited');
  };
  const grains = clip.granular ?? defaultGrains;
  const editGrains = (part: Partial<GrainSettings>) => edit({ granular: { ...grains, ...part } });
  const wavePath = wave?.peaks
    .map((v, i) => 'M' + (i + 0.5) + ' ' + (25 - 23 * v) + 'v' + 46 * v)
    .join(' ');
  return (
    <section className="sample-editor" aria-label="Sample editor">
      <h4>Sample editor</h4>
      <svg
        role="img"
        aria-label={
          'Source waveform · ' +
          Math.round(start * 100) +
          '% to ' +
          Math.round(end * 100) +
          '%' +
          (rev ? ' · reversed' : '')
        }
        viewBox="0 0 180 50"
        preserveAspectRatio="none"
      >
        <rect width="180" height="50" fill="#121417" />
        <rect
          x={start * 180}
          width={(end - start) * 180}
          height="50"
          fill="#322c42"
        />
        <path d="M0 25h180" stroke="#71667e" strokeWidth=".3" />
        <path d={wavePath} stroke="#cdb6ed" strokeWidth=".85" />
        {clip.slices?.starts.slice(1).map((pos, i) => {
          const x = (start + (end - start) * pos) * 180;
          return (
            <g key={i}>
              <path d={'M' + x + ' 0v50'} stroke="#eed38a" strokeWidth=".65" />
              <text x={x + 1} y="8" fill="#f8ebcb" fontSize="6">
                {i + 2}
              </text>
            </g>
          );
        })}
        {[start, end].map((p, i) => (
          <path
            key={i}
            d={'M' + p * 180 + ' 0v50'}
            stroke="#e8d6ff"
            strokeWidth="1.5"
          />
        ))}
      </svg>
      {error ? (
        <p role="alert">{error}</p>
      ) : (
        <small>
          {wave
            ? ((end - start) * wave.duration).toFixed(2) +
              ' s selected of ' +
              wave.duration.toFixed(2) +
              ' s'
            : 'Reading waveform…'}{' '}
          · {rev ? 'Reverse' : 'Forward'}
        </small>
      )}
      <div className="sample-inputs">
        <NumberEdit
          label="Trim start (%)"
          value={Number((start * 100).toFixed(2))}
          min={0}
          max={Number((end * 100 - 0.01).toFixed(2))}
          step={0.01}
          commit={(n) => edit({ trimStart: n / 100 })}
        />
        <NumberEdit
          label="Trim end (%)"
          value={Number((end * 100).toFixed(2))}
          min={Number((start * 100 + 0.01).toFixed(2))}
          max={100}
          step={0.01}
          commit={(n) => edit({ trimEnd: n / 100 })}
        />
        <NumberEdit
          label="Clip gain (%)"
          value={Math.round((clip.gain ?? 1) * 100)}
          min={0}
          max={200}
          commit={(n) => edit({ gain: n / 100 })}
        />
        <NumberEdit
          label="Transpose (semitones)"
          value={clip.transpose ?? 0}
          min={-24}
          max={24}
          commit={(n) => edit({ transpose: n })}
        />
      </div>
      <button aria-pressed={rev} onClick={() => edit({ reverse: !rev })}>
        Reverse sample
      </button>
      <details className="sample-grains" onToggle={(e) => {
        if (!e.currentTarget.open && preview !== 'idle') stopPreview();
      }}>
        <summary>Granular playback</summary>
        <p>Hold a small part of the sample as a texture. Position chooses the centre within each slice. Spray scatters the grains around it. Grain pitch leaves the clip length intact.</p>
        <button type="button" aria-pressed={clip.granular?.enabled ?? false}
          onClick={() => editGrains({ enabled: !clip.granular?.enabled })}>Granular mode</button>
        <fieldset disabled={!clip.granular?.enabled} className="sample-inputs">
          <NumberEdit label="Grain size (ms)" value={grains.sizeMs} min={12} max={180} commit={(sizeMs) => editGrains({sizeMs})} />
          <label>Grain overlap
            <select value={grains.overlap} onChange={(e) => editGrains({overlap: Number(e.target.value) as 2 | 4})}>
              <option value={2}>2 grains</option><option value={4}>4 grains</option>
            </select>
          </label>
          <NumberEdit label="Grain position (%)" value={Math.round(grains.position * 100)} min={0} max={100} commit={(n) => editGrains({position:n / 100})} />
          <NumberEdit label="Grain spray (%)" value={Math.round(grains.spray * 100)} min={0} max={100} commit={(n) => editGrains({spray:n / 100})} />
          <NumberEdit label="Grain pitch (semitones)" value={grains.pitch} min={-24} max={24} step={.1} commit={(pitch) => editGrains({pitch})} />
        </fieldset>
        <div className="studio-actions">
          <button type="button" onClick={() => void audition()} disabled={preview === 'starting'}>Audition sample</button>
          <button type="button" disabled={preview === 'idle'} onClick={stopPreview}>Stop sample preview</button>
          <span role="status">{preview === 'starting' ? 'Preparing sample…' : preview === 'playing' ? 'Playing sample' : ''}</span>
        </div>
      </details>
      <SlicePads
        clip={clip}
        asset={asset}
        trackId={trackId}
        change={change}
        playback={playback}
        midi={midi}
      />
    </section>
  );
}
