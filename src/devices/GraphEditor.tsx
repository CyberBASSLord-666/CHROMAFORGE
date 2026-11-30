import { useEffect, useState } from 'react';
import { ChordControls, ScaleControls } from './PitchControls';
import { NODE_NAMES, PHRASE_INPUT, type DeviceNode, type MidiDeviceProgram } from './program';

function NumberField({ label, value, min, max, step = 'any', onChange }: { label: string; value: number; min: number; max: number; step?: number | 'any'; onChange: (n: number) => void }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  return <label>{label}<input type="number" min={min} max={max} step={step} required value={draft}
    onChange={e => setDraft(e.target.value)}
    onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
    onBlur={e => {
      const el = e.currentTarget;
      if (el.validity.valid && Number.isFinite(el.valueAsNumber)) {
        if (value !== el.valueAsNumber) onChange(el.valueAsNumber);
      } else { el.reportValidity(); setDraft(String(value)); }
    }} /></label>;
}
function PatternField({ node, onChange }: { node: Extract<DeviceNode, { kind: 'sequence' | 'accent' }>; onChange: (next: DeviceNode) => void }) {
  const text = node.kind === 'sequence' ? node.pitches.map(n => n === null ? '-' : n).join(' ') : node.levels.join(' ');
  const [draft, setDraft] = useState(text), [error, setError] = useState('');
  useEffect(() => { setDraft(text); setError(''); }, [text]);
  const sequence = node.kind === 'sequence';
  const apply = () => {
    const tokens = draft.trim().split(/[\s,]+/);
    const values = tokens.map(t => sequence && t === '-' ? null : /^\d+(\.\d+)?$/.test(t) ? Number(t) : NaN);
    if (values.length > 32 || values.some(v => v !== null && (!Number.isFinite(v) || v < 0 || (sequence ? v > 127 || !Number.isInteger(v) : v > 2)))) {
      setError(sequence ? 'Enter up to 32 MIDI notes (0–127). Use a dash for a rest. Your last valid pattern is active.' : 'Enter one to 32 gains between 0 and 2. Your last valid pattern is active.');
      return;
    }
    setError('');
    if (text === draft.trim()) return;
    onChange(sequence ? { ...node, pitches: values } : { ...node, levels: values as number[] });
  };
  return <div><label>{sequence ? 'Step pitches' : 'Step gains'}<input maxLength={192} value={draft} onChange={e => setDraft(e.target.value)} onBlur={apply}
    onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} /></label>
    <small>{sequence ? 'MIDI pitches separated by spaces. Use - for a rest. Middle C is 60.' : 'Space-separated gains. 1 keeps the velocity and 0 plays a rest.'}</small>
    {error && <p role="alert">{error}</p>}</div>;
}

