import { rulesForLayer, variedEvent } from '../loop/noteVariation';
import type { Layer } from '../loop/phrase';
import type { PerformanceEvent } from '../model/types';

type Attack = Extract<PerformanceEvent, { type: 'noteOn' }>;
/** Recreate the musical state just before a source offset. Pending physical keys
 * and pedal-held releases both need to survive seeking into the middle of a note. */
export function chaseLayer(layer: Layer, offset: number, cycle: number): PerformanceEvent[] {
  if (offset <= 0) return [];
  const states = new Map<
    string,
    {
      expression: Map<string, PerformanceEvent>;
      down: Map<string, Attack>;
      latched: Attack[];
      pedal: boolean;
    }
  >();
  const rules = rulesForLayer(layer);
  for (const row of layer.events) {
    if (row.beat >= offset - 1e-7) break;
    const e = variedEvent(row.event, rules?.get(row), cycle);
    if (!e) continue;
    let s = states.get(e.source);
    if (!s) {
      s = { expression: new Map(), down: new Map(), latched: [], pedal: false };
      states.set(e.source, s);
    }
    if (e.type === 'noteOn') s.down.set(e.id, e);
    else if (e.type === 'noteOff') {
      const on = s.down.get(e.id);
      if (on && s.pedal) s.latched.push(on);
      s.down.delete(e.id);
    } else {
      s.expression.set(e.type + '/' + (e.type === 'automation' ? e.target : (e.note ?? '')), e);
      if (e.type === 'sustain') {
        s.pedal = e.value >= 0.5;
        if (!s.pedal) s.latched = [];
      }
    }
  }
  const result: PerformanceEvent[] = [];
  for (const s of states.values()) {
    result.push(...s.expression.values());
    for (const on of s.latched) {
      result.push(on, { type: 'noteOff', source: on.source, id: on.id, note: on.note });
    }
    result.push(...s.down.values());
  }
  return result;
}
