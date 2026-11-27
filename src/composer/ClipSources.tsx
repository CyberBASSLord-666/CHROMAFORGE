import { lazy, Suspense, useId, useRef, useState } from 'react';
import { reportLearnAction } from '../learn/model';
import { ChevronDown, Music2 } from 'lucide-react';
import type { Phrase, Bars } from '../loop/phrase';
import type { TimelineAsset } from '../timeline/model';
import { CHANGES, compose, defaultPattern, SCALES, STYLES, type PatternOptions } from './pattern';
import {
  MAX_MIDI_FILE,
  readMidi,
  importMidiWindow,
  suggestedLength,
  type MidiSong,
} from './midiImport';
import './sources.css';

const MelodyTranscription = lazy(() =>
  import('./MelodyTranscription').then((m) => ({ default: m.MelodyTranscription })),
);
interface Props {
  bpm: number;
  hasPhrase: boolean;
  blocked: boolean;
  onApply: (phrase: Phrase) => void;
  onImportSong: () => void;
  onPanic: (handler: () => void) => () => void;
  timelineAssets: TimelineAsset[];
  notify: (s: string) => void;
}
const PITCHES = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
export function ClipSources({
  bpm,
  hasPhrase,
  blocked,
  onApply,
  onImportSong,
  notify,
  timelineAssets,
  onPanic,
}: Props) {
  const [tab, setTab] = useState<'compose' | 'file' | 'melody'>('compose'),
    [options, setOptions] = useState(defaultPattern);
  const [selection, setSelection] = useState<{ song: MidiSong; name: string } | null>(null),
    [start, setStart] = useState(1),
    [length, setLength] = useState<Bars>(4);
  const [preview, setPreview] = useState<{ phrase: Phrase; name: string } | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const serial = useRef(0),
    id = useId();
  const set = <K extends keyof PatternOptions>(k: K, v: PatternOptions[K]) => {
    setOptions((prev) => ({ ...prev, [k]: v }));
    setPreview(null);
  };
  const choose = (value: 'compose' | 'file' | 'melody') => {
    setTab(value);
    setError('');
    setPreview(null);
  };
  async function open(f?: File) {
    if (!f) return;
    const sequence = ++serial.current;
    setBusy(true);
    setError('');
    setPreview(null);
    setSelection(null);
    try {
      if (f.size > MAX_MIDI_FILE) throw Error('Choose a MIDI file smaller than 4 MiB.');
      const song = readMidi(new Uint8Array(await f.arrayBuffer()));
      if (sequence === serial.current) {
        setSelection({ song, name: f.name });
        setLength(suggestedLength(song));
        setStart(1);
      }
    } catch (e) {
      if (sequence === serial.current) setError((e as Error).message);
    } finally {
      if (sequence === serial.current) setBusy(false);
    }
  }
  function prepare() {
    setError('');
    try {
      const phrase =
        tab === 'compose'
          ? compose(options, bpm)
          : selection && importMidiWindow(selection.song, start, length);
      if (!phrase) throw Error('Choose a MIDI file first.');
      setPreview({ phrase, name: tab === 'compose' ? options.style : selection!.name });
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function apply() {
    if (!preview || blocked) return;
    try {
      onApply(preview.phrase);
      if (tab === 'compose') reportLearnAction('pattern-loaded');
      notify(preview.name + ' loaded into Phrase looper.');
      setPreview(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <details className="rack clip-sources" id="clip-sources">
      <summary>
        <Music2 size={18} />
        <h3>Pattern maker &amp; MIDI import</h3>
        <ChevronDown size={16} />
      </summary>
      <div className="clip-sources-body">
        <div className="cs-tabs" aria-label="Phrase source">
          <button aria-pressed={tab === 'compose'} onClick={() => choose('compose')}>
            Build a pattern
          </button>
          <button aria-pressed={tab === 'file'} onClick={() => choose('file')}>
            Import MIDI
          </button>
          <button aria-pressed={tab === 'melody'} onClick={() => choose('melody')}>
            Audio to MIDI
          </button>
        </div>
        {tab === 'melody' ? (
          <Suspense fallback={<p role="status">Opening melody transcription…</p>}>
            <MelodyTranscription
              bpm={bpm}
              timelineAssets={timelineAssets}
              onPanic={onPanic}
              onReset={() => setPreview(null)}
              onPrepared={(phrase, name) => setPreview({ phrase, name })}
            />
          </Suspense>
        ) : tab === 'compose' ? (
          <>
            <p>
              Pick a key and rhythm. The pattern opens as individual notes you can edit or play with
              any preset.
            </p>
            <div className="cs-fields">
              <label>
                Pattern
                <select
                  value={options.style}
                  onChange={(e) => set('style', e.target.value as PatternOptions['style'])}
                >
                  {STYLES.map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </label>
              <label>
                Key
                <select value={options.root} onChange={(e) => set('root', +e.target.value)}>
                  {PITCHES.map((n, i) => (
                    <option key={n} value={i}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Scale
                <select
                  value={options.scale}
                  onChange={(e) => set('scale', e.target.value as PatternOptions['scale'])}
                >
                  {Object.keys(SCALES).map((n) => (
                    <option key={n}>{n}</option>
                  ))}
                </select>
              </label>
              <label>
                Chord progression
                <select
                  value={options.changes}
                  onChange={(e) => set('changes', e.target.value as PatternOptions['changes'])}
                >
                  {Object.keys(CHANGES).map((n) => (
                    <option key={n}>{n}</option>
                  ))}
                </select>
              </label>
              <label>
                Pattern length
                <select value={options.bars} onChange={(e) => set('bars', +e.target.value as Bars)}>
                  {[1, 2, 4, 8].map((n) => (
                    <option key={n} value={n}>
                      {n} {n === 1 ? 'bar' : 'bars'}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Note length · {Math.round(options.gate * 100)}%
                <input
                  type="range"
                  min=".15"
                  max="1"
                  step=".01"
                  value={options.gate}
                  onChange={(e) => set('gate', +e.target.value)}
                />
              </label>
              {(options.style.includes('arpeggio') || options.style === 'Offbeat stabs') && (
                <label>
                  Swing · {Math.round((0.5 + options.swing) * 100)}%
                  <input
                    type="range"
                    min="0"
                    max=".24"
                    step=".01"
                    value={options.swing}
                    onChange={(e) => set('swing', +e.target.value)}
                  />
                </label>
              )}
              <label className="cs-check">
                <input
                  type="checkbox"
                  checked={options.seventh}
                  onChange={(e) => set('seventh', e.target.checked)}
                />
                Add chord sevenths
              </label>
            </div>
          </>
        ) : (
          <>
            <p>
              Bring in a type 0 or 1 MIDI file, then choose up to eight bars. Tracks become phrase
              layers played by your current sound.
            </p>
            <button type="button" onClick={onImportSong}>
              Import a whole song in Studio
            </button>
            <label htmlFor={id}>MIDI file</label>
            <input
              id={id}
              type="file"
              accept=".mid,.midi,audio/midi"
              onChange={(e) => {
                void open(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            {selection && (
              <>
                <p>
                  {selection.name} · {selection.song.parts.length} musical tracks ·{' '}
                  {Math.max(1, Math.ceil(selection.song.beats / 4))} bars on a 4/4 grid
                </p>
                {(selection.song.varyingMeter || selection.song.tempos.length > 1) && (
                  <p>
                    Notes keep their beat positions. This loop uses a fixed 4/4 grid and the tempo
                    at the start of the selection.
                  </p>
                )}
                <div className="cs-fields">
                  <label>
                    Starting bar
                    <input
                      type="number"
                      min="1"
                      max={Math.max(1, Math.ceil(selection.song.beats / 4))}
                      value={start}
                      onChange={(e) => {
                        setStart(e.target.valueAsNumber || 1);
                        setPreview(null);
                      }}
                    />
                  </label>
                  <label>
                    Import length
                    <select
                      value={length}
                      onChange={(e) => {
                        setLength(+e.target.value as Bars);
                        setPreview(null);
                      }}
                    >
                      {[1, 2, 4, 8].map((n) => (
                        <option key={n} value={n}>
                          {n} {n === 1 ? 'bar' : 'bars'}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </>
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
        {blocked && <p>Stop the phrase transport before changing the clip.</p>}
        {!preview && tab === 'melody' ? null : !preview ? (
          <button disabled={blocked || busy || (tab === 'file' && !selection)} onClick={prepare}>
            {busy ? 'Reading MIDI…' : tab === 'compose' ? 'Prepare pattern' : 'Prepare MIDI clip'}
          </button>
        ) : (
          <div className="cs-preview">
            <p>
              {preview.name} · {preview.phrase.bars} {preview.phrase.bars === 1 ? 'bar' : 'bars'} ·{' '}
              {preview.phrase.bpm} BPM ·{' '}
              {preview.phrase.layers.reduce(
                (n, l) => n + l.events.filter((e) => e.event.type === 'noteOn').length,
                0,
              )}{' '}
              notes. {hasPhrase ? 'Loading will replace the phrase currently in the looper.' : ''}
            </p>
            <button disabled={blocked} onClick={apply}>
              {hasPhrase ? 'Replace current phrase' : 'Load into looper'}
            </button>
            <button onClick={() => setPreview(null)}>Cancel</button>
          </div>
        )}
      </div>
    </details>
  );
}
