import { rulesForLayer, variedEvent } from '../loop/noteVariation';
import type { Layer } from '../loop/phrase';
import type { PerformanceEvent } from '../model/types';

type Attack = Extract<PerformanceEvent, { type: 'noteOn' }>;
type Finger = {
  on: Attack;
  points: Map<string, Extract<PerformanceEvent, { type: 'noteExpression' }>>;
};
/** Restore source-wide state before attacks and per-note controls only after their own
 * voice exists. A pedal-held key retains its own controls across a seek. */
export function chaseLayer(layer: Layer, offset: number, cycle: number): PerformanceEvent[] {
  if (offset <= 0) return [];
  const states = new Map<
    string,
    {
      expression: Map<string, PerformanceEvent>;
      down: Map<string, Finger>;
      latched: Map<string, Finger>;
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
      s = { expression: new Map(), down: new Map(), latched: new Map(), pedal: false };
      states.set(e.source, s);
    }
    if (e.type === 'noteOn') s.down.set(e.id, { on: e, points: new Map() });
    else if (e.type === 'noteOff') {
      const finger = s.down.get(e.id);
      if (finger && s.pedal) s.latched.set(e.id, finger);
      s.down.delete(e.id);
    } else if (e.type === 'noteExpression') {
      const finger = s.down.get(e.id) ?? s.latched.get(e.id);
      finger?.points.set(e.dimension, e);
    } else {
      const property =
        e.type === 'automation'
          ? e.target
          : e.type === 'zoneExpression'
            ? e.dimension
            : (e.note ?? '');
      s.expression.set(e.type + '/' + property, e);
      if (e.type === 'sustain') {
        s.pedal = e.value >= 0.5;
        if (!s.pedal) s.latched.clear();
      }
    }
  }
  const result: PerformanceEvent[] = [];
  for (const s of states.values()) {
    result.push(...s.expression.values());
    for (const { on, points } of s.latched.values())
      result.push(on, ...points.values(), {
        type: 'noteOff',
        source: on.source,
        id: on.id,
        note: on.note,
      });
    for (const { on, points } of s.down.values()) result.push(on, ...points.values());
  }
  return result;
}
