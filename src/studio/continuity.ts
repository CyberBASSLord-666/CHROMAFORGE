import {phraseHasVariableNotes} from '../loop/noteVariation';
import type { Phrase, TimedEvent } from '../loop/phrase';
import { parsePerformanceEvent, record, type PerformanceEvent } from '../model/types';
import { Sha256 } from '../timeline/digest';
import type { StudioClip } from './model';

type Release = Extract<PerformanceEvent, { type: 'noteOff' }>;
export interface SceneBoundary {
  seed: number;
  tail: number;
  releases: { before: number; event: Release }[];
}
export interface ClipContinuity extends SceneBoundary {
  chain: string;
  index: number;
  fingerprint: string;
}
export type SynthClip = Extract<StudioClip, { kind: 'synth' }>;
// Hash the editable material, independently of JSON object key order. Project edits and
// imported clips retain full standalone note pairs even when continuity is invalidated.
const fingerprints = new WeakMap<Phrase, string>();
export function phraseFingerprint(p: Phrase): string {
  const cached = fingerprints.get(p);
  if (cached) return cached;
  const rows = p.layers.map((l) => [
    l.id,
    l.events.map(({ beat, event: e }) => [
      beat,
      e.type,
      e.source,
      'id' in e ? e.id : null,
      'note' in e ? e.note : null,
      'velocity' in e ? e.velocity : null,
      'value' in e ? e.value : null,
      'target' in e ? e.target : null,
      ...('dimension' in e ? [e.dimension] : []),
    ]),
  ]);
  const hash = new Sha256();
  hash.update(new TextEncoder().encode(JSON.stringify([p.bars, rows])));
  const result = hash.finish();
  fingerprints.set(p, result);
  return result;
}
export function parseContinuity(v: unknown, p: Phrase): ClipContinuity | undefined {
  if (v === undefined || phraseHasVariableNotes(p)) return;
  const m = record(v);
  const uint = (n: unknown, max: number): n is number =>
    typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= max;
  if (
    typeof m.chain !== 'string' ||
    !m.chain.length ||
    m.chain.length > 96 ||
    !uint(m.index, 31) ||
    typeof m.fingerprint !== 'string' ||
    !/^[0-9a-f]{64}$/.test(m.fingerprint) ||
    !Array.isArray(m.releases) ||
    m.releases.length > 32000
  )
    throw Error('Invalid imported clip continuity.');
  if (p.layers.length !== 1 || m.fingerprint !== phraseFingerprint(p)) return;
  const events = p.layers[0].events;
  if (
    !uint(m.seed, events.length) ||
    !uint(m.tail, events.length - m.seed) ||
    events.slice(0, m.seed).some((e) => e.beat !== 0) ||
    events.slice(events.length - m.tail).some((e) => e.beat !== p.bars * 4)
  )
    throw Error('Invalid imported clip boundary.');
  const seed = m.seed;
  let previous = 0;
  const releases = m.releases.map((v) => {
    const r = record(v);
    if (
      !uint(r.before, events.length - seed) ||
      r.before < previous ||
      (r.before > 0 && events[seed + r.before - 1].beat !== 0)
    )
      throw Error('Invalid boundary release position.');
    previous = r.before;
    const event = parsePerformanceEvent(r.event);
    if (event.type !== 'noteOff') throw Error('Invalid boundary release.');
    return { before: r.before, event };
  });
  return {
    chain: m.chain,
    index: m.index,
    fingerprint: m.fingerprint,
    seed,
    tail: m.tail,
    releases,
  };
}
export function canContinue(
  previous: StudioClip | undefined,
  next: StudioClip | undefined,
  previousBeats: number,
) {
  if (
    previous?.kind !== 'synth' ||
    next?.kind !== 'synth' ||
    previous.phrase.bars * 4 !== previousBeats
  )
    return false;
  const a = previous.continuity,
    b = next.continuity;
  return (
    !!a &&
    !!b &&
    !phraseHasVariableNotes(previous.phrase) && !phraseHasVariableNotes(next.phrase) &&
    a.chain === b.chain &&
    a.index + 1 === b.index &&
    a.fingerprint === phraseFingerprint(previous.phrase) &&
    b.fingerprint === phraseFingerprint(next.phrase)
  );
}
/** Opening snapshots are for launching this clip by itself. A continuous take
 * already has that state in its voices. Restore genuine same-tick releases
 * which the independently playable phrase omits when their key started earlier. */
export function clipEvents(c: SynthClip, enterLinked: boolean, exitLinked: boolean): TimedEvent[] {
  const layer = c.phrase.layers[0],
    m = c.continuity;
  if (!m || (!enterLinked && !exitLinked)) return layer.events;
  const source = layer.events,
    start = enterLinked ? m.seed : 0,
    stop = exitLinked ? source.length - m.tail : source.length;
  const events = source.slice(start, stop);
  if (!enterLinked || !m.releases.length) return events;
  const out: TimedEvent[] = [];
  let last = 0;
  for (const r of m.releases) {
    for (let i = last; i < r.before; i++) out.push(events[i]);
    out.push({ beat: 0, event: r.event });
    last = r.before;
  }
  for (let i = last; i < events.length; i++) out.push(events[i]);
  return out;
}
