import { useEffect, useState } from 'react';
import { parseNativeAutomation, type NativeAutomationPoint } from './automation';
import type { NativePrint } from './print';
import type { EffectControl } from './trackInsert';
import { reportLearnAction } from '../learn/model';

export function NativeAutomationEditor({ effect, controls, disabled, onChange }: {
  effect: NativePrint;
  controls: readonly EffectControl[];
  disabled: boolean;
  onChange: (effect: NativePrint) => void;
}) {
  const [parameter, setParameter] = useState('');
  const [beat, setBeat] = useState('0'), [value, setValue] = useState('50');
  const [curve, setCurve] = useState<'hold' | 'linear'>('linear');
  const [error, setError] = useState(''), [page, setPage] = useState(0);
  const selected = controls.find((c) => c.id === parameter) ?? controls[0];
  const lane = effect.automation?.find((l) => l.parameter === selected?.id);
  useEffect(() => { setPage(0); setError(''); }, [selected?.id, effect.id]);
  function save(points: NativeAutomationPoint[]) {
    if (!selected) return;
    try {
      const others = (effect.automation ?? []).filter((l) => l.parameter !== selected.id);
      const automation = parseNativeAutomation(points.length
        ? [...others, { parameter: selected.id, points: points.sort((a, b) => a.beat - b.beat) }] : others);
      const { automation: old, ...rest } = effect;
      void old;
      onChange({ ...rest, parameters: { ...effect.parameters, [selected.id]: effect.parameters[selected.id] ?? selected.value },
        ...(automation.length ? { automation } : {}) });
      if (points.length) reportLearnAction('native-automation');
      setError('');
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    }
  }
  function add() {
    const at = Number(beat), level = Number(value);
    if (!beat.trim() || !value.trim() || !Number.isFinite(at) || !Number.isFinite(level) || level < 0 || level > 100) {
      setError('Enter a beat and a value from 0 to 100%.');
      return;
    }
    save([...(lane?.points ?? []).filter((p) => p.beat !== at), { beat: at, value: level / 100, curve }]);
  }
  return <details className="native-automation">
    <summary>Native parameter automation {effect.automation?.length ? `· ${effect.automation.length} lanes` : ''}</summary>
    <p>Place points on the song’s quarter-note beat ruler. Arrangement playback and a printed insert use the same curves. Hold changes at its exact sample; Linear ramps update every 128 source frames. The first value follows the saved control until the first point.</p>
    <fieldset disabled={disabled || !selected}>
      <legend>Edit a native parameter lane</legend>
      <label>Automated native parameter <select value={selected?.id ?? ''} onChange={(e) => setParameter(e.target.value)}>
        {controls.map((control) => <option key={control.id} value={control.id}>{control.name}</option>)}
      </select></label>
      <div className="locator-saved">
        <label>Native point beat <input type="number" min="0" max="65536" step="0.25" value={beat} onChange={(e) => setBeat(e.target.value)} /></label>
        <label>Native point percent <input type="number" min="0" max="100" step="0.1" value={value} onChange={(e) => setValue(e.target.value)} /></label>
        <label>Native point curve <select value={curve} onChange={(e) => setCurve(e.target.value as typeof curve)}><option value="linear">Linear to next point</option><option value="hold">Hold until next point</option></select></label>
        <button type="button" onClick={add}>Add or replace native point</button>
      </div>
      {!!lane?.points.length && <>
        <table><thead><tr><th>Beat</th><th>Value</th><th>Curve</th><th>Point</th></tr></thead><tbody>
          {lane.points.slice(page * 32, (page + 1) * 32).map((point) => <tr key={point.beat}>
            <td>{point.beat}</td><td>{Number((point.value * 100).toFixed(3))}%</td><td>{point.curve === 'hold' ? 'Hold' : 'Linear'}</td>
            <td><button type="button" aria-label={`Edit native point at beat ${point.beat}`} onClick={() => { setBeat(String(point.beat)); setValue(String(point.value * 100)); setCurve(point.curve); }}>Edit</button>{' '}
              <button type="button" aria-label={`Remove native point at beat ${point.beat}`} onClick={() => save(lane.points.filter((p) => p !== point))}>Remove</button></td>
          </tr>)}
        </tbody></table>
        {lane.points.length > 32 && <div className="locator-saved"><button type="button" disabled={!page} onClick={() => setPage((p) => p - 1)}>Previous native points</button><span>Page {page + 1}</span><button type="button" disabled={(page + 1) * 32 >= lane.points.length} onClick={() => setPage((p) => p + 1)}>Next native points</button></div>}
        <button type="button" onClick={() => { save([]); setPage(0); }}>Remove native automation lane</button>
      </>}
    </fieldset>
    {error && <p role="status">{error}</p>}
  </details>;
}
