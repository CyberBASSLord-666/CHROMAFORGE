import { useEffect, useId, useMemo, useRef, useSyncExternalStore } from 'react';
import { type Bars, type Grid, noteSpans } from './phrase';
import { PhraseLooper } from './PhraseLooper';
import { Download } from 'lucide-react';
import { reportLearnAction } from '../learn/model';
import { download } from '../ui/Sessions';
import { encodeMidiFile } from './midiFile';
import './loop.css';

const STATUS = {
  stopped: 'Stopped',
  playing: 'Playing',
  'count-in': 'Count-in',
  armed: 'Armed for next bar cycle',
  recording: 'Recording',
  overdubbing: 'Overdubbing',
} as const;

function LoopIcon({
  name,
}: {
  name: 'phrase' | 'stop' | 'play' | 'undo' | 'clear' | 'plus' | 'rec';
}) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      stroke="currentColor"
      fill="none"
      strokeWidth="1.7"
      aria-hidden="true"
    >
      {name === 'phrase' ? (
        <>
          <path d="M3 8v8m4-12v16m5-14v12m5-16v20m4-14v8" />
        </>
      ) : name === 'stop' ? (
        <rect x="6" y="6" width="12" height="12" rx="1" fill="currentColor" stroke="none" />
      ) : name === 'play' ? (
        <path d="M7 4.5v15L20 12z" fill="currentColor" stroke="none" />
      ) : name === 'rec' ? (
        <circle cx="12" cy="12" r="6.5" fill="currentColor" stroke="none" />
      ) : name === 'undo' ? (
        <path d="M8 4 3 9l5 5M4 9h10a6 6 0 0 1 0 12" />
      ) : name === 'clear' ? (
        <>
          <path d="M4 7h16m-13 0 1 13h8l1-13m-8-3h6" />
        </>
      ) : (
        <path d="M12 4v16M4 12h16" />
      )}
    </svg>
  );
}

