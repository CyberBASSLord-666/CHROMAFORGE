import { useEffect, useRef, useState } from 'react';
import { AudioLines } from 'lucide-react';
import { readTimelineAudio } from '../timeline/assets';
import type { TimelineAsset } from '../timeline/model';
import type { Bars, Phrase } from '../loop/phrase';
import type { Transcription } from './transcribe';
import type { MelodyReply } from './transcriptionWorker';
import './transcription.css';

interface Props {
  bpm: number;
  onPrepared: (phrase: Phrase, sourceName: string) => void;
  onReset?: () => void;
  timelineAssets?: TimelineAsset[];
  onPanic?: (handler: () => void) => () => void;
}
const pitchName = (n: number) =>
  ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'][n % 12] +
  (Math.floor(n / 12) - 1);
export function MelodyTranscription(props: Props) {
  const latest = useRef(props);
  latest.current = props;
  const [id, setId] = useState('file'),
    [file, setFile] = useState<File | null>(null),
    [start, setStart] = useState('0'),
    [bars, setBars] = useState<Bars>(2);
  const [progress, setProgress] = useState<number | null>(null),
    [error, setError] = useState(''),
    [result, setResult] = useState<Transcription | null>(null),
    [url, setUrl] = useState('');
  const job = useRef<Worker | null>(null),
    epoch = useRef(0),
    audio = useRef<HTMLAudioElement | null>(null),
    sourceURL = useRef('');
  const asset = props.timelineAssets?.find((a) => a.id === id);
  function stop() {
    epoch.current++;
    job.current?.terminate();
    job.current = null;
  }
  function clearPreview() {
    audio.current?.pause();
    if (sourceURL.current) {
      URL.revokeObjectURL(sourceURL.current);
      sourceURL.current = '';
    }
  }
  function reset() {
    stop();
    clearPreview();
    setUrl('');
    setResult(null);
    setProgress(null);
    setError('');
    latest.current.onReset?.();
  }
  useEffect(() => {
    reset();
    return () => {
      stop();
      clearPreview();
    };
  }, [props.bpm]);
  useEffect(() => props.onPanic?.(() => audio.current?.pause()), [props.onPanic]);
  async function analyze() {
    reset();
    const token = epoch.current,
      at = Number(start);
    if (!Number.isFinite(at) || at < 0) {
      setError('Enter an excerpt start of zero or later.');
      return;
    }
    setProgress(0);
    try {
      const blob = id === 'file' ? file : asset ? await readTimelineAudio(asset.id) : null;
      if (token !== epoch.current) return;
      if (!blob) throw Error('Choose a melody WAV or a project take.');
      const name = (id === 'file' ? file!.name : asset!.name).replace(/\.wav$/i, '');
      const worker = new Worker(new URL('./transcriptionWorker.ts', import.meta.url), {
        type: 'module',
      });
      job.current = worker;
      const fail = (message: string) => {
        if (token !== epoch.current) return;
        stop();
        setProgress(null);
        setError(message);
      };
      worker.onerror = (e) => {
        e.preventDefault();
        fail(
          'The audio analysis worker could not run. Open CHROMAFORGE in a standalone browser and try again.',
        );
      };
      worker.onmessageerror = () => fail('The browser could not read the transcription result.');
      worker.onmessage = ({ data }: MessageEvent<MelodyReply>) => {
        if (token !== epoch.current) return;
        if (data.type === 'error') {
          fail(data.message);
          return;
        }
        if (data.type === 'progress') {
          setProgress(data.value);
          return;
        }
        stop();
        setProgress(null);
        setResult(data.value);
        sourceURL.current = URL.createObjectURL(data.preview);
        setUrl(sourceURL.current);
        latest.current.onPrepared(data.value.phrase, name + ' melody');
      };
      worker.postMessage({ blob, bpm: props.bpm, bars, start: at });
    } catch (e) {
      if (token === epoch.current) {
        stop();
        setProgress(null);
        setError(e instanceof Error ? e.message : String(e));
      }
    }
  }
  return (
    <section className="melody-transcription" aria-label="Monophonic melody transcription">
      <p>
        Extract one melody line from a clean vocal, bass or lead recording. Chords, drums and full
        mixes are unsuitable. Notes keep their measured timing and rests.
      </p>
      <div className="cs-fields">
        {!!props.timelineAssets?.length && (
          <label>
            Transcription source
            <select
              value={id}
              onChange={(e) => {
                reset();
                setId(e.target.value);
              }}
            >
              <option value="file">Local WAV file</option>
              {props.timelineAssets.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {id === 'file' && (
          <label>
            Melody WAV file
            <input
              type="file"
              accept=".wav,audio/wav,audio/x-wav"
              onChange={(e) => {
                reset();
                setFile(e.target.files?.[0] ?? null);
              }}
            />
          </label>
        )}
        <label>
          Excerpt start (seconds)
          <input
            type="number"
            min="0"
            step=".01"
            value={start}
            onChange={(e) => {
              reset();
              setStart(e.target.value);
            }}
          />
        </label>
        <label>
          Transcription length
          <select
            value={bars}
            onChange={(e) => {
              reset();
              setBars(Number(e.target.value) as Bars);
            }}
          >
            {([1, 2, 4, 8] as const).map((n) => (
              <option value={n} key={n}>
                {n} {n === 1 ? 'bar' : 'bars'}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p>
        Up to {Math.round((bars * 4 * 6000) / props.bpm) / 100} seconds at {props.bpm} BPM · C2–A6 ·
        16/24/32-bit PCM or 32-bit float WAV.
      </p>
      {progress === null ? (
        <button
          type="button"
          disabled={id === 'file' ? !file : !asset}
          onClick={() => void analyze()}
        >
          <AudioLines size={14} />
          Transcribe melody
        </button>
      ) : (
        <div className="melody-progress">
          <progress aria-label="Transcription progress" max={1} value={progress} />
          <button
            type="button"
            onClick={() => {
              reset();
              setError('Transcription canceled.');
            }}
          >
            Cancel transcription
          </button>
        </div>
      )}
      {error && <p role="status">{error}</p>}
      {result && (
        <div className="melody-result">
          <strong>Transcription preview</strong>
          <p>
            {result.notes.length} notes · {pitchName(Math.min(...result.notes.map((n) => n.note)))}–
            {pitchName(Math.max(...result.notes.map((n) => n.note)))} ·{' '}
            {Math.round(result.confidence * 100)}% pitch stability
          </p>
          <audio
            ref={audio}
            controls
            preload="metadata"
            aria-label="Audition transcribed melody"
            src={url}
          />
          <p>
            Listen to the inferred notes, then load them into the phrase editor to adjust timing and
            velocity.
          </p>
        </div>
      )}
    </section>
  );
}
