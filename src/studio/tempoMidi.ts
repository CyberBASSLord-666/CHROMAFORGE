import type { TempoPoint } from '../timeline/model';
import { hasTempoRamp, tempoClock } from './tempoClock';

/** SMF holds an integer number of microseconds per quarter from each tick.
 * A ramped score may put several conductor changes inside one tick. Give that
 * complete tick its integrated duration; events inside it share the MIDI clock's
 * ordinary one-tick resolution. Legacy stepped scores keep their marker records. */
export function midiTempoEvents(points: TempoPoint[], ppq: number, lastTick: number) {
  const microsAt = (bpm: number) => Math.round(60_000_000 / bpm);
  if (!hasTempoRamp(points)) {
    return points
      .map((p) => ({ tick: Math.round(p.beat * ppq), micros: microsAt(p.bpm) }))
      .filter((p) => p.tick <= lastTick);
  }
  const clock = tempoClock(points);
  const events: { tick: number; micros: number }[] = [];
  const boundaries = new Set([0, lastTick]);
  for (const p of points) {
    const t = p.beat * ppq;
    if (t >= lastTick) break;
    boundaries.add(Math.floor(t));
    boundaries.add(Math.ceil(t));
  }
  const ticks = [...boundaries].sort((a, b) => a - b);
  let elapsed = 0;
  function emit(tick: number, micros: number) {
    if (events.at(-1)?.micros === micros) return;
    if (events.length >= 65_000)
      throw Error(
        'This MIDI tempo map needs more than 65,000 events. Export a shorter arrangement.',
      );
    events.push({ tick, micros });
  }
  function append(a: number, b: number) {
    if (a === b) return;
    const start = a / ppq,
      end = b / ppq,
      width = (b - a) / ppq;
    const finish = clock.secondsAt(end);
    // Carry integer rounding across every interval, including ordinary constant
    // tempos between/after ramps, so short splice errors cannot accumulate.
    const micros = Math.min(0xffffff, Math.max(1, Math.round(((finish - elapsed) * 1e6) / width)));
    const projected = (tick: number) => elapsed + (((tick - a) / ppq) * micros) / 1e6;
    const endError = Math.abs(projected(b) - finish);
    let split = endError > 0.00001;
    if (!split && b - a > 1) {
      // On this interval BPM is linear in beat. Maximum time error is at an
      // endpoint or where the analytic seconds-per-beat equals SMF's held rate.
      const left = clock.bpmAt(start),
        right = clock.bpmAt(end, 'left');
      if (left !== right) {
        const u = (60_000_000 / micros - left) / (right - left);
        if (u > 0 && u < 1) {
          const exact = a + u * (b - a);
          split = [Math.floor(exact), Math.ceil(exact)].some(
            (t) => Math.abs(projected(t) - clock.secondsAt(t / ppq)) > 0.0002,
          );
        }
      }
    }
    if (split && b - a > 1) {
      const mid = Math.floor((a + b) / 2);
      append(a, mid);
      append(mid, b);
    } else {
      emit(a, micros);
      elapsed = projected(b);
    }
  }
  for (let i = 1; i < ticks.length; i++) append(ticks[i - 1], ticks[i]);
  emit(lastTick, microsAt(clock.bpmAt(lastTick / ppq)));
  return events;
}
