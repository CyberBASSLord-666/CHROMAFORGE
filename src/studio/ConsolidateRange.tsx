import { useEffect, useRef, useState } from 'react';
import { readTimelineAudio } from '../timeline/assets';
import type { TimelineState } from '../timeline/model';
import { download, fileStem } from '../ui/Sessions';
import type { DisplayLane } from './ArrangementRuler';
import type { ConsolidateRequest } from './consolidateRange';
import type { RenderRange } from './renderRange';
import './consolidate-range.css';

export type ConsolidateAction = (
  request: ConsolidateRequest,
) => Promise<{ next: TimelineState; trackIds: string[] }>;

function RenderedClip({ assetId, name }: { assetId: string; name: string }) {
  const [url, setUrl] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const owner = useRef(0);
  useEffect(
    () => () => {
      owner.current++;
    },
    [assetId],
  );
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );
  async function open(preview: boolean) {
    const token = ++owner.current;
    setBusy(true);
    setMessage('');
    try {
      const blob = await readTimelineAudio(assetId);
      if (token !== owner.current) return;
      if (preview) setUrl(URL.createObjectURL(blob));
      else download(blob, fileStem(name) + '.wav');
    } catch (error) {
      if (token === owner.current) setMessage((error as Error).message);
    } finally {
      if (token === owner.current) setBusy(false);
    }
  }
  return (
    <li className="arr-consolidated-file">
      <span>{name}</span>
      <div className="arr-actions">
        <button
          type="button"
          disabled={busy}
          aria-label={'Download WAV for ' + name}
          onClick={() => void open(false)}
        >
          Download WAV
        </button>
        {!url && (
          <button
            type="button"
            disabled={busy}
            aria-label={'Preview ' + name}
            onClick={() => void open(true)}
          >
            Preview clip
          </button>
        )}
      </div>
      {url && <audio controls src={url} aria-label={'Audio preview of ' + name} />}
      {message && <p role="status">{message}</p>}
    </li>
  );
}

export function ConsolidateRange({
  range,
  lanes,
  timeline,
  lock,
  consolidate,
  joinMidi,
  onBusyChange,
}: {
  range?: RenderRange;
  lanes: DisplayLane[];
  timeline: TimelineState;
  lock?: string;
  consolidate: ConsolidateAction;
  joinMidi: (range: RenderRange, lanes: string[]) => string;
  onBusyChange?: (busy: boolean) => void;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [receipt, setReceipt] = useState<{ id: string; name: string; assetId: string }[]>([]);
  const [progress, setProgress] = useState<number | null>(null);
  const [message, setMessage] = useState('');
  const task = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      task.current?.abort();
      task.current = null;
    },
    [],
  );
  const busy = progress !== null;
  useEffect(() => {
    onBusyChange?.(busy);
    return () => onBusyChange?.(false);
  }, [busy, onBusyChange]);
  const sources = lanes.filter((lane) => lane.regions.length);
  const chosen = sources.filter((lane) => selected.includes(lane.id));
  const files = receipt.filter((file) =>
    timeline.tracks.some(
      (track) => track.id === file.id && track.takes.some((take) => take.assetId === file.assetId),
    ),
  );
  const reason =
    lock ||
    (!range
      ? 'Select a range inside the song first.'
      : !chosen.length
        ? 'Choose at least one source track.'
        : '');
  async function run() {
    if (!range || reason || task.current) return;
    const controller = new AbortController();
    task.current = controller;
    setProgress(0);
    setMessage('Preparing the selected tracks…');
    try {
      const result = await consolidate({
        range,
        lanes: chosen.map((t) => t.id),
        signal: controller.signal,
        onProgress: (fraction, name) => {
          if (task.current === controller && !controller.signal.aborted) {
            setProgress(fraction);
            setMessage('Rendering ' + name + '…');
          }
        },
      });
      if (task.current !== controller) return;
      setReceipt(
        result.next.tracks
          .filter((track) => result.trackIds.includes(track.id))
          .map((track) => ({
            id: track.id,
            name: track.name,
            assetId: track.takes[0].assetId,
          })),
      );
      setMessage(
        'Added ' +
          result.trackIds.length +
          (result.trackIds.length === 1 ? ' consolidated clip' : ' consolidated clips') +
          ' at song beat ' +
          range.start +
          '. Undo Timeline edit removes this batch.',
      );
    } catch (error) {
      if (task.current === controller)
        setMessage(
          controller.signal.aborted ? 'Consolidation cancelled.' : (error as Error).message,
        );
    } finally {
      if (task.current === controller) {
        task.current = null;
        setProgress(null);
      }
    }
  }
  return (
    <details className="song-locators arr-consolidate">
      <summary>Consolidate selected tracks</summary>
      <p>
        Turn the song range above into one stereo clip per track. New Timeline lanes start muted so
        you can compare them with the originals.
      </p>
      <p>
        For Studio instrument tracks, <strong>Join as editable MIDI</strong> replaces the range with
        one note clip per lane. Old source clips stay in the scene bank.
      </p>
      <fieldset disabled={busy}>
        <legend>Source tracks</legend>
        {sources.map((lane) => (
          <label key={lane.id} className="arr-consolidate-choice">
            <input
              type="checkbox"
              checked={selected.includes(lane.id)}
              onChange={(event) => {
                const checked = event.currentTarget.checked;
                setSelected((current) =>
                  checked ? [...current, lane.id] : current.filter((key) => key !== lane.id),
                );
              }}
            />
            <span>
              {lane.name} <small>{lane.kind === 'audio' ? 'Timeline' : 'Studio'}</small>
            </span>
          </label>
        ))}
        {!sources.length && <p>Place a clip or import a recording to choose a source track.</p>}
      </fieldset>
      <div className="arr-actions">
        <button
          type="button"
          disabled={busy || !sources.length}
          onClick={() => setSelected(sources.map((lane) => lane.id))}
        >
          Select all source tracks
        </button>
        <button type="button" disabled={busy || !chosen.length} onClick={() => setSelected([])}>
          Clear track selection
        </button>
        <button type="button" disabled={busy || !!reason} onClick={() => void run()}>
          Consolidate range to clips
        </button>
        <button
          type="button"
          disabled={busy || !!reason || chosen.some((lane) => lane.kind !== 'synth')}
          title="Replace the selected instrument regions with one editable MIDI phrase per lane"
          onClick={() => {
            if (!range || reason) return;
            try {
              setMessage(
                joinMidi(
                  range,
                  chosen.map((lane) => lane.id),
                ),
              );
            } catch (error) {
              setMessage((error as Error).message);
            }
          }}
        >
          Join as editable MIDI
        </button>
        {busy && (
          <button type="button" onClick={() => task.current?.abort()}>
            Cancel consolidation
          </button>
        )}
      </div>
      {busy && <progress aria-label="Consolidation progress" value={progress!} max="1" />}
      {!busy && reason && <p>{reason}</p>}
      {message && <p role="status">{message}</p>}
      {files.length > 0 && (
        <ul aria-label="Consolidated clips">
          {files.map((track) => (
            <RenderedClip key={track.id} name={track.name} assetId={track.assetId} />
          ))}
        </ul>
      )}
    </details>
  );
}
