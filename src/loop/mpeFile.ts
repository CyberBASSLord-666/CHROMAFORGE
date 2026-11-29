import { expressionBytes, resetMember, selectRpn } from '../midi/mpeWire';
import {
  ascii,
  EXPORT_CC,
  setBendRange,
  Track,
  trackName,
  writeMessage,
  type PartEvent,
} from './smf';

export const MPE_AUTOMATION_CC = { ...EXPORT_CC, cutoff: 14 }; // CC74 is reserved for MPE slide.

type Dimension = 'pitch' | 'pressure' | 'slide';
type Address = { bank: number; channel: number; note: number; down: boolean };
type WireEvent = PartEvent & { originalKeyUp?: number };
type Routed = { item: WireEvent; channel: number };
// Text metadata is optional to other MIDI readers. The ordinary wire performance is complete.
export const MPE_KEYUP_TAG = 'CHROMAFORGE MPE key-up v1 ';

export const usesMpe = (events: PartEvent[]) =>
  events.some(({ event }) => event.type === 'noteExpression' || event.type === 'zoneExpression');

function expression(
  track: Track,
  tick: number,
  channel: number,
  dimension: Dimension,
  value: number,
  range: number,
) {
  track.event(tick, expressionBytes(channel, dimension, value, range));
}

/** Quantized input may put a staccato release on its own attack tick. Give each
 * gesture an independent identity before shifting that release by one wire tick. */
function wireOrder(events: PartEvent[]) {
  const gestures = new Map<string, { id: string; tick: number }>();
  const releases = new Map<string, WireEvent>();
  let serial = 0;
  const ordered = events.map((item, order): WireEvent => {
    const event = item.event;
    if (event.type === 'noteOn') gestures.set(event.id, { id: String(++serial), tick: item.tick });
    if (event.type === 'noteOn' || event.type === 'noteOff' || event.type === 'noteExpression') {
      const gesture = gestures.get(event.id);
      if (gesture) {
        const row: WireEvent = {
          ...item,
          order,
          event: { ...event, id: gesture.id },
          tick: event.type === 'noteOff' ? Math.max(item.tick, gesture.tick + 1) : item.tick,
        };
        if (event.type === 'noteOff') releases.set(gesture.id, row);
        if (event.type === 'noteExpression') {
          const release = releases.get(gesture.id);
          if (release) {
            // Receivers generally freeze a member at wire key-up. During sustain,
            // keep it depressed through its final edited point before releasing.
            release.originalKeyUp ??= release.tick;
            release.tick = Math.max(release.tick, row.tick);
            release.order = order + 0.25;
          }
        }
        return row;
      }
    }
    return { ...item, order };
  });
  return ordered.sort((a, b) => a.tick - b.tick || a.order - b.order);
}

/** A physical MPE zone occupies its own port. Keep each member reserved through pedal-up
 * so a retrigger or a bend on a new key cannot change a sounding released voice. */
