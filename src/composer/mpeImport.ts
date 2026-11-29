import { MPE_AUTOMATION_CC } from '../loop/mpeFile';
import { MpeReceiver } from '../midi/mpe';
import { DEFAULT_MPE } from '../midi/settings';
import { decodeMidi } from '../midi/protocol';
import { chaseLayer } from '../studio/chase';
import type { SceneBoundary } from '../studio/continuity';
import type { Layer, TimedEvent } from '../loop/phrase';
import { MAX_EVENTS } from '../loop/phrase';
import type { ControlTarget, PerformanceEvent } from '../model/types';
import type { MidiMessage, MidiPart } from './midiImport';

const declaredCC = new Map(
  Object.entries(MPE_AUTOMATION_CC).map(([target, cc]) => [cc, target as ControlTarget]),
);
const generalCC = new Map<number, ControlTarget>([
  [71, 'resonance'],
  [91, 'reverb'],
  [93, 'chorus'],
]);

/** Group the performance by declared port and MPE zone, even when a type-1 file
 * puts zone setup, notes and expression on different tracks. Keep raw SMF messages intact. */
export function mpeParts(parts: MidiPart[]): MidiPart[] {
  if (!parts.some((p) => p.messages.some((m) => m.kind === 11 && m.a === 100 && m.b === 6)))
    return parts;
  const zones = new Map<string, MidiPart>();
  const taken = new Set<MidiMessage>();
  const byPort = new Map<number, { m: MidiMessage; p: MidiPart }[]>();
  for (const p of parts)
    for (const m of p.messages) {
      const port = m.port ?? 0,
        rows = byPort.get(port) ?? [];
      rows.push({ m, p });
      byPort.set(port, rows);
    }
  const controlTracks = new Set(
    parts.filter((p) => !p.messages.some((m) => m.kind === 9 && m.b > 0)),
  );
  let expanded = 0;
  for (const [port, rows] of byPort) {
    rows.sort(
      (l, r) =>
        l.m.beat - r.m.beat || Number(controlTracks.has(r.p)) - Number(controlTracks.has(l.p)),
    );
    let beat = 0,
      keyUpBeat: number | undefined;
    const attacks = new Map<string, number>();
    function group(source: string) {
      let p = zones.get(source);
      if (!p) {
        const side = source.endsWith(':upper') ? 'Upper' : 'Lower';
        p = {
          name: 'MPE ' + side + ' Zone',
          messages: [],
          port,
          mpeEvents: [],
          mpeManager: side === 'Upper' ? 15 : 0,
        };
        zones.set(source, p);
      }
      return p;
    }
    function emit(event: PerformanceEvent) {
      if (++expanded > 350000)
        throw Error(
          'The MPE file contains too much independent note expression. Choose a shorter performance.',
        );
      if (event.type === 'noteOn') attacks.set(event.id, beat);
      const when =
        event.type === 'noteOff' && keyUpBeat !== undefined
          ? Math.max(attacks.get(event.id) ?? beat, keyUpBeat)
          : beat;
      if (event.type === 'noteOff') attacks.delete(event.id);
      group(event.source).mpeEvents!.push({ beat: when, event });
    }
    const receiver = new MpeReceiver({
      emit,
      clear: () => {},
      changed: () => {},
      cc: (source, _channel, cc, value) => {
        if (cc === 1) emit({ type: 'mod', source, value: value / 127 });
        else {
          const target = generalCC.get(cc);
          if (target) emit({ type: 'automation', source, target, value: value / 127 });
        }
      },
    });
    receiver.configure('file-' + port, { ...DEFAULT_MPE, mode: 'auto' });
    for (const { m, p } of rows) {
      beat = m.beat;
      keyUpBeat = m.keyUpBeat;
      const match = () =>
        receiver
          .describe()
          .find((z) => (z.side === 'lower' ? m.channel <= z.members : m.channel >= 15 - z.members));
      const before = match();
      const special =
        before &&
        m.channel === before.manager - 1 &&
        p.automationCCs?.includes(m.a) &&
        m.kind === 11
          ? declaredCC.get(m.a)
          : undefined;
      const msg = decodeMidi([m.kind * 16 + m.channel, m.a, m.b]);
      if (special)
        emit({
          type: 'automation',
          source: 'mpe:file-' + port + ':' + before!.side,
          target: special,
          value: m.b / 127,
        });
      else if (msg) receiver.handle(msg);
      const zone = before ?? match();
      if (!zone) continue;
      const part = group('mpe:file-' + port + ':' + zone.side);
      if (m.kind === 9 && m.b > 0 && part.index === undefined) {
        part.name = p.name;
        part.index = p.index;
      }
      if (p.automationCCs?.some((cc) => !part.automationCCs?.includes(cc)))
        part.automationCCs = Array.from(
          new Set([...(part.automationCCs ?? []), ...p.automationCCs]),
        );
      part.messages.push(m);
      taken.add(m);
    }
  }
  if (!taken.size) return parts;
  for (const p of zones.values()) p.mpeEvents!.sort((a, b) => a.beat - b.beat);
  const ordinary = parts
    .map((p) => ({ ...p, messages: p.messages.filter((m) => !taken.has(m)) }))
    .filter((p) => p.messages.length);
  return [
    ...ordinary,
    ...Array.from(zones.values()).filter((p) =>
      p.mpeEvents!.some((row) => row.event.type === 'noteOn'),
    ),
  ];
}

