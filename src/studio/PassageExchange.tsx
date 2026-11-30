import { useEffect, useRef, useState } from 'react';
import { reportLearnAction } from '../learn/model';
import { download } from '../ui/Sessions';
import type { SongClipboard } from './portablePassage';

interface Props {
  clipboard: SongClipboard | null;
  disabled: boolean;
  opened: (clipboard: SongClipboard) => void;
}
export function PassageExchange({ clipboard, disabled, opened }: Props) {
  const picker = useRef<HTMLInputElement>(null);
  const job = useRef<AbortController | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [status, setStatus] = useState('');
  useEffect(() => () => job.current?.abort(), []);
  async function transfer(file?: File) {
    if (job.current || disabled || (!file && !clipboard)) return;
    const controller = new AbortController();
    job.current = controller;
    setProgress(0);
    setStatus(file ? 'Opening passage…' : 'Preparing passage download…');
    const options = { signal: controller.signal, onProgress: (value: number) => {
      if (!controller.signal.aborted) setProgress(Math.round(value * 100));
    } };
    try {
      const exchange = await import('./portablePassage');
      if (file) {
        const loaded = await exchange.importPassage(file, options);
        controller.signal.throwIfAborted();
        opened(loaded);
        reportLearnAction('passage-opened');
        setStatus('Opened ' + file.name + '. Choose a song cursor position, then Paste time at cursor.');
      } else if (clipboard) {
        const blob = await exchange.exportPassage(clipboard, options);
        controller.signal.throwIfAborted();
        const name = 'CHROMAFORGE-passage-' + clipboard.studio.start + '-' + clipboard.studio.end + '.chromapassage.zip';
        download(blob, name);
        reportLearnAction('passage-exported');
        setStatus('Passage download requested. In another project, choose Open passage file to use it.');
      }
    } catch (error) {
      if (!controller.signal.aborted) setStatus(error instanceof Error ? error.message : 'The passage transfer failed.');
    } finally {
      if (job.current === controller && !controller.signal.aborted) {
        job.current = null; setProgress(null);
      }
    }
  }
  function cancel() {
    job.current?.abort(); job.current = null; setProgress(null); setStatus('Passage transfer cancelled.');
  }
  return (
    <details className="arr-passage">
      <summary>Exchange a passage between projects</summary>
      <p>Copy a song range, then download it with its sounds and recordings. Open the file in another project and paste to add its tracks. Undo song time edit removes the paste.</p>
      <div className="arr-actions">
        <button type="button" disabled={disabled || progress !== null || !clipboard} onClick={() => void transfer()}>Download passage</button>
        <button type="button" disabled={disabled || progress !== null} onClick={() => picker.current?.click()}>Open passage file</button>
        {progress !== null && <button type="button" onClick={cancel}>Cancel transfer</button>}
      </div>
      <input type="file" hidden ref={picker} aria-label="Portable song passage file" accept=".zip,.chromapassage,application/zip"
        onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void transfer(file); }} />
      {progress !== null && <progress aria-label="Passage transfer" value={progress} max={100} />}
      {status && <p role="status">{status}</p>}
    </details>
  );
}
