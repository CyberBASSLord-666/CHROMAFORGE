import { useLayoutEffect, useRef, useState } from 'react';
import { download, fileStem } from '../ui/Sessions';
import { selectionWav } from './assets';
import { selectedSourceFrames } from './processTake';
import { type TimelineAsset, type TimelineTake } from './model';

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
    try {
      const [firstFrame, endFrame] = selectedSourceFrames(asset, take, startBeat, endBeat);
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