export function mpeWindowReader(part: MidiPart, pi: number) {
  const layer: Layer = { id: 'midi-track-' + pi, events: part.mpeEvents! };
  return (
    start: number,
    length: number,
    preserveTail = false,
    limit = MAX_EVENTS,
    includeEnd = false,
  ) => {
    const events: TimedEvent[] = [],
      end = start + length,
      down = new Map<string, Extract<PerformanceEvent, { type: 'noteOn' }>>();
    const sustained = new Set<string>(),
      sounding = new Set<string>();
    let reattacks = 0,
      expressionChanges = false;
    const push = (beat: number, e: PerformanceEvent) => {
      if (events.length >= limit)
        throw Error(
          'The selected MPE passage exceeds the phrase event limit. Import a shorter section.',
        );
      events.push({ beat, event: e });
      if (e.type === 'noteOn') {
        down.set(e.id, e);
        sounding.add(e.id);
      }
      if (e.type === 'noteOff') {
        down.delete(e.id);
        if (!sustained.has(e.source)) sounding.delete(e.id);
      }
      if (e.type === 'sustain') {
        if (e.value >= 0.5) sustained.add(e.source);
        else {
          sustained.delete(e.source);
          for (const id of sounding) if (!down.has(id)) sounding.delete(id);
        }
      }
    };
    const seed = chaseLayer(layer, start, 0);
    const downBefore = new Set<string>(),
      latched = new Map<string, string>(),
      pedal = new Set<string>();
    const ended = new Set<string>();
    for (const e of seed) {
      if (e.type === 'sustain' && e.value >= 0.5) pedal.add(e.source);
      if (e.type === 'noteOn') downBefore.add(e.id);
      if (e.type === 'noteOff') {
        downBefore.delete(e.id);
        latched.set(e.id, e.source);
      }
    }
    // Inspect simultaneous key/pedal releases before seeding an independently playable
    // clip. Restore the underlying releases from continuity when adjacent scenes link.
    if (start > 0)
      for (const row of layer.events) {
        if (row.beat < start) continue;
        if (row.beat > start) break;
        const e = row.event;
        if (e.type === 'noteOff' && downBefore.has(e.id)) {
          if (pedal.has(e.source)) latched.set(e.id, e.source);
          else ended.add(e.id);
        }
        if (e.type === 'sustain') {
          if (e.value >= 0.5) pedal.add(e.source);
          else {
            pedal.delete(e.source);
            for (const [id, source] of latched) if (source === e.source) ended.add(id);
          }
        }
      }
    for (const e of seed) {
      if ('id' in e && ended.has(e.id)) continue;
      push(0, e);
      if (e.type === 'noteOn') reattacks++;
    }
    const boundary: SceneBoundary = { seed: events.length, tail: 0, releases: [] };
    for (const row of layer.events) {
      if (row.beat < start) continue;
      const e = row.event,
        tail = row.beat >= end;
      if (tail && ((!preserveTail && (!includeEnd || row.beat > end)) || row.beat > end + length))
        break;
      if (tail && (e.type === 'noteOn' || (e.type === 'sustain' && e.value >= 0.5))) continue;
      if (e.type === 'noteOff' && !down.has(e.id)) {
        if (row.beat === start && downBefore.has(e.id) && ended.has(e.id))
          boundary.releases.push({ before: events.length - boundary.seed, event: e });
        continue;
      }
      if (e.type === 'noteExpression' && !sounding.has(e.id)) continue;
      if (e.type !== 'noteOn' && e.type !== 'noteOff') expressionChanges = true;
      push(row.beat - start, e);
    }
    const close = preserveTail ? Math.max(length, events.at(-1)?.beat ?? 0) : length;
    const before = events.length;
    for (const e of down.values())
      push(close, { type: 'noteOff', source: e.source, note: e.note, id: e.id });
    for (const source of sustained) push(close, { type: 'sustain', source, value: 0 });
    boundary.tail = events.length - before;
    return { layer: { ...layer, events }, reattacks, expressionChanges, boundary };
  };
}
