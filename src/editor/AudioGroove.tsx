import { useEffect, useRef, useState } from 'react';
import type { Attack } from '../loop/audioGroove';

export function AudioGroove({
  bpm,
  disabled,
  extract,
}: {
  bpm: number;
  disabled: boolean;
  extract: (name: string, notes: { start: number; velocity: number }[]) => void;
}) {
  const [tempo, setTempo] = useState(bpm),
    [align, setAlign] = useState(true);
  const [file, setFile] = useState<File>(),
    [status, setStatus] = useState(''),
    [busy, setBusy] = useState(false);
  const worker = useRef<Worker | null>(null);
  const current = useRef({ disabled, extract });
  current.current = { disabled, extract };
  useEffect(() => () => worker.current?.terminate(), []);
  function analyze() {
    if (!file || worker.current || disabled) return;
    let job: Worker;
    try {
      job = new Worker(new URL('../loop/audioGroove.worker.ts', import.meta.url), {
        type: 'module',
      });
    } catch {
      setStatus('This browser could not start audio analysis.');
      return;
    }
    worker.current = job;
    setBusy(true);
    setStatus('Reading the drum attacks…');
    function finish() {
      job.terminate();
      worker.current = null;
      setBusy(false);
    }
    job.onerror = () => {
      finish();
      setStatus('Audio analysis stopped. Try a shorter PCM WAV.');
    };
    job.onmessage = (event: MessageEvent<{ attacks?: Attack[]; error?: string }>) => {
      finish();
      try {
        if (current.current.disabled)
          throw Error('The groove pool changed. Try the extraction again.');
        const attacks = event.data.attacks;
        if (!attacks?.length) throw Error(event.data.error || 'No attacks found.');
        const offset = align ? attacks[0].second : 0;
        current.current.extract(
          file.name.replace(/\.wav$/i, '').slice(0, 80) || 'Audio groove',
          attacks.map((a) => ({ start: ((a.second - offset) * tempo) / 60, velocity: a.level })),
        );
        setStatus('Extracted timing and accents from ' + attacks.length + ' attacks.');
      } catch (e) {
        setStatus(e instanceof Error ? e.message : 'Could not extract the groove.');
      }
    };
    job.postMessage(file);
  }
  return (
    <details>
      <summary>Extract a groove from a drum WAV</summary>
      <p>
        Use a drum loop with clear attacks. Enter its original tempo, then choose the grid division
        and groove cycle above. Loud hits become stronger accents.
      </p>
      <fieldset disabled={disabled || busy}>
        <legend>Audio groove source</legend>
        <div className="pe-groove-fields">
          <label>
            Drum loop WAV
            <input
              type="file"
              accept=".wav"
              onChange={(e) => {
                setFile(e.target.files?.[0]);
                setStatus('');
              }}
            />
          </label>
          <label>
            Recording tempo (BPM)
            <input
              type="number"
              min={20}
              max={400}
              value={tempo || ''}
              onChange={(e) => setTempo(Number(e.target.value))}
            />
          </label>
          <label>
            Beat zero
            <select
              value={align ? 'attack' : 'file'}
              onChange={(e) => setAlign(e.target.value === 'attack')}
            >
              <option value="attack">First detected attack</option>
              <option value="file">Beginning of file</option>
            </select>
          </label>
        </div>
        <button disabled={!file || tempo < 20 || tempo > 400} type="button" onClick={analyze}>
          Extract audio groove
        </button>
      </fieldset>
      {busy && (
        <button
          onClick={() => {
            worker.current?.terminate();
            worker.current = null;
            setBusy(false);
            setStatus('Analysis cancelled.');
          }}
        >
          Cancel audio analysis
        </button>
      )}
      <p role="status">{status}</p>
    </details>
  );
}
