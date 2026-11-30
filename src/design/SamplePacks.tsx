import { studioSessionsDownload } from '../ui/desktopPackage';
import { useEffect, useRef, useState } from 'react';
import { SAMPLE_PACKS } from '../model/samplePacks';
import type { UserInstrument } from '../model/userInstrument';

interface Props {
  run: (action: () => Promise<void>) => Promise<void>;
  opened: (instrument: UserInstrument) => void;
}

function unpack(file: Blob, signal: AbortSignal): Promise<UserInstrument> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./sfzPack.worker.ts', import.meta.url), { type: 'module' });
    const finish = () => {
      worker.terminate();
      signal.removeEventListener('abort', cancel);
    };
    const cancel = () => {
      finish();
      reject(signal.reason);
    };
    signal.addEventListener('abort', cancel, { once: true });
    worker.onerror = () => {
      finish();
      reject(Error('The sample pack reader could not start. Reopen the app and try again.'));
    };
    worker.onmessage = ({ data }: MessageEvent<{ instrument?: UserInstrument; error?: string }>) => {
      finish();
      if (data.instrument) resolve(data.instrument);
      else reject(Error(data.error || 'Could not read this sample pack ZIP.'));
    };
    worker.postMessage(file);
  });
}

export function SamplePacks({ run, opened }: Props) {
  const [id, select] = useState<string>(SAMPLE_PACKS[0].id);
  const [loading, setLoading] = useState<'factory' | 'local' | null>(null);
  const pack = SAMPLE_PACKS.find((item) => item.id === id) ?? SAMPLE_PACKS[0];
  const url = import.meta.env.BASE_URL + pack.file;
  const picker = useRef<HTMLInputElement>(null);
  const job = useRef<AbortController | null>(null);
  useEffect(() => () => job.current?.abort(), []);

  function load(file?: File) {
    void run(async () => {
      const controller = new AbortController();
      job.current = controller;
      setLoading(file ? 'local' : 'factory');
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(60000)]);
      try {
        let blob: Blob;
        if (file) blob = file;
        else {
          try {
            const response = await fetch(url, { signal });
            if (!response.ok) throw Error();
            blob = await response.blob();
          } catch {
            signal.throwIfAborted();
            throw Error('Could not download ' + pack.name + '. Try again or open a saved sample pack ZIP.');
          }
        }
        const instrument = await unpack(blob, signal);
        if (!signal.aborted) opened(file ? instrument : { ...instrument, name: pack.name });
      } finally {
        job.current = null;
        if (!controller.signal.aborted) setLoading(null);
      }
    });
  }
  return (
    <section className="si-packs" aria-label="Sample packs">
      <label>
        Sample packs
        <select value={id} onChange={(e) => select(e.target.value)}>
          {SAMPLE_PACKS.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      <p>{pack.description}</p>
      <p className="si-credit">{pack.credit} · {pack.license}{pack.sourceUrl && (
        <> · <a href={pack.sourceUrl} target="_blank" rel="noreferrer">Recording source</a></>
      )}</p>
      <div className="si-example">
        <button type="button" onClick={() => load()}>
          {loading === 'factory' ? 'Loading sample pack…' : 'Load sample pack'}
        </button>
        <a href={url} download={pack.file.split('/').at(-1)}>Download sample pack ZIP</a>
        <button type="button" onClick={() => picker.current?.click()}>
          {loading === 'local' ? 'Opening local pack…' : 'Open local pack ZIP'}
        </button>
      </div>
      <p className="si-credit">
        <a href={studioSessionsDownload + pack.studioSourceFile} target="_blank" rel="noreferrer">
          Download full-resolution WAVs from GitHub ↗
        </a>
      </p>
      <input ref={picker} type="file" hidden accept=".zip,application/zip" aria-label="Local sample pack ZIP"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) load(file);
        }} />
    </section>
  );
}
