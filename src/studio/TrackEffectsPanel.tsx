import { useState } from 'react';
import { reportLearnAction } from '../learn/model';
import { EFFECT_NAMES, MAX_TRACK_EFFECTS, MOTION_BEATS, newTrackEffect,
  type TrackEffect, type TrackEffectKind } from './trackEffects';

const empty: TrackEffect[] = [];
function Control({ label, value, min, max, step = 0.01, unit = '', change, logarithmic = false }: {
  label: string; value: number; min: number; max: number; step?: number; unit?: string;
  change: (v: number) => void; logarithmic?: boolean;
}) {
  return <label className="track-effect-control">
    <span>{label}{unit && ' (' + unit + ')'}</span>
    <input className="track-effect-number" type="number" aria-label={label + ' value'} key={value}
      min={min} max={max} step="any" defaultValue={Number(value.toFixed(2))}
      onBlur={e => {
        const n = e.currentTarget.valueAsNumber;
        const next = Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : value;
        e.currentTarget.value = String(Number(next.toFixed(2)));
        if (next !== value) change(next);
      }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } }} />
    <input type="range" aria-label={label} aria-valuetext={Number(value.toFixed(2)) + ' ' + unit}
      min={logarithmic ? 0 : min} max={logarithmic ? 1 : max} step={logarithmic ? 0.001 : step}
      value={logarithmic ? Math.log(value / min) / Math.log(max / min) : value}
      onChange={e => change(logarithmic
        ? Number((min * (max / min) ** e.currentTarget.valueAsNumber).toFixed(2))
        : e.currentTarget.valueAsNumber)} />
  </label>;
}

export function TrackEffectsPanel({ name, effects = empty, bypassed, change }: {
  name: string; effects?: TrackEffect[]; bypassed: boolean; change: (effects: TrackEffect[]) => void;
}) {
  const [open, setOpen] = useState(false), [selected, select] = useState(''),
    [kind, setKind] = useState<TrackEffectKind>('filter');
  const effect = effects.find(e => e.id === selected) ?? effects[0], index = effects.indexOf(effect);
  const commit = (next: TrackEffect[]) => { change(next); reportLearnAction('track-effect-edited'); };
  const update = (patch: Partial<TrackEffect>) => commit(effects.map(e =>
    e === effect ? { ...e, ...patch } as TrackEffect : e));
  const move = (direction: -1 | 1) => {
    const next = [...effects];
    [next[index], next[index + direction]] = [next[index + direction], next[index]];
    commit(next);
  };
  const label = (title: string) => title + ' on ' + name;
  return <details className="track-effects" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary aria-label={'Track effects on ' + name}>Track effects <small>{effects.length}/{MAX_TRACK_EFFECTS}</small></summary>
    {open && <div role="region" aria-label={'Effect chain for ' + name}>
      <p>Audio passes through these effects in order, after EQ and compression and before the track fader.</p>
      {bypassed && <p role="status">Channel devices are bypassed.</p>}
      <label>Add effect type<select aria-label={label('Add effect type')} value={kind}
        onChange={e => setKind(e.target.value as TrackEffectKind)}>
        {Object.entries(EFFECT_NAMES).map(([id, title]) => <option key={id} value={id}>{title}</option>)}
      </select></label>
      <button type="button" disabled={effects.length >= MAX_TRACK_EFFECTS}
        onClick={() => { const added = newTrackEffect(kind); select(added.id); commit([...effects, added]); }}>
        Add track effect
      </button>
      {effect ? <>
        <label>Edit effect<select aria-label={label('Edit track effect')} value={effect.id}
          onChange={e => select(e.target.value)}>
          {effects.map((e, i) => <option key={e.id} value={e.id}>
            {i + 1} · {EFFECT_NAMES[e.kind]}{e.enabled ? '' : ' · bypassed'}
          </option>)}
        </select></label>
        <fieldset><legend>{EFFECT_NAMES[effect.kind]}</legend>
          <label className="channel-switch"><input type="checkbox" aria-label={label('Bypass selected track effect')}
            checked={!effect.enabled} onChange={e => update({ enabled: !e.target.checked })} />Bypass this effect</label>
          {effect.kind === 'filter' && <>
            <label>Filter type<select aria-label={label('Track filter type')} value={effect.type}
              onChange={e => update({ type: e.target.value as typeof effect.type })}>
              <option value="lowpass">Low-pass</option><option value="highpass">High-pass</option>
              <option value="bandpass">Band-pass</option><option value="notch">Notch</option>
            </select></label>
            <Control label={label('Track filter frequency')} value={effect.frequency} min={20} max={20000}
              unit="Hz" logarithmic change={frequency => update({ frequency })} />
            <Control label={label('Track filter resonance')} value={effect.q} min={0.1} max={12}
              logarithmic unit="Q" change={q => update({ q })} />
          </>}
          {effect.kind === 'motion' && <>
            <label>Motion<select aria-label={label('Track motion mode')} value={effect.mode}
              onChange={e => update({ mode: e.target.value as typeof effect.mode })}>
              <option value="pan">Auto pan</option><option value="tremolo">Tremolo</option>
            </select></label>
            <label>Waveform<select aria-label={label('Track motion shape')} value={effect.shape}
              onChange={e => update({ shape: e.target.value as typeof effect.shape })}>
              <option value="sine">Sine</option><option value="triangle">Triangle</option>
            </select></label>
            <label className="channel-switch"><input type="checkbox" aria-label={label('Track motion tempo sync')}
              checked={effect.sync} onChange={e => update({ sync: e.target.checked })} />Sync to song tempo</label>
            {effect.sync ? <label>Cycle length<select aria-label={label('Track motion division')} value={effect.beats}
              onChange={e => update({ beats: Number(e.target.value) })}>
              {MOTION_BEATS.map(b => <option key={b} value={b}>{b} {b === 1 ? 'beat' : 'beats'}</option>)}
            </select></label> : <Control label={label('Track motion rate')} value={effect.rate}
              min={0.05} max={12} unit="Hz" logarithmic change={rate => update({ rate })} />}
            <Control label={label('Track motion depth')} value={effect.depth * 100} min={0} max={100}
              step={1} unit="%" change={depth => update({ depth: depth / 100 })} />
            <Control label={label('Track motion phase')} value={effect.phase} min={0} max={360}
              step={1} unit="°" change={phase => update({ phase })} />
          </>}
          {effect.kind === 'saturation' && <>
            <Control label={label('Saturation drive')} value={effect.drive} min={0} max={36}
              step={0.1} unit="dB" change={drive => update({ drive })} />
            <Control label={label('Saturation mix')} value={effect.mix * 100} min={0} max={100}
              step={1} unit="%" change={mix => update({ mix: mix / 100 })} />
            <Control label={label('Saturation output')} value={effect.output} min={-24} max={6}
              step={0.1} unit="dB" change={output => update({ output })} />
          </>}
          <div className="studio-actions">
            <button type="button" aria-label={label('Move effect earlier')} disabled={index === 0}
              onClick={() => move(-1)}>Move earlier</button>
            <button type="button" aria-label={label('Move effect later')} disabled={index === effects.length - 1}
              onClick={() => move(1)}>Move later</button>
            <button type="button" onClick={() => commit(effects.filter(e => e.id !== effect.id))}>Remove effect</button>
          </div>
        </fieldset>
      </> : <p>Add an effect to shape this track’s synth, drums or recorded sample.</p>}
    </div>}
  </details>;
}
