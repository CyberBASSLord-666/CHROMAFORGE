import { useEffect, useState } from 'react';
import type { Layer } from '../loop/phrase';
import {
  DEFAULT_LAYER,
  DEFAULT_NOTE,
  readLayerVariation,
  readNoteVariation,
  rulesForLayer,
  variedEvent,
  type LayerVariation,
} from '../loop/noteVariation';
import type { EditorNote } from './sequence';

interface Props {
  layer: Layer;
  selection: EditorNote[];
  locked: boolean;
  apply: (layer: Layer) => boolean;
}
export function NoteVariationPanel(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <details className="pe-variation" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Note chance &amp; velocity variation</summary>
      {open && <VariationBody {...props} />}
    </details>
  );
}
function VariationBody({ layer, selection, locked, apply }: Props) {
  const settings = layer.variation ?? DEFAULT_LAYER;
  const [chance, setChance] = useState(''),
    [velocity, setVelocity] = useState('');
  const [seed, setSeed] = useState('1'),
    [pass, setPass] = useState('0'),
    [evolve, setEvolve] = useState(false);
  const [status, setStatus] = useState('');
  useEffect(() => {
    const levels = selection.map((n) => n.variation ?? DEFAULT_NOTE);
    const first = levels[0];
    setChance(first && levels.every((s) => s.chance === first.chance) ? String(first.chance) : '');
    setVelocity(
      first && levels.every((s) => s.velocity === first.velocity) ? String(first.velocity) : '',
    );
    setSeed(String(settings.seed));
    setPass(String(settings.pass));
    setEvolve(settings.evolve);
  }, [selection, settings]);
  function commit(override?: Partial<LayerVariation>) {
    try {
      if (!seed.trim() || !pass.trim()) throw Error('Enter the seed and pass number.');
      const changed = readLayerVariation({
        seed: Number(seed),
        pass: Number(pass),
        evolve,
        ...override,
      });
      const indices = new Set(selection.map((n) => n.on));
      const events = layer.events.map((item, index) => {
        if (!indices.has(index)) return item;
        const old = item.variation ?? DEFAULT_NOTE;
        const v = readNoteVariation({
          chance: chance === '' ? old.chance : Number(chance),
          velocity: velocity === '' ? old.velocity : Number(velocity),
        });
        if (old.chance === (v?.chance ?? 100) && old.velocity === (v?.velocity ?? 0)) return item;
        const next = { ...item };
        delete next.variation;
        if (v) next.variation = v;
        return next;
      });
      if (
        events.every((item, i) => item === layer.events[i]) &&
        (changed?.seed ?? 1) === settings.seed &&
        (changed?.pass ?? 0) === settings.pass &&
        (changed?.evolve ?? false) === settings.evolve
      ) {
        setStatus('The selected notes already use these settings.');
        return;
      }
      const next = { ...layer, events };
      delete next.variation;
      if (changed) next.variation = changed;
      if (apply(next)) setStatus('Saved variation in one phrase edit.');
    } catch (e) {
      setStatus(e instanceof Error ? e.message : 'Could not apply variation.');
    }
  }
  const rules = rulesForLayer(layer);
  let sounding = 0,
    expected = 0,
    selectedLevel = 0;
  for (const note of selection) {
    const row = layer.events[note.on],
      played = variedEvent(row.event, rules?.get(row), 0);
    if (played?.type === 'noteOn') {
      sounding++;
      selectedLevel = Math.round(played.velocity * 127);
    }
    expected += (note.variation?.chance ?? 100) / 100;
  }
  return (
    <div className="pe-variation-body">
      <p>
        Use Transform scope above to choose notes. The seed and pass apply to this layer. Empty
        chance or velocity fields keep mixed values.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          commit();
        }}
      >
        <fieldset disabled={locked || !selection.length}>
          <legend>Selected notes</legend>
          <div className="pe-variation-fields">
            <label>
              Play chance (%)
              <input
                type="number"
                min={0}
                max={100}
                step={1}
                value={chance}
                placeholder="Mixed"
                onChange={(e) => setChance(e.target.value)}
              />
            </label>
            <label>
              Velocity variation (± MIDI)
              <input
                type="number"
                min={0}
                max={127}
                step={1}
                value={velocity}
                placeholder="Mixed"
                onChange={(e) => setVelocity(e.target.value)}
              />
            </label>
          </div>
        </fieldset>
        <fieldset disabled={locked || !selection.length}>
          <legend>Layer sequence</legend>
          <div className="pe-variation-fields">
            <label>
              Variation seed
              <input
                type="number"
                min={0}
                max={4294967295}
                step={1}
                required
                value={seed}
                onChange={(e) => setSeed(e.target.value)}
              />
            </label>
            <label>
              Variation pass
              <input
                type="number"
                min={0}
                max={65535}
                step={1}
                required
                value={pass}
                onChange={(e) => setPass(e.target.value)}
              />
            </label>
            <label>
              Repeat behavior
              <select
                value={evolve ? 'evolve' : 'fixed'}
                onChange={(e) => setEvolve(e.target.value === 'evolve')}
              >
                <option value="fixed">Repeat this pass</option>
                <option value="evolve">Advance with song cycles</option>
              </select>
            </label>
          </div>
          <div className="pe-bar">
            <button type="submit">Apply note variation</button>
            <button type="button" onClick={() => commit({ pass: (settings.pass + 1) % 65536 })}>
              Next variation pass
            </button>
            <button
              type="button"
              onClick={() => {
                const seed = crypto.getRandomValues(new Uint32Array(1))[0];
                commit({ seed: seed === settings.seed ? (seed + 1) >>> 0 : seed });
              }}
            >
              New variation seed
            </button>
          </div>
        </fieldset>
      </form>
      <output aria-label="Resolved note variation">
        Pass {settings.pass} · {sounding} of {selection.length} attacks
        {selection.length === 1 && sounding ? ' · velocity ' + selectedLevel : ''} · expected{' '}
        {Number(expected.toFixed(2))} per pass
      </output>
      {status && <p role="status">{status}</p>}
    </div>
  );
}
