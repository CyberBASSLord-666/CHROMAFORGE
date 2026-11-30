import { useLayoutEffect, useRef, useState } from 'react';
import { reportLearnAction } from '../learn/model';
import { persistAudioBatch, readTimelineAudio, type PreparedAudio } from './assets';
import {
  installProcessedTake,
  processNames,
  selectedSourceFrames,
  type SampleProcess,
} from './processTake';
import { TIMELINE_LIMITS, type TimelineState, type TimelineTake } from './model';

interface Props {
  timeline: TimelineState;
  trackId: string;
  take: TimelineTake;
  firstBeat: string;
  lastBeat: string;
  onChange: (state: TimelineState) => void;
  notify: (message: string) => void;
}
function prepare(
  source: Blob,
  first: number,
  last: number,
  operation: SampleProcess,
  target: number,
  name: string,
  signal: AbortSignal,
) {
  return new Promise<PreparedAudio>((resolve, reject) => {
    signal.throwIfAborted();
    const worker = new Worker(new URL('./processTake.worker.ts', import.meta.url), {
      type: 'module',
    });
    const stop = () => {
      worker.terminate();
      signal.removeEventListener('abort', cancel);
    };
    const cancel = () => {
      stop();
      reject(signal.reason);
    };
    signal.addEventListener('abort', cancel, { once: true });
    worker.onmessage = ({ data }) => {
      stop();
      data.audio ? resolve(data.audio) : reject(Error(data.error));
    };
    worker.onerror = () => {
      stop();
      reject(Error('The audio processing worker could not finish.'));
    };
    worker.postMessage({ source, first, last, operation, target, name });
  });
}
export function ProcessTakePanel({
  timeline,
  trackId,
  take,
  firstBeat,
  lastBeat,
  onChange,
  notify,
}: Props) {
  const [choice, choose] = useState<SampleProcess>('reverse'),
    [db, setDb] = useState('-1'),
    [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    setBusy(false);
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [timeline, trackId, take, firstBeat, lastBeat]);
  const asset = timeline.assets.find((a) => a.id === take.assetId)!;
  const operation = choice === 'swap' && asset.channels !== 2 ? 'reverse' : choice;
  async function apply() {
    if (request.current) return;
    const job = new AbortController();
    request.current = job;
    setBusy(true);
    try {
      if (
        (timeline.tracks.find((t) => t.id === trackId)?.takes.length ?? 0) >=
        TIMELINE_LIMITS.takesPerTrack
      )
        throw Error('This track has no room for an alternate take. Choose a different track.');
      const [first, last] = selectedSourceFrames(asset, take, firstBeat, lastBeat);
      const name = take.name.slice(0, 68) + ' · ' + processNames[operation];
      const source = await readTimelineAudio(asset.id);
      const audio = await prepare(
        source,
        first,
        last,
        operation,
        db.trim() ? Number(db) : NaN,
        name,
        job.signal,
      );
      job.signal.throwIfAborted();
      const next = installProcessedTake(timeline, trackId, take, audio.ref, name);
      if (next === timeline) {
        notify('The selected audio already matches that process.');
        return;
      }
      await persistAudioBatch([audio], false, job.signal);
      job.signal.throwIfAborted();
      onChange(next);
      reportLearnAction('take-processed');
      notify(processNames[operation] + ' applied. The original is in the take lanes.');
    } catch (e) {
      if (!job.signal.aborted) notify(e instanceof Error ? e.message : String(e));
    } finally {
      if (request.current === job) {
        request.current = null;
        setBusy(false);
      }
    }
  }
  return (
    <details className="tl-details">
      <summary>Process selected audio</summary>
      <p>
        Choose a range inside the take. Processing replaces those frames in a copy and keeps the
        original as an alternate take.
      </p>
      <label>
        Audio process{' '}
        <select
          aria-label="Audio process"
          value={operation}
          disabled={busy}
          onChange={(e) => choose(e.target.value as SampleProcess)}
        >
          {(Object.keys(processNames) as SampleProcess[])
            .filter((k) => k !== 'swap' || asset.channels === 2)
            .map((k) => (
              <option key={k} value={k}>
                {processNames[k]}
              </option>
            ))}
        </select>
      </label>
      {operation === 'normalize' && (
        <label>
          Target peak (dBFS){' '}
          <input
            type="number"
            min="-48"
            max="0"
            step="0.1"
            value={db}
            disabled={busy}
            onChange={(e) => setDb(e.target.value)}
          />
        </label>
      )}
      <button type="button" disabled={busy} onClick={() => void apply()}>
        {busy ? 'Processing audio…' : 'Apply to a copy'}
      </button>
      {busy && (
        <button type="button" onClick={() => request.current?.abort()}>
          Cancel processing
        </button>
      )}
    </details>
  );
}
