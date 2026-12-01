import { useId } from 'react';
import type { Patch } from '../model/types';
import {
  defaultFm4, parseFm4, FM4_ALGORITHMS, FM4_ALGORITHM_NAMES, FM4_CARRIERS,
  FM4_RANGES, type Fm4Operator, type Fm4Patch,
} from '../model/fm4';
import { reportLearnAction } from '../learn/model';
import { applyFm4Voicing, FM4_VOICINGS } from './fm4Voicings';
import { ParameterValue } from './ParameterValue';

export function Fm4Panel({ patch, onChange }: { patch: Patch; onChange: (patch: Patch) => void }) {
  const id = useId(), fm = patch.fm4 ?? defaultFm4();
  function apply(next: Fm4Patch, action: 'fm4-algorithm' | 'fm4-operator') {
    onChange({ ...patch, fm4: parseFm4(next) });
    reportLearnAction(action);
  }
  function operator(index: number, key: keyof Fm4Operator, value: number) {
    apply({ ...fm, operators: fm.operators.map((op, n) => n === index ? { ...op, [key]: value } : op) as Fm4Patch['operators'] }, 'fm4-operator');
  }
  function field(index: number, key: keyof Fm4Operator, label: string) {
    const [min, max] = FM4_RANGES[key], value = fm.operators[index][key];
    const percent = key === 'level' || key === 'sustain', log = !percent;
    const fullLabel = `Operator ${index + 1} ${label.toLowerCase()}`, fieldId = `${id}-${index}-${key}`;
    const unit = percent ? '%' : key === 'ratio' ? '×' : 's';
    const text = percent ? `${Number((value * 100).toFixed(1))}%` : `${Number(value.toFixed(3))} ${unit}`;
    const change = (next: number) => operator(index, key, Math.max(min, Math.min(max, next)));
    return <div className="cd-field" key={key}><div>
      <label htmlFor={fieldId}>{label}</label>
      <ParameterValue label={fullLabel} text={text} unit={unit} value={value} min={min} max={max}
        reset={defaultFm4().operators[index][key]} change={change} />
    </div><input id={fieldId} aria-label={fullLabel} type="range" min={log ? 0 : min} max={log ? 1 : max} step="0.001"
      value={log ? Math.log(value / min) / Math.log(max / min) : value} aria-valuetext={text}
      onChange={(e) => change(log ? min * (max / min) ** e.target.valueAsNumber : e.target.valueAsNumber)} /></div>;
  }
  const carriers = FM4_CARRIERS[fm.algorithm];
  return <fieldset className="cd-group cd-fm4" aria-label="Four-operator FM editor">
    <legend>Four-operator FM</legend>
    <label className="cd-pick"><span>Operator routing</span><select aria-label="Four-operator FM algorithm" value={fm.algorithm}
      onChange={(e) => apply({ ...fm, algorithm: e.target.value as Fm4Patch['algorithm'] }, 'fm4-algorithm')}>
      {FM4_ALGORITHMS.map((value) => <option key={value} value={value}>{FM4_ALGORITHM_NAMES[value]}</option>)}
    </select></label>
    <p>Arrows send an operator into another operator’s phase. Carriers {carriers.join(' and ')} reach the source mix. A and B use the same settings with independent phases, envelopes and feedback memory.</p>
    <div className="cd-fm4-operators">
      {fm.operators.map((_, index) => <fieldset className="cd-fm4-operator" key={index}>
        <legend>Operator {index + 1} · {carriers.includes(index + 1) ? 'Carrier' : 'Modulator'}</legend>
        {field(index, 'ratio', 'Frequency ratio')}{field(index, 'level', 'Level')}
        {field(index, 'attack', 'Attack')}{field(index, 'decay', 'Decay')}
        {field(index, 'sustain', 'Sustain')}{field(index, 'release', 'Release')}
      </fieldset>)}
    </div>
    <div className="cd-field"><div><label htmlFor={`${id}-feedback`}>Operator 4 feedback</label>
      <ParameterValue label="Operator 4 feedback" text={`${Number((fm.feedback * 100).toFixed(1))}%`} unit="%"
        value={fm.feedback} min={0} max={0.95} reset={0} change={(feedback) => apply({ ...fm, feedback }, 'fm4-operator')} />
    </div><input id={`${id}-feedback`} aria-label="Operator 4 feedback" type="range" min="0" max="0.95" step="0.001" value={fm.feedback}
      onChange={(e) => apply({ ...fm, feedback: e.target.valueAsNumber }, 'fm4-operator')} /></div>
    <p>Level controls carrier loudness or modulation depth. Each operator follows its own envelope; the main amplitude envelope also shapes the sound. Sustain pedal holds the operators until the note is released. Feedback is bounded and delayed by one sample. High-register modulation is reduced near the current render rate’s Nyquist limit.</p>
    <div className="cd-fm-voicings" aria-label="Four-operator starting sounds">
      {FM4_VOICINGS.map((voicing) => <button key={voicing.name} type="button" title={voicing.description}
        onClick={() => { onChange(applyFm4Voicing(patch, voicing.values)); reportLearnAction('fm4-voiced'); }}>{voicing.name}</button>)}
    </div>
  </fieldset>;
}
