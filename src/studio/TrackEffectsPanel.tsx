import { useState } from 'react';
import './effect-rack.css';
import { RackMacrosPanel } from './RackMacrosPanel';
import { reportLearnAction } from '../learn/model';
import { EFFECT_NAMES, MAX_TRACK_EFFECTS, MAX_RACK_CHAINS, MAX_EFFECT_DEPTH, MAX_EFFECT_UNITS,
  MOTION_BEATS, newTrackEffect, newEffectChain, effectParameterDescriptors, getEffectParameter,
  parseTrackEffects, countTrackEffects, effectiveTrackEffects, effectMacroOwners, findTrackEffect, pruneEffectMappings,
  RACK_MACRO_KEYS, type EffectChain, type TrackEffect, type TrackEffectKind } from './trackEffects';

const empty: TrackEffect[] = [];
function Control({ label, value, min, max, step = 0.01, unit = '', change, logarithmic = false, disabled = false }: {
  label: string; value: number; min: number; max: number; step?: number; unit?: string;
  change: (v: number) => void; logarithmic?: boolean;
  disabled?: boolean;
}) {
  return <label className="track-effect-control">
    <span>{label}{unit && ' (' + unit + ')'}</span>
    <input className="track-effect-number" type="number" aria-label={label + ' value'} key={value}
      min={min} max={max} step="any" defaultValue={Number(value.toFixed(2))} disabled={disabled}
      onBlur={e => {
        const n = e.currentTarget.valueAsNumber;
        const next = Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : value;
        e.currentTarget.value = String(Number(next.toFixed(2)));
        if (next !== value) change(next);
      }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } }} />
    <input type="range" aria-label={label} aria-valuetext={Number(value.toFixed(2)) + ' ' + unit}
      disabled={disabled}
      min={logarithmic ? 0 : min} max={logarithmic ? 1 : max} step={logarithmic ? 0.001 : step}
      value={logarithmic ? Math.log(value / min) / Math.log(max / min) : value}
      onChange={e => change(logarithmic
        ? Number((min * (max / min) ** e.currentTarget.valueAsNumber).toFixed(2))
        : e.currentTarget.valueAsNumber)} />
  </label>;
}

