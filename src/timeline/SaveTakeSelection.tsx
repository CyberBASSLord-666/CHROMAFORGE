import { useLayoutEffect, useRef, useState } from 'react';
import { download, fileStem } from '../ui/Sessions';
import { selectionWav } from './assets';
import { sourceAtBeat, takeEnd, type TimelineAsset, type TimelineTake } from './model';

export function SaveTakeSelection({
  asset,
  take,
  startBeat,
  endBeat,
  notify,
}: {
  asset: TimelineAsset;
  take: TimelineTake;
  startBeat: string;
  endBeat: string;
  notify: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    setBusy(false);
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [asset.id, take, startBeat, endBeat]);

  async function save() {
    if (request.current) return;
    const job = new AbortController();
    request.current = job;
    const start = Number(startBeat),
      end = Number(endBeat);
    try {
      if (
        !startBeat.trim() ||
        !endBeat.trim() ||
        !Number.isFinite(start) ||
        !Number.isFinite(end) ||
        start < take.startBeat ||
        end > takeEnd(take) ||
        end <= start
      ) {
        throw Error('Choose a range inside the selected take, with the end after the start.');
      }
      const frame = (beat: number) =>
        Math.min(
          asset.frames,
          Math.max(0, Math.round(sourceAtBeat(take, beat) * asset.sampleRate)),
        );
      const firstFrame = frame(start),
        endFrame = frame(end);
      if (endFrame <= firstFrame)
        throw Error('Widen the selection to include at least one source frame.');
      setBusy(true);
      const wav = await selectionWav(asset, firstFrame, endFrame, job.signal);
      if (job.signal.aborted) return;
      const name =
        fileStem(take.name.replace(/\.(wav|wave|mp3|flac|aiff?|m4a|aac|ogg|opus|webm)$/i, '')) +
        '-frames-' +
        firstFrame +
        '-' +
        endFrame +
        '.wav';
      download(wav, name);
      notify(
        'Download requested for ' +
          name +
          ' · ' +
          (endFrame - firstFrame).toLocaleString() +
          ' source frames.',
      );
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
    <button
      type="button"
      disabled={busy}
      onClick={() => void save()}
      title="Download the selected source frames at their recorded speed and precision"
    >
      {busy ? 'Preparing selection…' : 'Save selection as new WAV'}
    </button>
  );
}
