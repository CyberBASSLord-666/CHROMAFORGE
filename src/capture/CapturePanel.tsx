import { useMemo, useState, useSyncExternalStore } from 'react';
import { History } from 'lucide-react';
import type { Instrument } from '../instrument';
import type { Patch } from '../model';
import type { Bars, Phrase } from '../loop/phrase';
import { reportLearnAction } from '../learn/model';
import { Dialog } from '../ui/Dialog';
import type { CapturedWindow } from './History';

type Props = {
  instrument: Instrument;
  onCapture: (patch: Patch, phrase: Phrase) => void | Promise<void>;
  onSaveCopy?: () => boolean | Promise<boolean>;
  notify: (message: string) => void;
  scope?: 'instrument' | 'legacy';
};
export function CapturePanel({ instrument: i, onCapture, onSaveCopy, notify, scope = 'legacy' }: Props) {
  const ready = useSyncExternalStore(i.history.subscribe, i.history.getSnapshot);
  const [snapshot, setSnapshot] = useState<CapturedWindow | null>(null);
  const [bars, setBars] = useState<Bars>(2);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const review = useMemo(() => {
    if (!snapshot) return null;
    try {
      return { take: snapshot.render(bars) };
    } catch (e) {
      return { message: e instanceof Error ? e.message : 'Unable to reconstruct these bars.' };
    }
  }, [snapshot, bars]);
  function blocked() {
    if (i.audio.recording) return 'Finish the WAV recording before opening a captured take.';
    if (['count-in', 'armed', 'recording', 'overdubbing'].includes(i.loop.getSnapshot().mode))
      return 'Stop phrase recording before opening a captured take.';
    return '';
  }
  function open() {
    const reason = blocked();
    if (reason) {
      notify(reason);
      return;
    }
    try {
      setError('');
      setSnapshot(i.history.capture(i.audio.now));
    } catch (e) {
      notify(e instanceof Error ? e.message : 'There is no live take yet.');
    }
  }
  async function recall(saveFirst = false) {
    const take = review?.take;
    if (!take || busy) return;
    const reason = blocked();
    if (reason) {
      setError(reason);
      return;
    }
    setBusy(true);
    setError('');
    try {
      if (saveFirst && !(await onSaveCopy?.())) {
        setError('The backup could not be saved. Your current patch and phrase are still open.');
        return;
      }
      const stillBlocked = blocked();
      if (stillBlocked) {
        setError(stillBlocked);
        return;
      }
      await onCapture(take.patch, take.phrase);
      reportLearnAction('capture-recalled');
      setSnapshot(null);
      notify('Captured take opened.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The captured take could not be opened.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        className="capture-last"
        onClick={open}
        aria-label="Capture last take"
        title={
          ready
            ? 'Recover the last live performance, even after a preset change.'
            : 'Play a live note to start the capture history.'
        }
      >
        <History size={15} /> Capture last take
      </button>
      {snapshot && (
        <Dialog
          title="Capture last take"
          onClose={() => {
            if (!busy) setSnapshot(null);
          }}
        >
          <div className="session-panel">
            <label>
              Capture length
              <select value={bars} onChange={(e) => setBars(+e.target.value as Bars)}>
                {([1, 2, 4, 8] as const).map((n) => (
                  <option key={n} value={n}>
                    {n} {n === 1 ? 'bar' : 'bars'}
                  </option>
                ))}
              </select>
            </label>
            {review?.take && (
              <p>
                <strong>{review.take.patch.name}</strong> · {review.take.phrase.bpm} BPM ·{' '}
                {review.take.notes} {review.take.notes === 1 ? 'note' : 'notes'}
              </p>
            )}
            <p>
              The window ends with your last played note or pedal release. Held notes at its start
              play again on the first beat. Changing the patch or tempo starts a separate take.
            </p>
            <p>
              Opening this take replaces the current sound and phrase in your workspace.{' '}
              {scope === 'legacy' && 'Your Studio tracks and audio assets stay in this project. '}
              Save a copy first to keep the current sound and phrase.
            </p>
            {review?.take?.truncated && (
              <p role="status">
                The input history reached its event limit. This capture starts at the oldest
                retained event.
              </p>
            )}
            {(error || review?.message) && <p role="alert">{error || review?.message}</p>}
            <div className="action-row">
              <button
                className="primary"
                disabled={busy || !review?.take}
                onClick={() => void recall()}
              >
                Open captured take
              </button>
              {onSaveCopy && (
                <button disabled={busy || !review?.take} onClick={() => void recall(true)}>
                  Save copy and open take
                </button>
              )}
              <button disabled={busy} onClick={() => setSnapshot(null)}>
                Cancel
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </>
  );
}
