import { useEffect, useState } from 'react';
import { Database, Download } from 'lucide-react';
import { readTimelineAudio } from './assets';
import type { TimelineAsset } from './model';
import { fileStem } from '../ui/Sessions';

const size = (bytes: number) =>
  bytes < 1048576 ? (bytes / 1024).toFixed(0) + ' KiB' : (bytes / 1048576).toFixed(1) + ' MiB';
export function ProjectAudio({
  assets,
  notify,
  onWavReady,
}: {
  assets: TimelineAsset[];
  notify: (s: string) => void;
  onWavReady: (blob: Blob, name: string) => void;
}) {
  const [open, setOpen] = useState(false),
    [estimate, setEstimate] = useState<StorageEstimate>(),
    [persistent, setPersistent] = useState<boolean>(),
    [message, setMessage] = useState('');
  const [selected, setSelected] = useState(''),
    [busy, setBusy] = useState(false);
  const current = assets.find((a) => a.id === selected) ?? assets[0],
    total = assets.reduce((n, a) => n + a.bytes, 0);
  useEffect(() => {
    let alive = true;
    if (open) {
      const api = navigator.storage;
      api
        ?.estimate?.()
        .then((v) => {
          if (alive) setEstimate(v);
        })
        .catch(() => {});
      api
        ?.persisted?.()
        .then((v) => {
          if (alive) setPersistent(v);
        })
        .catch(() => {});
    }
    return () => {
      alive = false;
    };
  }, [open, total]);
  async function protect() {
    try {
      const allowed = await navigator.storage.persist();
      setPersistent(allowed);
      setMessage(
        allowed
          ? 'Persistent storage enabled for this browser.'
          : 'The browser kept its default storage policy. Export a project bundle for a second copy.',
      );
    } catch {
      setMessage('The browser could not change its storage policy.');
    }
  }
  async function original() {
    if (!current) return;
    setBusy(true);
    try {
      onWavReady(
        await readTimelineAudio(current.id),
        fileStem(current.name.replace(/\.wav$/i, '')) + '.wav',
      );
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <details
      className="rack linear-export media-inspector"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>
        <Database size={17} /> Project audio &amp; storage
      </summary>
      {open && (
        <>
          <p>
            {assets.length} original {assets.length === 1 ? 'recording' : 'recordings'} ·{' '}
            {size(total)} in this project.{' '}
            {estimate?.quota !== undefined && estimate.usage !== undefined
              ? 'Browser storage estimate: ' +
                size(estimate.usage) +
                ' used of ' +
                size(estimate.quota) +
                '.'
              : ''}
          </p>
          {current && (
            <div>
              <label>
                Original recording
                <select value={current.id} onChange={(e) => setSelected(e.target.value)}>
                  {assets.map((a) => (
                    <option value={a.id} key={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
              <button onClick={() => void original()} disabled={busy}>
                <Download size={15} />
                Download original WAV
              </button>
            </div>
          )}
          {typeof navigator.storage?.persist === 'function' && (
            <button onClick={() => void protect()} disabled={persistent}>
              {persistent ? 'Persistent storage enabled' : 'Request persistent storage'}
            </button>
          )}
          {message && <p role="status">{message}</p>}
        </>
      )}
    </details>
  );
}