export function mpeTracks(
  events: PartEvent[],
  firstPort: number,
  name: string,
  patchBend: number,
  setup?: (track: Track, master: number) => void,
): Track[] {
  const active = new Map<string, Address>();
  const banks: { used: Set<number>; size: number; notes: Routed[] }[] = [];
  const common: WireEvent[] = [];
  let pedal = false,
    memberRange = 48,
    masterRange = Math.max(2, Math.ceil(patchBend));
  let wheelPitch = 0,
    zonePitch = 0,
    channelPressure = 0,
    zonePressure = 0;
  function release(id: string, a: Address) {
    banks[a.bank].used.delete(a.channel);
    active.delete(id);
  }
  for (const [order, old] of wireOrder(events).entries()) {
    const item = { ...old, order },
      e = item.event;
    if (e.type === 'noteOn') {
      let bank = banks.findIndex((b) => b.used.size < 15);
      if (bank < 0) {
        bank = banks.length;
        if (firstPort + bank > 127)
          throw Error('This performance exceeds the 128 MIDI port limit.');
        banks.push({ used: new Set(), size: 0, notes: [] });
      }
      const b = banks[bank];
      let channel = 1;
      while (b.used.has(channel)) channel++;
      b.used.add(channel);
      b.size = Math.max(b.size, channel);
      active.set(e.id, { bank, channel, note: e.note, down: true });
      b.notes.push({ item, channel });
    } else if (e.type === 'noteOff' || e.type === 'noteExpression') {
      const a = active.get(e.id);
      if (!a) continue;
      banks[a.bank].notes.push({ item, channel: a.channel });
      if (e.type === 'noteOff') {
        a.down = false;
        if (!pedal) release(e.id, a);
      } else if (e.dimension === 'pitch')
        memberRange = Math.max(memberRange, Math.ceil(Math.abs(e.value)));
    } else {
      if (e.type === 'bend' || (e.type === 'zoneExpression' && e.dimension === 'pitch')) {
        if (e.type === 'bend') wheelPitch = e.value * patchBend;
        else zonePitch = e.value;
        const value = wheelPitch + zonePitch;
        common.push({
          ...item,
          event: { type: 'zoneExpression', source: e.source, dimension: 'pitch', value },
        });
        masterRange = Math.max(masterRange, Math.ceil(Math.abs(value)));
      } else if (
        (e.type === 'pressure' && e.note === undefined) ||
        (e.type === 'zoneExpression' && e.dimension === 'pressure')
      ) {
        if (e.type === 'pressure') channelPressure = e.value;
        else zonePressure = e.value;
        common.push({
          ...item,
          event: {
            type: 'zoneExpression',
            source: e.source,
            dimension: 'pressure',
            value: Math.max(channelPressure, zonePressure),
          },
        });
      } else common.push(item);
      if (e.type === 'sustain') {
        pedal = e.value >= 0.5;
        if (!pedal) for (const [id, a] of active) if (!a.down) release(id, a);
      }
    }
  }
  if (memberRange > 96 || masterRange > 96)
    throw Error('An MPE MIDI pitch lane supports up to 96 semitones in either direction.');
  if (common.length * banks.length + events.length > 250000)
    throw Error('Thin dense MPE automation or split the MIDI export into shorter parts.');
  return banks.map((b, idx) => {
    const track = new Track();
    trackName(track, name + (idx ? ' / MPE zone ' + (idx + 1) : ''), firstPort + idx);
    selectRpn(0, 6, b.size, (bytes) => track.event(0, bytes));
    setBendRange(track, 0, masterRange, 96);
    for (let ch = 1; ch <= b.size; ch++) setBendRange(track, ch, memberRange, 96);
    const targets = new Set(
      common.flatMap((item) => (item.event.type === 'automation' ? [item.event.target] : [])),
    );
    if (targets.size)
      track.meta(
        0,
        1,
        ascii([...targets].map((t) => 'CC' + MPE_AUTOMATION_CC[t] + '=' + t).join(', ')),
      );
    setup?.(track, 0);
    let n = 0,
      c = 0;
    while (n < b.notes.length || c < common.length) {
      const member =
        n < b.notes.length && (c === common.length || b.notes[n].item.order < common[c].order);
      const { item, channel } = member ? b.notes[n++] : { item: common[c++], channel: 0 };
      const e = item.event;
      if (e.type === 'noteOff' && item.originalKeyUp !== undefined) {
        track.meta(
          item.tick,
          1,
          ascii(MPE_KEYUP_TAG + [channel, e.note, item.originalKeyUp].join(',')),
        );
      }
      if (e.type === 'noteOn') {
        resetMember(channel, (bytes) => track.event(item.tick, bytes));
      }
      if (e.type === 'noteExpression' || e.type === 'zoneExpression')
        expression(
          track,
          item.tick,
          channel,
          e.dimension,
          e.value,
          member ? memberRange : masterRange,
        );
      else if (e.type === 'bend')
        expression(track, item.tick, 0, 'pitch', e.value * patchBend, masterRange);
      else if (e.type === 'automation')
        track.event(item.tick, [
          0xb0 | channel,
          MPE_AUTOMATION_CC[e.target],
          Math.round(e.value * 127),
        ]);
      else writeMessage(track, item, channel);
    }
    return track;
  });
}