export function TrackEffectsPanel({ name, effects = empty, bypassed, change, onGesture, depth = 0, isAutomated, graph }: {
  name: string; effects?: TrackEffect[]; bypassed: boolean; change: (effects: TrackEffect[]) => void;
  onGesture?: (effectId: string, key: string, value: number) => void; depth?: number;
  isAutomated?: (effectId: string, key: string) => boolean;
  graph?: readonly TrackEffect[];
}) {
  const [open, setOpen] = useState(false), [selected, select] = useState(''),
    [kind, setKind] = useState<TrackEffectKind>('filter'), [error, setError] = useState('');
  const raw = effects.find(e => e.id === selected) ?? effects[0], index = effects.indexOf(raw), fullGraph = graph ?? effects;
  const effect = raw ? findTrackEffect(effectiveTrackEffects(fullGraph, isAutomated), raw.id) ?? raw : undefined;
  const sourceRack = raw?.kind === 'rack' ? raw : undefined;
  const owners = effectMacroOwners(fullGraph);
  const mapped = (key: string, id = effect?.id) => owners.some(owner => owner.mapping.effectId === id && owner.mapping.key === key);
  const commit = (next: TrackEffect[]) => {
    next = pruneEffectMappings(next);
    try { parseTrackEffects(next); } catch (error) { setError((error as Error).message); return; }
    setError(''); change(next); reportLearnAction('track-effect-edited');
    if (effect?.kind === 'rack' || next.some(e => e.kind === 'rack')) reportLearnAction('effect-rack-edited');
    const changed = next.find(e => !effects.some(old => old.id === e.id)) ?? effect;
    if (changed && ['delay', 'chorus', 'reverb', 'compressor', 'gate'].includes(changed.kind)) {
      const actions = { delay: 'delay-effect-edited', chorus: 'chorus-effect-edited', reverb: 'reverb-effect-edited',
        compressor: 'compressor-effect-edited', gate: 'gate-effect-edited' } as const;
      reportLearnAction(actions[changed.kind as keyof typeof actions]);
    }
  };
  const update = (patch: Partial<TrackEffect>) => {
    for (const [key, value] of Object.entries(patch)) if (typeof value === 'number') onGesture?.(raw.id, key, value);
    commit(effects.map(e => e.id === raw.id ? { ...e, ...patch } as TrackEffect : e));
  };
  const updateChain = (id: string, patch: Partial<EffectChain>) => {
    if (!sourceRack) return;
    for (const key of ['gain', 'pan'] as const) if (patch[key] !== undefined) onGesture?.(id, key, patch[key]!);
    update({ chains: sourceRack.chains.map(chain => chain.id === id ? { ...chain, ...patch } : chain) });
  };
  const move = (direction: -1 | 1) => {
    const next = [...effects];
    [next[index], next[index + direction]] = [next[index + direction], next[index]];
    commit(next);
  };
  const label = (title: string) => title + ' on ' + name;
  return <details className="track-effects" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary aria-label={'Track effects on ' + name}>Track effects <small>{effects.length}/{MAX_TRACK_EFFECTS}</small></summary>
    {open && <div role="region" aria-label={'Effect chain for ' + name}>
      <p>{depth ? 'Audio passes through this branch’s effects in order.' :
        'Audio passes through these effects in order, after EQ and compression and before the track fader.'}</p>
      {bypassed && <p role="status">Channel devices are bypassed.</p>}
      {error && <p role="alert">{error}</p>}
      <label>Add effect type<select aria-label={label('Add effect type')} value={kind}
        onChange={e => setKind(e.target.value as TrackEffectKind)}>
        {Object.entries(EFFECT_NAMES).map(([id, title]) => <option key={id} value={id}
          disabled={id === 'rack' && depth >= MAX_EFFECT_DEPTH}>{title}</option>)}
      </select></label>
      <button type="button" disabled={effects.length >= MAX_TRACK_EFFECTS || countTrackEffects(effects) >= MAX_EFFECT_UNITS ||
        (kind === 'rack' && depth >= MAX_EFFECT_DEPTH)}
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
          {owners.filter(owner => owner.mapping.effectId === effect.id).map(owner => <p key={owner.mapping.key}>
            {effectParameterDescriptors(effect).find(p => p.key === owner.mapping.key)?.label}: {isAutomated?.(effect.id, owner.mapping.key)
              ? 'Arrangement automation overrides ' : 'Controlled by '}{owner.macroName}. Edit the macro to change its mapped value.
          </p>)}
          <label className="channel-switch"><input type="checkbox" aria-label={label('Bypass selected track effect')}
            checked={!effect.enabled} onChange={e => update({ enabled: !e.target.checked })} />Bypass this effect</label>
          {effect.kind === 'filter' && <>
            <label>Filter type<select aria-label={label('Track filter type')} value={effect.type}
              onChange={e => update({ type: e.target.value as typeof effect.type })}>
              <option value="lowpass">Low-pass</option><option value="highpass">High-pass</option>
              <option value="bandpass">Band-pass</option><option value="notch">Notch</option>
            </select></label>
            <Control label={label('Track filter frequency')} value={effect.frequency} min={20} max={20000}
              disabled={mapped('frequency')}
              unit="Hz" logarithmic change={frequency => update({ frequency })} />
            <Control label={label('Track filter resonance')} value={effect.q} min={0.1} max={12}
              disabled={mapped('q')}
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
              disabled={mapped('beats')}
              onChange={e => update({ beats: Number(e.target.value) })}>
              {!(MOTION_BEATS as readonly number[]).includes(effect.beats) && <option value={effect.beats}>{effect.beats.toFixed(2)} beats · macro</option>}
              {MOTION_BEATS.map(b => <option key={b} value={b}>{b} {b === 1 ? 'beat' : 'beats'}</option>)}
            </select></label> : <Control label={label('Track motion rate')} value={effect.rate}
              disabled={mapped('rate')}
              min={0.05} max={12} unit="Hz" logarithmic change={rate => update({ rate })} />}
            <Control label={label('Track motion depth')} value={effect.depth * 100} min={0} max={100}
              disabled={mapped('depth')}
              step={1} unit="%" change={depth => update({ depth: depth / 100 })} />
            <Control label={label('Track motion phase')} value={effect.phase} min={0} max={360}
              disabled={mapped('phase')}
              step={1} unit="°" change={phase => update({ phase })} />
          </>}
          {effect.kind === 'saturation' && <>
            <Control label={label('Saturation drive')} value={effect.drive} min={0} max={36}
              disabled={mapped('drive')}
              step={0.1} unit="dB" change={drive => update({ drive })} />
            <Control label={label('Saturation mix')} value={effect.mix * 100} min={0} max={100}
              disabled={mapped('mix')}
              step={1} unit="%" change={mix => update({ mix: mix / 100 })} />
            <Control label={label('Saturation output')} value={effect.output} min={-24} max={6}
              disabled={mapped('output')}
              step={0.1} unit="dB" change={output => update({ output })} />
          </>}
          {effect.kind === 'delay' && <label className="channel-switch"><input type="checkbox"
            aria-label={label('Delay tempo sync')} checked={effect.sync}
            onChange={e => update({ sync: e.target.checked })} />Sync delay to song tempo</label>}
          {!['filter', 'motion', 'saturation'].includes(effect.kind) && effectParameterDescriptors(effect)
            .filter(p => effect.kind !== 'rack' || !(RACK_MACRO_KEYS as readonly string[]).includes(p.key))
            .filter(p => effect.kind !== 'delay' || (p.key !== 'beats' || effect.sync) && (p.key !== 'time' || !effect.sync))
            .map(p => {
              const value = getEffectParameter(effect, p.key)!, factor = p.factor ?? 1;
              return p.values ? <label key={p.key}>{p.label}<select aria-label={label(p.label)} value={value} disabled={mapped(p.key)}
                onChange={e => update({ [p.key]: Number(e.target.value) } as Partial<TrackEffect>)}>
                {!p.values.includes(value) && <option value={value}>{value.toFixed(2)} {p.unit} · macro</option>}
                {p.values.map(value => <option key={value} value={value}>{value} {p.unit}</option>)}
              </select></label> : <Control key={p.key} label={label(p.label)} value={value * factor}
                min={p.min * factor} max={p.max * factor} step={p.step * factor} unit={p.unit} logarithmic={p.scale === 'log'}
                disabled={mapped(p.key)}
                change={value => update({ [p.key]: value / factor } as Partial<TrackEffect>)} />;
            })}
          {effect.kind === 'compressor' && <p>Attack controls how quickly gain reduction develops. This compressor keeps the first transient and adds no lookahead delay.</p>}
          {effect.kind === 'rack' && <>
            <RackMacrosPanel rack={sourceRack!} display={effect} graph={fullGraph} name={name} change={update} isAutomated={isAutomated} />
            <p>Branches receive the same input and mix together. Their levels add; start at 50% each for two unprocessed branches.</p>
            {effect.chains.map((chain, chainIndex) => <fieldset key={chain.id}>
              <legend>Branch {chainIndex + 1} · {chain.name}</legend>
              <label>Branch name<input aria-label={label('Branch ' + (chainIndex + 1) + ' name')}
                value={chain.name} maxLength={64} onChange={e => {
                  if (e.target.value.trim()) updateChain(chain.id, { name: e.target.value });
                }} /></label>
              <label className="channel-switch"><input type="checkbox"
                aria-label={label('Mute branch ' + (chainIndex + 1))} checked={!chain.enabled}
                onChange={e => updateChain(chain.id, { enabled: !e.target.checked })} />Mute branch</label>
              {owners.filter(owner => owner.mapping.effectId === chain.id).map(owner => <p key={owner.mapping.key}>
                Branch {owner.mapping.key === 'gain' ? 'level' : 'pan'}: {isAutomated?.(chain.id, owner.mapping.key)
                  ? 'Arrangement automation overrides ' : 'Controlled by '}{owner.macroName}. Edit the macro to change its mapped value.
              </p>)}
              <Control label={label('Branch ' + (chainIndex + 1) + ' level')} value={chain.gain * 100}
                disabled={mapped('gain', chain.id)}
                min={0} max={200} step={1} unit="%" change={gain => updateChain(chain.id, { gain: gain / 100 })} />
              <Control label={label('Branch ' + (chainIndex + 1) + ' pan')} value={chain.pan}
                disabled={mapped('pan', chain.id)}
                min={-1} max={1} step={0.01} change={pan => updateChain(chain.id, { pan })} />
              <TrackEffectsPanel name={name + ' · ' + chain.name} effects={sourceRack!.chains.find(c => c.id === chain.id)!.effects}
                bypassed={bypassed || !effect.enabled || !chain.enabled} depth={depth + 1} onGesture={onGesture}
                isAutomated={isAutomated}
                graph={fullGraph}
                change={effects => updateChain(chain.id, { effects })} />
              <button type="button" disabled={effect.chains.length === 1}
                aria-label={label('Remove branch ' + (chainIndex + 1))}
                onClick={() => update({ chains: sourceRack!.chains.filter(c => c.id !== chain.id) })}>Remove branch</button>
            </fieldset>)}
            <button type="button" disabled={effect.chains.length >= MAX_RACK_CHAINS} onClick={() =>
              update({ chains: [...sourceRack!.chains, newEffectChain('Chain ' + (effect.chains.length + 1), 0.5)] })}>Add parallel branch</button>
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
