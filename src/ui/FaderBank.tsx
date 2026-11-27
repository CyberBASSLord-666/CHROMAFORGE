import { recordedControl } from '../model/recordedPatch';
import { optionalSoundDefault } from '../model/types';
import { useId, useState } from 'react';
import { ChevronDown, SlidersVertical } from 'lucide-react';
import {
  CONTROL_LABELS,
  CONTROL_TARGETS,
  getControl,
  type ControlTarget,
  type Patch,
} from '../model';
import './faders.css';

function readout(patch: Patch, target: ControlTarget) {
  const value = patch[target] ?? optionalSoundDefault(target);
  switch (target) {
    case 'cutoff':
      return value >= 1000 ? (value / 1000).toFixed(2) + ' kHz' : Math.round(value) + ' Hz';
    case 'resonance':
      return value.toFixed(1) + ' Q';
    case 'stringDecay': return value.toFixed(2)+' s';
    case 'fmRatio':
      return Number(value.toFixed(2)) + '×';
    case 'fmIndex':
      return value.toFixed(2) + ' rad';
    case 'glide':
      return Math.round(value * 1000) + ' ms';
    case 'detune':
      return Number(value.toFixed(1)) + ' ct';
    default:
      return Math.round(value * 100) + '%';
  }
}

interface FaderBankProps {
  patch: Patch;
  defaults: Patch;
  assignments: ControlTarget[];
  onAssign: (index: number, target: ControlTarget) => void;
  onControl: (target: ControlTarget, value: number) => void;
}

export function FaderBank({ patch, defaults, assignments, onAssign, onControl }: FaderBankProps) {
  const [editing, setEditing] = useState(false);
  const bankId = useId();
  return (
    <details className="rack fader-bank">
      <summary>
        <SlidersVertical size={18} />
        <h3>Virtual faders</h3>
        <ChevronDown className="fold-arrow" size={17} />
      </summary>
      <div className="fader-tools">
        <p>Move a fader while recording to capture its automation.</p>
        <button type="button" aria-pressed={editing} onClick={() => setEditing(!editing)}>
          {editing ? 'Done editing' : 'Edit assignments'}
        </button>
      </div>
      <div className="fader-strips">
        {assignments.map((target, index) => {
          const id = bankId + '-' + index;
          const label = 'Fader ' + (index + 1);
          const available = !patch.recordedBank || recordedControl(target);
          const value = getControl(patch, target);
          const reset = () => onControl(target, getControl(defaults, target));
          return (
            <div className="fader-strip" key={id}>
              <output htmlFor={id}>{available ? readout(patch, target) : 'Synth only'}</output>
              <input
                id={id}
                disabled={!available}
                aria-label={label + ': ' + CONTROL_LABELS[target]}
                aria-valuetext={readout(patch, target)}
                type="range"
                min={0}
                max={1}
                step={0.001}
                value={value}
                onChange={(e) => onControl(target, e.currentTarget.valueAsNumber)}
                onDoubleClick={reset}
                onKeyDown={(e) => {
                  if (e.altKey && e.key === 'Home') {
                    e.preventDefault();
                    reset();
                  }
                }}
                title={
                  label + ' · ' + CONTROL_LABELS[target] + ' · double-click or Alt+Home to reset'
                }
              />
              {editing ? (
                <select
                  aria-label={label + ' assignment'}
                  value={target}
                  onChange={(e) => onAssign(index, e.currentTarget.value as ControlTarget)}
                >
                  {CONTROL_TARGETS.filter((t) => t === target || !patch.recordedBank || recordedControl(t)).map((t) => (
                    <option key={t} value={t}>
                      {CONTROL_LABELS[t]}
                    </option>
                  ))}
                </select>
              ) : (
                <label htmlFor={id}>{CONTROL_LABELS[target]}</label>
              )}
            </div>
          );
        })}
      </div>
    </details>
  );
}
