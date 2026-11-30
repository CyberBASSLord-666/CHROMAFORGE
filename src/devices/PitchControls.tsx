import { useEffect, useState } from 'react';
import { ROW_SCALES } from '../editor/pitchRowLayout';
import { NOTE_NAMES } from '../ui/keyGestures';
import { CHORD_SHAPES, type DeviceNode, type DeviceScale } from './program';

type Scale = Extract<DeviceNode, { kind: 'scale' }>;
export function ScaleControls({ node, change }: { node: Scale; change: (n: Scale) => void }) {
  const names = node.map.map((_, i) => NOTE_NAMES[(i + node.root) % 12]);
  return <>
    <label>Root note<select value={node.root} onChange={e => change({ ...node, root: Number(e.target.value) })}>
      {NOTE_NAMES.map((name, i) => <option key={name} value={i}>{name}</option>)}
    </select></label>
    <label>Pitch mapping<select value={node.scale} onChange={e => change({ ...node, scale: e.target.value as DeviceScale })}>
      {['Chromatic', ...Object.keys(ROW_SCALES), 'Custom map'].map(s => <option key={s}>{s}</option>)}
    </select></label>
    {node.scale === 'Custom map' ? <fieldset className="dw-pitch-map"><legend>Output for each input key</legend>
      {names.map((name, i) => <label key={i}>Map {name}<select aria-label={'Map ' + name} value={node.map[i] ?? 'mute'} onChange={e => {
        const target = e.target.value === 'mute' ? null : Number(e.target.value);
        change({ ...node, map: node.map.map((p, index) => index === i ? target : p) });
      }}>
        <option value="mute">Mute</option>
        {names.map((n, j) => <option key={j} value={j}>{n}</option>)}
      </select></label>)}
    </fieldset> : <small>{node.scale === 'Chromatic' ? 'Every key keeps its pitch.' : 'Each key moves to the nearest scale note. Ties move down.'}</small>}
  </>;
}

type Chord = Extract<DeviceNode, { kind: 'chord' }>;
export function ChordControls({ node, change }: { node: Chord; change: (n: Chord) => void }) {
  const formatted = node.intervals.join(' ');
  const [draft, setDraft] = useState(formatted);
  const [error, setError] = useState('');
  useEffect(() => { setDraft(formatted); setError(''); }, [formatted]);
  function apply() {
    const fields = draft.trim().split(/[ ,]+/);
    const intervals = fields.map(Number);
    if (fields.length > 6 || !fields.every(n => /^[+-]?\d+$/.test(n)) ||
        intervals.some(n => n < -24 || n > 24) || new Set(intervals).size !== intervals.length) {
      setError('Use one to six different whole numbers from −24 to 24. The previous voicing is still active.');
      return;
    }
    setError('');
    if (intervals.join(' ') !== formatted) change({ ...node, intervals });
  }
  const options = Object.entries(CHORD_SHAPES);
  const shape = options.find(([, notes]) => notes.join(' ') === formatted)?.[0] ?? '';
  return <>
    <label>Chord shape<select value={shape} onChange={e => {
      const selected = options.find(([name]) => name === e.target.value);
      if (selected) change({ ...node, intervals: [...selected[1]] });
    }}>
      {!shape && <option value="">Custom voicing</option>}
      {options.map(([name]) => <option key={name}>{name}</option>)}
    </select></label>
    <label>Intervals in semitones<input value={draft} maxLength={32} onChange={e => setDraft(e.target.value)}
      onBlur={apply} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} /></label>
    <small>Include 0 to keep the played key. Add negative intervals for voices below it.</small>
    {error && <p role="alert">{error}</p>}
  </>;
}
