import { useRef, useState } from 'react';
import type { UserInstrument } from '../model/userInstrument';
import { download, fileStem } from '../ui/Sessions';
import { exportSfz, importSfz, parseSfzMap } from './sfz';

interface Props {
  instrument: UserInstrument;
  run: (action: () => Promise<void>) => Promise<void>;
  opened: (bank: UserInstrument) => void;
  notify: (message: string) => void;
}
export function SfzExchange({ instrument, run, opened, notify }: Props) {
  const [map, setMap] = useState<File>();
  const sfz = useRef<HTMLInputElement>(null),
    wavs = useRef<HTMLInputElement>(null),
    folder = useRef<HTMLInputElement>(null);
  function begin(file: File) {
    setMap(undefined);
    void run(async () => {
      if (file.size > 512 * 1024) throw Error('SFZ maps must fit within 512 KiB.');
      const regions = parseSfzMap(await file.text());
      setMap(file);
      notify(
        file.name +
          ' references ' +
          new Set(regions.map((r) => r.sample)).size +
          ' WAV file(s). Choose the recordings to finish the import.',
      );
    });
  }
  function supply(files: File[]) {
    if (!files.length || !map) return;
    void run(async () => {
      const bank = await importSfz(
        map,
        files.filter((f) => /\.wav$/i.test(f.name)),
      );
      opened(bank);
      setMap(undefined);
    });
  }
  return (
    <details className="si-guide">
      <summary>SFZ instrument exchange</summary>
      <p>
        Open an SFZ map, then select its local WAVs. Use its folder when recordings are in different
        directories. Import supports key and velocity ranges, root pitch, gain, trim, up to eight simultaneous layers, separate loop
        bounds, sustain or continuous loops, and ordered round robins.
      </p>
      <div className="si-actions">
        <button type="button" onClick={() => sfz.current?.click()}>
          Choose SFZ map
        </button>
        <button type="button" disabled={!map} onClick={() => wavs.current?.click()}>
          Choose SFZ recordings
        </button>
        {'webkitdirectory' in document.createElement('input') && (
          <button type="button" disabled={!map} onClick={() => folder.current?.click()}>
            Choose recordings folder
          </button>
        )}
        <button
          type="button"
          disabled={!instrument.zones.length}
          onClick={() =>
            void run(async () => {
              download(exportSfz(instrument), fileStem(instrument.name) + '-SFZ.zip');
              notify(
                'SFZ package download requested. Extract the ZIP and open the SFZ beside its samples folder.',
              );
            })
          }
        >
          Download SFZ package
        </button>
      </div>
      {map && <p>Waiting for recordings for {map.name}.</p>}
      <input
        hidden
        type="file"
        ref={sfz}
        aria-label="SFZ map file"
        accept=".sfz"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) begin(f);
        }}
      />
      <input
        hidden
        type="file"
        multiple
        ref={wavs}
        aria-label="SFZ WAV recordings"
        accept=".wav,audio/wav"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          supply(files);
        }}
      />
      <input
        hidden
        type="file"
        multiple
        ref={(el) => {
          folder.current = el;
          el?.setAttribute('webkitdirectory', '');
        }}
        aria-label="SFZ recordings directory"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          supply(files);
        }}
      />
    </details>
  );
}
