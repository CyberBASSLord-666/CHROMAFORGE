import { useEffect, useState } from 'react';
import { reportLearnAction } from '../learn/model';
import { parsePunchRange, type PunchRange } from './punch';

export function PunchRangeControl({ range, lengthBeats, readCursor, disabled, change }: {
  range?: PunchRange;
  lengthBeats: number;
  readCursor: () => number;
  disabled: boolean;
  change: (value?: PunchRange) => void;
}) {
  const [start, setStart] = useState(String(range?.startBeat ?? 0));
  const [end, setEnd] = useState(String(range?.endBeat ?? Math.min(4, lengthBeats)));
  const [message, setMessage] = useState('');
  useEffect(() => {
    setStart(String(range?.startBeat ?? 0));
    setEnd(String(range?.endBeat ?? Math.min(4, lengthBeats)));
    setMessage('');
  }, [range?.startBeat, range?.endBeat, lengthBeats]);
  function apply() {
    try {
      const value = parsePunchRange({ startBeat: start.trim() ? Number(start) : NaN,
        endBeat: end.trim() ? Number(end) : NaN }, lengthBeats);
      change(value);
      reportLearnAction('punch-configured');
      setMessage('Range saved.');
    } catch (error) { setMessage((error as Error).message); }
  }
  return <details className="take-punch">
    <summary>Punch recording{range ? ' · on' : ''}</summary>
    <p>Record only a chosen passage. Beat 0 is the song start. Place the playhead before punch-in for a lead-in, or start Timeline playback first to hear existing takes.</p>
    <fieldset disabled={disabled}>
      <label>Punch-in beat<input type="number" step="any" min="0" max={lengthBeats} value={start} onChange={e => setStart(e.target.value)} /></label>
      <button type="button" onClick={() => setStart(String(Number(readCursor().toFixed(6))))}>Use playhead for in</button>
      <label>Punch-out beat<input type="number" step="any" min="0" max={lengthBeats} value={end} onChange={e => setEnd(e.target.value)} /></label>
      <button type="button" onClick={() => setEnd(String(Number(readCursor().toFixed(6))))}>Use playhead for out</button>
      <button type="button" onClick={apply}>{range ? 'Update punch range' : 'Enable punch range'}</button>
      {range && <button type="button" onClick={() => change(undefined)}>Turn off punch</button>}
    </fieldset>
    <p aria-live="polite">{message} {range ? 'Recording from beat ' + range.startBeat + ' to ' + range.endBeat + '.' : 'Punch is off.'}</p>
  </details>;
}
