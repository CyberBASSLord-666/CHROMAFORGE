import type { ClipGainPoint } from './clipEnvelope';
import {
  beatToSeconds,
  secondsToBeat,
  sourceAtBeat,
  parseTimeline,
  type TimelineState,
  type CompSection,
  type TimelineTake,
} from './model';

export type ClipChoices = ReadonlyMap<string, ReadonlySet<string>>;
export type ClipBatchEdit =
  | { kind: 'scale' | 'level'; percent: number }
  | { kind: 'fades'; inMs: number; outMs: number };

function levels(
  state: TimelineState,
  section: CompSection,
  take: TimelineTake,
  label: string,
  edit: ClipBatchEdit,
): ClipGainPoint[] {
  const sourceStart = sourceAtBeat(take, section.startBeat);
  if (edit.kind === 'fades') {
    const start = beatToSeconds(section.startBeat, state.tempo);
    const end = beatToSeconds(section.endBeat, state.tempo);
    const duration = (end - start) * 1000;
    if (edit.inMs + edit.outMs > duration + 1e-6)
      throw Error(
        label +
          ' lasts ' +
          Number(duration.toFixed(2)) +
          ' ms. Shorten the fades or remove that clip from the selection.',
      );
    const at = (seconds: number) => sourceAtBeat(take, secondsToBeat(seconds, state.tempo));
    const fadeInEnd = at(start + edit.inMs / 1000);
    const fadeOutStart = at(end - edit.outMs / 1000);
    const points: ClipGainPoint[] = [];
    if (edit.inMs) {
      points.push({ second: sourceStart, gain: 0, curve: 'linear' });
      // If the two fades meet, their shared peak starts the descending segment.
      if (!edit.outMs || duration - edit.inMs - edit.outMs > 1e-6)
        points.push({ second: fadeInEnd, gain: 1, curve: 'hold' });
    }
    if (edit.outMs) {
      points.push({ second: fadeOutStart, gain: 1, curve: 'linear' });
      points.push({ second: sourceAtBeat(take, section.endBeat), gain: 0, curve: 'hold' });
    }
    return points;
  }
  const gain = edit.percent / 100;
  if (edit.kind === 'scale' && section.volumeEnvelope?.length) {
    return section.volumeEnvelope.map((p) => {
      const result = p.gain * gain;
      if (result > 2 + 1e-12)
        throw Error('Scaling ' + label + ' would exceed 200% volume. Use a smaller multiplier.');
      return { ...p, gain: Math.min(2, result) };
    });
  }
  return gain === 1 ? [] : [{ second: sourceStart, gain, curve: 'hold' }];
}

/** A single edit of explicit comp section IDs. A recording may appear on any
 * number of lanes without sharing its section envelope or double-applying gain. */
export function editSelectedClips(state: TimelineState, choice: ClipChoices, edit: ClipBatchEdit) {
  if (edit.kind === 'fades') {
    if (
      ![edit.inMs, edit.outMs].every((x) => Number.isFinite(x) && x >= 0) ||
      (!edit.inMs && !edit.outMs)
    )
      throw Error('Enter a positive fade-in or fade-out length in milliseconds.');
  } else if (!Number.isFinite(edit.percent) || edit.percent < 0 || edit.percent > 200) {
    throw Error('Enter a level between 0 and 200 percent.');
  }
  let wanted = 0,
    matched = 0,
    changed = false;
  for (const ids of choice.values()) wanted += ids.size;
  if (!wanted) throw Error('Select one or more clips.');
  const tracks = state.tracks.map((t) => {
    const ids = choice.get(t.id);
    if (!ids?.size) return t;
    const takes = new Map(t.takes.map((take) => [take.id, take]));
    const sections = t.sections.map((c) => {
      if (!ids.has(c.id)) return c;
      matched++;
      const take = takes.get(c.takeId)!;
      const curve = levels(state, c, take, t.name + ' / ' + take.name, edit);
      const old = c.volumeEnvelope ?? [];
      if (
        curve.length === old.length &&
        curve.every(
          (p, i) =>
            p.second === old[i].second && p.curve === old[i].curve && p.gain === old[i].gain,
        )
      )
        return c;
      changed = true;
      const copy = { ...c };
      if (curve.length) copy.volumeEnvelope = curve;
      else delete copy.volumeEnvelope;
      return copy;
    });
    return { ...t, sections };
  });
  if (wanted !== matched) throw Error('A selected clip was removed. Select the clips again.');
  return changed ? parseTimeline({ ...state, tracks }) : state;
}
