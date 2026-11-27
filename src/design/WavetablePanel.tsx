import { useEffect, useRef, useState, type ReactNode } from 'react';
import { previewTableSample } from '../audio/instrument.js';
import type { Patch } from '../model/types';
import { TABLE_NAMES, TABLE_LABELS, type TableName } from '../model/wavetable';
import { CYCLE_LENGTHS, importCycleWav } from './waveImport';

export function WavetablePanel({
  patch,
  onChange,
  position,
}: {
  patch: Patch;
  onChange: (p: Patch) => void;
  position: ReactNode;
}) {
  const [size, setSize] = useState(512);
  const [status, setStatus] = useState('');
  const file = useRef<HTMLInputElement>(null),
    serial = useRef(0);
  const latest = useRef(patch);
  latest.current = patch;
  useEffect(
    () => () => {
      serial.current++;
    },
    [],
  );
  const selected = patch.waveTable ?? 'prism';
  const points = Array.from(
    { length: 145 },
    (_, i) => i * 2 + ',' + (28 - 24 * previewTableSample(patch, i / 144)).toFixed(2),
  ).join(' ');
  async function importFile(wav: File) {
    const run = ++serial.current;
    setStatus('Reading cycles…');
    try {
      const frames = await importCycleWav(wav, wav.name, size);
      if (run !== serial.current) return;
      onChange({ ...latest.current, waveTable: 'custom', waveFrames: frames, wavePosition: 0 });
      setStatus(
        'Loaded ' +
          frames.frames.length +
          (frames.frames.length === 1 ? ' frame' : ' frames') +
          ' from ' +
          frames.name +
          '.',
      );
    } catch (e) {
      if (run === serial.current)
        setStatus(e instanceof Error ? e.message : 'Could not read the wavetable.');
    }
  }
  return (
    <fieldset className="cd-group">
      <legend>Wavetable</legend>
      <label className="cd-pick">
        <span>Table</span>
        <select
          value={selected}
          onChange={(e) => {
            serial.current++;
            setStatus('');
            onChange({ ...patch, waveTable: e.target.value as TableName });
          }}
        >
          {TABLE_NAMES.filter((id) => id !== 'custom' || patch.waveFrames).map((id) => (
            <option key={id} value={id}>
              {id === 'custom' ? patch.waveFrames?.name : TABLE_LABELS[id]}
            </option>
          ))}
        </select>
      </label>
      <svg
        className="cd-envelope"
        role="img"
        aria-label="Current wavetable cycle"
        viewBox="0 0 288 56"
        preserveAspectRatio="none"
      >
        <path d="M0 28H288" stroke="currentColor" opacity=".22" />
        <polyline
          points={points}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      {position}
      <details>
        <summary>Import a wavetable</summary>
        <p>
          Choose a mono or stereo WAV with 1–8 consecutive cycles. Each cycle becomes a frame with
          up to 32 harmonics.
        </p>
        <label className="cd-pick">
          <span>Frame length</span>
          <select
            value={size}
            onChange={(e) => {
              serial.current++;
              setSize(Number(e.target.value));
            }}
          >
            {CYCLE_LENGTHS.map((n) => (
              <option key={n} value={n}>
                {n} samples
              </option>
            ))}
          </select>
        </label>
        <input
          type="file"
          accept=".wav,audio/wav"
          ref={file}
          aria-label="Cycle WAV file"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void importFile(f);
          }}
        />
        <button type="button" onClick={() => file.current?.click()}>
          Import cycle WAV
        </button>
        <p role="status">{status}</p>
      </details>
    </fieldset>
  );
}