export function LoopPanel({
  looper,
  startAudio,
  notify,
  bendRange = 2,
}: {
  looper: PhraseLooper;
  startAudio: () => Promise<unknown>;
  notify?: (message: string) => void;
  bendRange?: number;
}) {
  const state = useSyncExternalStore(looper.subscribe, looper.getSnapshot);
  const { phrase, mode, pending } = state;
  const canvas = useRef<HTMLCanvasElement>(null),
    cursor = useRef<HTMLDivElement>(null);
  const position = useRef<HTMLSpanElement>(null);
  const title = useId();
  const notes = useMemo(
    () =>
      [...phrase.layers, ...(pending ? [pending] : [])].flatMap((layer, index) =>
        noteSpans(layer.events).map((n) => ({ ...n, index })),
      ),
    [phrase.layers, pending],
  );
  const populated = !!phrase.layers.length;
  const taking =
    mode === 'recording' || mode === 'overdubbing' || mode === 'armed' || mode === 'count-in';
  const running = mode !== 'stopped';
  useEffect(() => {
    const plot = canvas.current;
    if (!plot) return;
    const draw = () => {
      const { width, height } = plot.getBoundingClientRect();
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      plot.width = Math.max(1, Math.round(width * ratio));
      plot.height = Math.max(1, Math.round(height * ratio));
      const ctx = plot.getContext('2d');
      if (!ctx) return;
      ctx.scale(ratio, ratio);
      const beats = phrase.bars * 4;
      for (let beat = 0; beat < beats; beat++) {
        ctx.fillStyle = beat % 4 ? '#232934' : '#414658';
        ctx.fillRect(Math.round((beat / beats) * width), 0, 1, height);
      }
      for (let y = 12; y < height; y += 12) {
        ctx.fillStyle = '#20232e';
        ctx.fillRect(0, y, width, 1);
      }
      let low = 60,
        high = 72;
      for (const n of notes) {
        low = Math.min(n.note - 1, low);
        high = Math.max(n.note + 1, high);
      }
      for (const { beat, end, note, velocity, index } of notes) {
        const y = 2 + ((high - note) / (high - low)) * (height - 8);
        ctx.fillStyle =
          'hsla(' + ((166 + index * 53) % 360) + ',75%,66%,' + (0.45 + velocity * 0.55) + ')';
        const x = (beat / beats) * width;
        ctx.fillRect(x, y, Math.max(2, (Math.min(beats, end) / beats) * width - x), 4);
        if (end > beats) ctx.fillRect(0, y, Math.min(width, ((end - beats) / beats) * width), 2);
      }
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(plot);
    return () => observer.disconnect();
  }, [notes, phrase.bars]);
  useEffect(() => {
    let id = 0;
    const update = () => {
      const { beat, beats, remaining } = looper.position();
      if (cursor.current) cursor.current.style.left = (beat / beats) * 100 + '%';
      if (position.current)
        position.current.textContent =
          mode === 'count-in' || mode === 'armed'
            ? 'In ' + remaining + (remaining === 1 ? ' beat' : ' beats')
            : String(1 + Math.floor(beat / 4)).padStart(2, '0') +
              ' · ' +
              (1 + Math.floor(beat % 4));
      if (running) id = requestAnimationFrame(update);
    };
    update();
    return () => cancelAnimationFrame(id);
  }, [looper, running, mode]);
  async function activate(action: () => void) {
    try {
      await startAudio();
      action();
    } catch (error) {
      notify?.(error instanceof Error ? error.message : 'Could not start audio.');
    }
  }
  function exportMidi() {
    try {
      const saved = looper.save();
      const midi = encodeMidiFile(saved, bendRange);
      download(
        new Blob([midi], { type: 'audio/midi' }),
        'Chromaforge-' +
          saved.bpm +
          'bpm-' +
          saved.bars +
          (saved.bars === 1 ? 'bar' : 'bars') +
          '.mid',
      );
      reportLearnAction('midi-exported');
      notify?.('MIDI phrase exported. Instrument automation is on channel 16.');
    } catch (error) {
      notify?.(error instanceof Error ? error.message : 'MIDI export failed.');
    }
  }
  const layerLabel = phrase.layers.length + (phrase.layers.length === 1 ? ' layer' : ' layers');
  return (
    <section className="cf-loop" aria-labelledby={title}>
      <header className="cf-loop-heading">
        <h2 id={title}>
          <LoopIcon name="phrase" />
          Phrase looper
        </h2>
        <div className={'cf-loop-state ' + (taking ? 'cf-loop-taking' : '')} role="status">
          <i />
          {STATUS[mode]}
        </div>
        <span className="cf-loop-position" ref={position} aria-hidden="true" />
      </header>
      <div
        className="cf-loop-ruler"
        style={{ gridTemplateColumns: 'repeat(' + phrase.bars + ',1fr)' }}
      >
        {Array.from({ length: phrase.bars }, (_, i) => (
          <span key={i}>{String(i + 1).padStart(2, '0')}</span>
        ))}
      </div>
      <div className="cf-loop-roll">
        <canvas
          ref={canvas}
          role="img"
          aria-label={
            'Phrase piano roll, ' +
            notes.length +
            (notes.length === 1 ? ' recorded note, ' : ' recorded notes, ') +
            layerLabel
          }
        />
        {!notes.length && (
          <span>
            {taking
              ? 'Listening for your performance…'
              : populated
                ? 'Controller automation'
                : 'Record a phrase to see your notes'}
          </span>
        )}
        <div ref={cursor} className="cf-loop-cursor" aria-hidden="true" />
      </div>
      <div className="cf-loop-controls">
        <div className="cf-loop-actions" aria-label="Phrase transport" role="group">
          <button
            className={'cf-loop-rec ' + (taking ? 'active' : '')}
            type="button"
            disabled={populated || running}
            title="Record one pass of the selected loop length"
            onClick={() => void activate(() => looper.record())}
          >
            <LoopIcon name="rec" />
            Record
          </button>
          <button
            type="button"
            disabled={!populated || running}
            aria-label="Play phrase"
            title="Play recorded phrase"
            onClick={() => void activate(() => looper.play())}
          >
            <LoopIcon name="play" />
          </button>
          <button
            type="button"
            disabled={!running}
            aria-label="Stop phrase"
            title="Stop phrase playback or finish this take"
            onClick={() => looper.stop()}
          >
            <LoopIcon name="stop" />
          </button>
          <button
            type="button"
            disabled={!populated || taking}
            onClick={() => void activate(() => looper.overdub())}
            title="Add a layer at the start of the next loop"
          >
            <LoopIcon name="plus" />
            Overdub
          </button>
          <button
            type="button"
            disabled={!state.canUndo || taking}
            aria-label="Undo last overdub"
            title="Undo last overdub"
            onClick={() => looper.undo()}
          >
            <LoopIcon name="undo" />
          </button>
          <button
            type="button"
            disabled={(!populated && !taking) || running}
            aria-label="Clear phrase"
            title="Clear recorded phrase"
            onClick={() => looper.clear()}
          >
            <LoopIcon name="clear" />
          </button>
          <button
            type="button"
            disabled={!populated || taking}
            onClick={exportMidi}
            title="Download one loop as MIDI, including its release tail. Instrument automation uses channel 16."
          >
            <Download size={14} aria-hidden="true" />
            Export MIDI
          </button>
        </div>
        <div className="cf-loop-options">
          <label
            title={
              populated
                ? 'Clear the phrase to choose another length'
                : 'Recording and playback length'
            }
          >
            Length
            <select
              aria-label="Loop length"
              value={phrase.bars}
              disabled={populated || running}
              onChange={(e) => looper.setBars(Number(e.target.value) as Bars)}
            >
              {[1, 2, 4, 8].map((n) => (
                <option key={n} value={n}>
                  {n + (n === 1 ? ' bar' : ' bars')}
                </option>
              ))}
            </select>
          </label>
          <label title="Quantize note starts and preserve played durations">
            Grid
            <select
              aria-label="Quantization"
              value={phrase.quantize}
              disabled={taking}
              onChange={(e) => looper.setQuantize(e.target.value as Grid)}
            >
              <option value="off">Off</option>
              <option>1/8</option>
              <option>1/16</option>
            </select>
          </label>
          <label title="Audible click on each beat">
            <input
              type="checkbox"
              checked={phrase.metronome}
              onChange={(e) => looper.setMetronome(e.target.checked)}
            />
            Click
          </label>
          <label title="Four audible beats before starting a stopped recording">
            <input
              type="checkbox"
              checked={phrase.countIn}
              onChange={(e) => looper.setCountIn(e.target.checked)}
            />
            Count-in
          </label>
        </div>
      </div>
      {state.message && (
        <p role="status" className="cf-loop-feedback">
          {state.message}
        </p>
      )}
    </section>
  );
}
