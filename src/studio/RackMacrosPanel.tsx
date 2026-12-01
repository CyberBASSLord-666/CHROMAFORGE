import { useState } from 'react';
import { reportLearnAction } from '../learn/model';
import { captureRackVariation, effectMacroOwners, RACK_MACRO_KEYS, rackTargets,
  type RackEffect, type RackMacro, type RackMacroKey, type RackMacroMapping, type TrackEffect } from './trackEffects';

export function RackMacrosPanel({ rack, display, graph, name, change, isAutomated }: {
  rack: RackEffect; display: RackEffect; graph: readonly TrackEffect[]; name: string;
  change: (patch: Partial<RackEffect>) => void; isAutomated?: (effectId: string, key: string) => boolean;
}) {
  const [selected, select] = useState<RackMacroKey>('macro1'), [targetKey, selectTarget] = useState(''),
    [variationId, selectVariation] = useState(''), [variationName, setVariationName] = useState('Variation 1');
  const owners = effectMacroOwners(graph), targets = rackTargets(rack);
  const configured = rack.macros?.find(macro => macro.key === selected);
  const macro: RackMacro = configured ?? { key: selected, name: 'Macro ' + (RACK_MACRO_KEYS.indexOf(selected) + 1), mappings: [] };
  const available = targets.filter(target => !owners.some(owner => owner.mapping.effectId === target.id && owner.mapping.key === target.definition.key));
  const chosen = available.find(target => target.id + '/' + target.definition.key === targetKey) ?? available[0];
  const variation = rack.variations?.find(item => item.id === variationId) ?? rack.variations?.[0];
  const configure = (next: RackMacro) => {
    change({ macros: [...(rack.macros ?? []).filter(item => item.key !== next.key), next] });
    reportLearnAction('rack-macro-mapped');
  };
  const mappingUpdate = (index: number, patch: Partial<RackMacroMapping>) => configure({ ...macro,
    mappings: macro.mappings.map((mapping, i) => i === index ? { ...mapping, ...patch } : mapping) });
  const moveVariation = (direction: -1 | 1) => {
    if (!variation) return;
    const variations = [...rack.variations!], index = variations.indexOf(variation);
    [variations[index], variations[index + direction]] = [variations[index + direction], variations[index]];
    change({ variations });
  };
  return <div className="rack-macros">
    <h4>Rack macros</h4>
    <p>Map one control to several parameters. Direct parameter automation takes priority during arrangement playback.</p>
    <div className="rack-macro-knobs">
      {RACK_MACRO_KEYS.map((key, index) => {
        const title = rack.macros?.find(m => m.key === key)?.name ?? 'Macro ' + (index + 1);
        const owner = owners.find(o => o.mapping.effectId === rack.id && o.mapping.key === key);
        const value = display[key] ?? 0.5;
        return <label className="track-effect-control" key={key}>
          <span>{title}</span><output>{Math.round(value * 100)}%</output>
          <input type="range" aria-label={title + ' on ' + name} min={0} max={100} step={1}
            disabled={!!owner} value={value * 100} onChange={event => {
              change({ [key]: event.currentTarget.valueAsNumber / 100 }); reportLearnAction('rack-macro-edited');
            }} />
          {owner && <small>{isAutomated?.(rack.id, key) ? 'Automation overrides ' : 'Controlled by '}{owner.macroName}</small>}
        </label>;
      })}
    </div>
    <label>Configure macro<select aria-label={'Configure rack macro on ' + name} value={selected}
      onChange={event => select(event.target.value as RackMacroKey)}>
      {RACK_MACRO_KEYS.map((key, i) => <option key={key} value={key}>{rack.macros?.find(m => m.key === key)?.name ?? 'Macro ' + (i + 1)}</option>)}
    </select></label>
    <label>Macro name<input aria-label={'Rack macro name on ' + name} maxLength={64} key={selected + '/' + macro.name}
      defaultValue={macro.name} onBlur={event => {
        const name = event.currentTarget.value.trim();
        if (name && name !== macro.name) configure({ ...macro, name }); else event.currentTarget.value = macro.name;
      }} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }} /></label>
    <label>Parameter to map<select aria-label={'Rack macro target on ' + name} value={chosen ? chosen.id + '/' + chosen.definition.key : ''}
      onChange={event => selectTarget(event.target.value)} disabled={!available.length}>
      {!available.length && <option value="">Add an effect or remove an existing mapping</option>}
      {available.map(target => <option key={target.id + '/' + target.definition.key} value={target.id + '/' + target.definition.key}>
        {target.name} · {target.definition.label}
      </option>)}
    </select></label>
    <button type="button" disabled={!chosen || macro.mappings.length >= 32} onClick={() => {
      if (chosen) configure({ ...macro, mappings: [...macro.mappings, { effectId: chosen.id, key: chosen.definition.key,
        min: chosen.definition.min, max: chosen.definition.max }] });
    }}>Map parameter</button>
    {macro.mappings.map((mapping, index) => {
      const target = targets.find(t => t.id === mapping.effectId && t.definition.key === mapping.key);
      if (!target) return null;
      const factor = target.definition.factor ?? 1;
      return <fieldset key={mapping.effectId + '/' + mapping.key}>
        <legend>{target.name} · {target.definition.label}</legend>
        {(['min', 'max'] as const).map(bound => <label key={bound}>{bound === 'min' ? 'At 0%' : 'At 100%'} ({target.definition.unit || 'value'})
          <input type="number" aria-label={macro.name + ' ' + bound + ' for ' + target.definition.label + ' on ' + name}
            key={mapping[bound]} defaultValue={mapping[bound] * factor} min={target.definition.min * factor}
            max={target.definition.max * factor} step="any" onBlur={event => {
              const raw = event.currentTarget.valueAsNumber / factor;
              if (!Number.isFinite(raw)) { event.currentTarget.value = String(mapping[bound] * factor); return; }
              mappingUpdate(index, { [bound]: Math.max(target.definition.min, Math.min(target.definition.max, raw)) });
            }} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
        </label>)}
        <div className="studio-actions"><button type="button" onClick={() => mappingUpdate(index, { min: mapping.max, max: mapping.min })}>Invert mapping</button>
          <button type="button" onClick={() => configure({ ...macro, mappings: macro.mappings.filter((_, i) => i !== index) })}>Remove mapping</button></div>
        {isAutomated?.(mapping.effectId, mapping.key) && <p>Arrangement automation overrides this mapping.</p>}
      </fieldset>;
    })}
    <h4>Macro variations</h4>
    <label>Variation name<input aria-label={'Rack variation name on ' + name} value={variationName} maxLength={64}
      onChange={event => setVariationName(event.target.value)} /></label>
    <button type="button" disabled={(rack.variations?.length ?? 0) >= 32 || !variationName.trim()} onClick={() => {
      const saved = captureRackVariation(display, variationName); change({ variations: [...(rack.variations ?? []), saved] });
      selectVariation(saved.id); reportLearnAction('rack-variation-saved');
    }}>Save macro variation</button>
    {variation && <>
      <label>Saved variation<select aria-label={'Rack variation on ' + name} value={variation.id} onChange={event => {
        selectVariation(event.target.value); setVariationName(rack.variations!.find(v => v.id === event.target.value)!.name);
      }}>{rack.variations!.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}</select></label>
      <div className="studio-actions">
        <button type="button" onClick={() => { change({ ...variation.values }); reportLearnAction('rack-variation-recalled'); }}>Recall variation</button>
        <button type="button" disabled={!variationName.trim()} onClick={() => change({ variations: rack.variations!.map(v =>
          v.id === variation.id ? { ...v, name: variationName.trim() } : v) })}>Rename variation</button>
        <button type="button" onClick={() => {
          change({ variations: rack.variations!.filter(v => v.id !== variation.id) }); selectVariation('');
        }}>Delete variation</button>
        <button type="button" disabled={rack.variations!.indexOf(variation) === 0} onClick={() => moveVariation(-1)}>Move variation earlier</button>
        <button type="button" disabled={rack.variations!.indexOf(variation) === rack.variations!.length - 1} onClick={() => moveVariation(1)}>Move variation later</button>
      </div>
    </>}
  </div>;
}
