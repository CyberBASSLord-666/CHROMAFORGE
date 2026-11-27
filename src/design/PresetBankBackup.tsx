import { useRef, useState } from 'react';
import { loadUserPresets } from '../model/project';
import type { Patch } from '../model/types';
import { download } from '../ui/Sessions';
import { encodeBank, mergeBank, readBank, writeUserShelf } from './presetBank';

export function PresetBankBackup({
  current,
  update,
}: {
  current: Patch[];
  update: (p: Patch[]) => void;
}) {
  const [incoming, setIncoming] = useState<Patch[] | null>(null),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false);
  const reading = useRef(0);
  async function prepare(file: File | undefined) {
    if (!file) return;
    const job = ++reading.current;
    setIncoming(null);
    setMessage('Reading bank…');
    try {
      const list = await readBank(file);
      if (reading.current !== job) return;
      const preview = mergeBank(loadUserPresets(), list);
      setIncoming(preview.added ? list : null);
      setMessage(preview.added + ' to add · ' + preview.duplicates + ' already on this device.');
    } catch (e) {
      if (reading.current === job)
        setMessage(e instanceof Error ? e.message : 'Could not read the bank.');
    }
  }
  async function confirm() {
    if (!incoming || busy) return;
    setBusy(true);
    try {
      let added = 0,
        duplicates = 0;
      const result = await writeUserShelf((current) => {
        const merged = mergeBank(current, incoming);
        added = merged.added;
        duplicates = merged.duplicates;
        return merged.patches;
      });
      update(result);
      setMessage('Imported ' + added + ' presets. ' + duplicates + ' duplicates skipped.');
      setIncoming(null);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Could not save the bank on this device.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="cf-bank-backup">
      <summary>Preset bank backup</summary>
      <p>Transfer your saved sounds between browsers. Conflicting names get an import number.</p>
      <div className="cd-actions">
        <button
          type="button"
          disabled={!current.length || busy}
          onClick={() => {
            try {
              download(encodeBank(loadUserPresets()), 'CHROMAFORGE-presets.json');
              setMessage('Preset bank download requested.');
            } catch (e) {
              setMessage(e instanceof Error ? e.message : 'Could not export the bank.');
            }
          }}
        >
          Export preset bank
        </button>
        <label>
          Import preset bank
          <input
            type="file"
            accept=".json,application/json"
            aria-label="Import preset bank"
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              void prepare(file);
            }}
          />
        </label>
      </div>
      {incoming && (
        <div className="cd-actions">
          <button type="button" disabled={busy} onClick={() => void confirm()}>
            Add presets to library
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setIncoming(null);
              setMessage('Import cancelled.');
            }}
          >
            Cancel bank import
          </button>
        </div>
      )}
      {message && <p role="status">{message}</p>}
    </details>
  );
}
