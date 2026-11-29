import { useEffect, useState } from 'react';
import type { FrozenTrack } from '../studio/freeze';
import type { NativePrint } from './print';
import { hasNativeSession } from './session';
import { readTrackEffect } from './trackInsert';

type Effect = Awaited<ReturnType<typeof readTrackEffect>>;
interface Props {
  trackName: string;
  monitorEffect?: NativePrint;
  insert?: FrozenTrack['nativeInsert'];
  current: boolean;
  busy: boolean;
  progress: number | null;
  cancel: () => void;
  reason: string;
  print: (plugin: NativePrint) => void;
  bypass: () => void;
  remove: () => void;
}
export function TrackInsertControls({
  trackName,
  monitorEffect,
  insert,
  current,
  busy,
  progress,
  cancel,
  reason,
  print,
  bypass,
  remove,
}: Props) {
  const [opened, setOpened] = useState(false);
  const [effect, setEffect] = useState<Effect>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [controlId, setControlId] = useState('');
  const [recall, setRecall] = useState('');
  const [overrides, setOverrides] = useState<Record<string, number>>({});
  useEffect(() => {
    if (!opened || !hasNativeSession()) return;
    const abort = new AbortController();
    setError('');
    void readTrackEffect(abort.signal)
      .then((result) => {
        if (abort.signal.aborted) return;
        setEffect(result);
        setControlId(result.controls[0]?.id ?? '');
      })
      .catch((problem) => {
        if (!abort.signal.aborted)
          setError(problem instanceof Error ? problem.message : String(problem));
      });
    return () => abort.abort();
  }, [opened, attempt]);
  useEffect(() => {
    setRecall('');
    setOverrides(insert && insert.plugin.id === effect?.plugin.id ? insert.plugin.parameters : {});
  }, [insert?.plugin, effect]);
  const control = effect?.controls.find((c) => c.id === controlId);
  const value = control ? (overrides[control.id] ?? control.value) : 0;
  return (
    <details
      className="song-locators track-native-insert"
      onToggle={(e) => setOpened(e.currentTarget.open)}
    >
      <summary>
        Native track insert{' '}
        {insert && (
          <span>{!current ? 'Source changed' : insert.bypass ? 'Bypassed' : 'Printed'}</span>
        )}
      </summary>
      <p>
        Process the arrangement on <strong>{trackName}</strong> through a desktop effect. The stereo
        print feeds this track’s mixer. You can switch back to its editable source.
      </p>
      {progress !== null && (
        <p role="status">
          Preparing track audio · {Math.round(progress * 100)}%{' '}
          <button type="button" onClick={cancel}>
            Cancel track processing
          </button>
        </p>
      )}
      {insert && (
        <>
          <p role="status">
            {insert.plugin.name} · {insert.latencyFrames} frames compensated at 44.1 kHz.{' '}
            {!current
              ? 'The source has changed. The arrangement uses the source until you print it again.'
              : insert.bypass
                ? 'The source is playing.'
                : 'The printed effect is active.'}
          </p>
          <div className="locator-saved">
            <button type="button" disabled={busy || !current} onClick={bypass}>
              {insert.bypass ? 'Use printed insert' : 'Bypass printed insert'}
            </button>
            <button type="button" disabled={busy} onClick={remove}>
              Remove printed insert
            </button>
          </div>
        </>
      )}
      {!hasNativeSession() ? (
        <p>
          To print or change an insert, open the desktop companion in the extracted package’s{' '}
          <code>native</code> folder and choose an effect. Existing prints play directly from a
          saved project bundle.
        </p>
      ) : error ? (
        <>
          <p role="status">{error}</p>
          <button type="button" onClick={() => setAttempt((n) => n + 1)}>
            Retry desktop effect
          </button>
        </>
      ) : !effect ? (
        <p role="status">Reading desktop effect…</p>
      ) : (
        <>
          <strong>{effect.plugin.name}</strong>
          {monitorEffect && monitorEffect.id === effect.plugin.id && (
            <div className="locator-saved">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setOverrides({ ...monitorEffect.parameters });
                  setRecall(
                    'Live channel settings copied. Print the insert to save the processed audio. You can bypass the print separately.',
                  );
                }}
              >
                Use live channel settings
              </button>
              {recall && <p role="status">{recall}</p>}
            </div>
          )}
          {control && (
            <div className="locator-saved">
              <label>
                Effect parameter
                <select
                  disabled={busy}
                  value={control.id}
                  onChange={(e) => setControlId(e.target.value)}
                >
                  {effect.controls.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Parameter position (%)
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.1"
                  disabled={busy}
                  value={Number((value * 100).toFixed(2))}
                  onChange={(e) => {
                    if (Number.isFinite(e.target.valueAsNumber))
                      setOverrides((v) => ({
                        ...v,
                        [control.id]: Math.max(0, Math.min(100, e.target.valueAsNumber)) / 100,
                      }));
                  }}
                />
              </label>
              <button
                type="button"
                disabled={busy || !Object.hasOwn(overrides, control.id)}
                onClick={() =>
                  setOverrides((v) => {
                    const next = { ...v };
                    delete next[control.id];
                    return next;
                  })
                }
              >
                Reset parameter
              </button>
            </div>
          )}
          <button
            type="button"
            disabled={busy || !!reason}
            onClick={() => print({ ...effect.plugin, parameters: { ...overrides } })}
          >
            {insert ? 'Replace printed insert' : 'Print native insert'}
          </button>
          <p>
            Source and effect tails have a 12-second window. Edit another track to give it different
            settings. Session launches still play the original instrument.
          </p>
          {reason && <p>{reason}</p>}
        </>
      )}
    </details>
  );
}