function Parameters({ node, change }: { node: DeviceNode; change: (n: DeviceNode) => void }) {
  switch (node.kind) {
    case 'merge': return null;
    case 'scale': return <ScaleControls node={node} change={change} />;
    case 'chord': return <ChordControls node={node} change={change} />;
    case 'random': return <>
      <NumberField label="Pitch change chance (%)" value={node.chance} min={0} max={100} step={1} onChange={chance => change({ ...node, chance })} />
      <NumberField label="Maximum shift (semitones)" value={node.range} min={1} max={24} step={1} onChange={range => change({ ...node, range })} />
      <label>Shift direction<select value={node.direction} onChange={e => change({ ...node, direction: e.target.value as typeof node.direction })}>
        <option value="both">Up or down</option><option value="up">Up</option><option value="down">Down</option>
      </select></label>
      <NumberField label="Random seed" value={node.seed} min={0} max={65535} step={1} onChange={seed => change({ ...node, seed })} />
      <small>Play the same keys in the same order with the same seed to repeat a variation. Enabling the device again restarts the sequence.</small>
    </>;
    case 'transpose': return <NumberField label="Semitones" value={node.semitones} min={-48} max={48} step={1} onChange={semitones => change({ ...node, semitones })} />;
    case 'velocity': return <NumberField label="Velocity gain" value={node.gain} min={0} max={2} onChange={gain => change({ ...node, gain })} />;
    case 'gate': return <NumberField label="Length multiplier" value={node.ratio} min={0.05} max={4} onChange={ratio => change({ ...node, ratio })} />;
    case 'delay': return <NumberField label="Delay in beats" value={node.beats} min={0} max={16} onChange={beats => change({ ...node, beats })} />;
    case 'range': return <><NumberField label="Lowest MIDI key" value={node.low} min={0} max={node.high} step={1} onChange={low => change({ ...node, low })} /><NumberField label="Highest MIDI key" value={node.high} min={node.low} max={127} step={1} onChange={high => change({ ...node, high })} /></>;
    case 'sequence':
    case 'accent':
      return <><NumberField label="Beats per step" value={node.step} min={0.125} max={8} onChange={step => change({ ...node, step })} /><PatternField node={node} onChange={change} />
        {node.kind === 'sequence' && <><NumberField label="Step velocity" value={node.velocity} min={0.01} max={1} onChange={velocity => change({ ...node, velocity })} /><NumberField label="Step note length" value={node.gate} min={0.05} max={2} onChange={gate => change({ ...node, gate })} /></>}</>;
  }
}

export default function GraphEditor({ graph, edit }: { graph: MidiDeviceProgram; edit: (g: MidiDeviceProgram) => void }) {
  const title = (id: string) => {
    if (id === PHRASE_INPUT) return 'Phrase input';
    const index = graph.nodes.findIndex(n => n.id === id);
    return index < 0 ? 'Missing node' : (index + 1) + ' · ' + NODE_NAMES[graph.nodes[index].kind];
  };
  const change = (next: DeviceNode) => edit({ ...graph, nodes: graph.nodes.map(n => n.id === next.id ? next : n) });
  function remove(node: DeviceNode) {
    const fallback = node.inputs.length ? node.inputs : [PHRASE_INPUT];
    edit({ ...graph, output: graph.output === node.id ? fallback[0] : graph.output,
      nodes: graph.nodes.filter(n => n.id !== node.id).map(n => ({ ...n,
        inputs: [...new Set(n.inputs.flatMap(id => id === node.id ? fallback : [id]))] })) });
  }
  return <div className="dw-graph" role="group" aria-label="Device connections">
    {graph.nodes.map((node, i) => <details key={node.id + ':' + node.kind} className="dw-node">
      <summary><strong>{title(node.id)}</strong><small>{node.inputs.length ? node.inputs.map(title).join(' + ') : 'Generates notes'}</small></summary>
      <div className="dw-node-body">
        {node.kind !== 'sequence' && <fieldset><legend>Inputs</legend>
          {[PHRASE_INPUT, ...graph.nodes.slice(0, i).map(n => n.id)].map(id => <label className="dw-wire" key={id}>
            <input type="checkbox" checked={node.inputs.includes(id)} disabled={node.inputs.length === 1 && node.inputs[0] === id}
              onChange={e => change({ ...node, inputs: e.target.checked ? [...node.inputs, id] : node.inputs.filter(k => k !== id) })} />{title(id)}
          </label>)}
        </fieldset>}
        <div className="dw-settings"><Parameters node={node} change={change} /></div>
        <button onClick={() => remove(node)} title="Downstream nodes reconnect to the removed node’s inputs.">Remove this processor</button>
      </div>
    </details>)}
    <label>Device output<select aria-label="MIDI device output" value={graph.output} onChange={e => edit({ ...graph, output: e.target.value })}>
      {[PHRASE_INPUT, ...graph.nodes.map(n => n.id)].map(id => <option key={id} value={id}>{title(id)}</option>)}
    </select></label>
  </div>;
}
