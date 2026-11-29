import { useEffect, useState, useSyncExternalStore } from 'react';
import type { MidiManager } from './manager';
import { isMeasuring, PROBES } from './roundTrip';

export function ReturnPathPanel({ manager }: { manager: MidiManager }) {
  const midi = useSyncExternalStore(manager.subscribe, manager.getSnapshot);
  const ports = useSyncExternalStore(manager.output.subscribe, manager.output.snapshot);
  const report = useSyncExternalStore(manager.roundTrip.subscribe, manager.roundTrip.snapshot);
  const [input, setInput] = useState(''),
    [output, setOutput] = useState('');
  const busy = isMeasuring(report);
  useEffect(() => () => manager.roundTrip.cancel(), [manager]);
  const format = (value: number | undefined) =>
    value === undefined ? '—' : value.toFixed(2) + ' ms';
  return (
    <details
      className="midi-output"
      onToggle={(event) => {
        if (!event.currentTarget.open) manager.roundTrip.cancel();
      }}
    >
      <summary>MIDI return-path test</summary>
      <p>
        To measure your connection, connect an interface MIDI OUT to MIDI IN with a cable, or select
        the ends of a virtual loopback port. A keyboard needs a MIDI thru or echo path for this
        test. An ordinary USB keyboard can play without one.
      </p>
      <p>
        Choose idle ports and stop playing for a moment. The test sends 16 tagged polyphonic
        pressure messages on channel 16. Choose a path that passes pressure unchanged.
      </p>
      <div className="midi-routing">
        <label>
          Test output
          <select
            aria-label="Test output"
            value={output}
            disabled={busy}
            onChange={(e) => setOutput(e.target.value)}
          >
            <option value="">Choose an output</option>
            {ports.available.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Return input
          <select
            aria-label="Return input"
            value={input}
            disabled={busy}
            onChange={(e) => setInput(e.target.value)}
          >
            <option value="">Choose an input</option>
            {midi.inputs.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {busy ? (
        <button type="button" onClick={() => manager.roundTrip.cancel()}>
          Cancel measurement
        </button>
      ) : (
        <button
          type="button"
          disabled={
            !midi.inputs.some((p) => p.id === input) ||
            !ports.available.some((p) => p.id === output)
          }
          onClick={() => void manager.measureReturnPath(input, output)}
        >
          Measure MIDI round trip
        </button>
      )}
      <p role="status">{report.message}</p>
      {report.sent > 0 && (
        <dl className="midi-probe-results" aria-label="MIDI round-trip results">
          <dt>Returned</dt>
          <dd>
            {report.received} of {report.sent} sent ({PROBES} planned)
          </dd>
          <dt>Median round trip</dt>
          <dd>{format(report.median)}</dd>
          <dt>95th percentile</dt>
          <dd>{format(report.p95)}</dd>
          <dt>Timing spread (p95 − p5)</dt>
          <dd>{format(report.spread)}</dd>
          <dt>Duplicate echoes</dt>
          <dd>{report.duplicates}</dd>
          <dt>Callback-time fallbacks</dt>
          <dd>{report.fallbackTimestamps}</dd>
        </dl>
      )}
      <p>
        Round trip includes the browser, drivers and both MIDI directions. Timing spread shows how
        much the returned timings vary. If a driver timestamp is unavailable, the test measures
        callback arrival. One-way key latency and audio-interface latency require separate
        measurements. Project timing stays as set.
      </p>
    </details>
  );
}
