export interface NativeAutomationPoint {
  beat: number;
  value: number;
  curve: 'hold' | 'linear';
}
export interface NativeAutomationLane {
  parameter: string;
  points: NativeAutomationPoint[];
}
export interface NativeFrameLane {
  parameter: string;
  defaultValue: number;
  points: { frame: number; value: number; curve: 'hold' | 'linear' }[];
}
export interface NativeFrameAutomation {
  origin: number;
  lanes: NativeFrameLane[];
}
export interface NativeControlEvent {
  offset: number;
  parameters: Record<string, number>;
}
export const NATIVE_AUTOMATION_QUANTUM = 128;
export const NATIVE_AUTOMATION_POINTS = 4096;
function lastWhere<T>(items: readonly T[], predicate: (item: T) => boolean): T | undefined {
  for (let index = items.length - 1; index >= 0; index--) if (predicate(items[index])) return items[index];
}

export function parseNativeAutomation(value: unknown): NativeAutomationLane[] {
  if (!Array.isArray(value) || value.length > 32)
    throw Error('Use up to 32 native parameter lanes.');
  const seen = new Set<string>();
  let count = 0;
  return value.map((lane) => {
    if (!lane || typeof lane !== 'object' || typeof lane.parameter !== 'string' ||
        !lane.parameter || lane.parameter.length > 256 || seen.has(lane.parameter) ||
        !Array.isArray(lane.points) || !lane.points.length)
      throw Error('Each native lane needs a different parameter and at least one point.');
    seen.add(lane.parameter);
    let previous = -1;
    const points = lane.points.map((point: NativeAutomationPoint) => {
      if (!point || !Number.isFinite(point.beat) || point.beat < 0 || point.beat > 65536 ||
          point.beat <= previous || !Number.isFinite(point.value) || point.value < 0 ||
          point.value > 1 || (point.curve !== 'hold' && point.curve !== 'linear'))
        throw Error('Native automation points need increasing beats, values from 0 to 100%, and Hold or Linear curves.');
      if (++count > NATIVE_AUTOMATION_POINTS)
        throw Error('Native automation supports up to 4,096 points per chain.');
      previous = point.beat;
      return { beat: point.beat, value: point.value, curve: point.curve };
    });
    return { parameter: lane.parameter, points };
  });
}

export function compileNativeAutomation(
  lanes: readonly NativeAutomationLane[],
  beatToSeconds: (beat: number) => number,
  sampleRate: number,
  defaults: Readonly<Record<string, number>>,
): NativeFrameAutomation {
  if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 96000)
    throw Error('Choose an 8–96 kHz native sample rate.');
  const frameAt = (beat: number) => {
    const frame = Math.round(beatToSeconds(beat) * sampleRate);
    if (!Number.isSafeInteger(frame)) throw Error('The native automation clock is invalid.');
    return frame;
  };
  return {
    origin: frameAt(0),
    lanes: lanes.map((lane) => {
      const defaultValue = defaults[lane.parameter];
      if (!Number.isFinite(defaultValue) || defaultValue < 0 || defaultValue > 1)
        throw Error('The selected chain no longer exposes an automated parameter.');
      // Several very close beat points can round onto one sample; the last point wins.
      const points = new Map<number, NativeFrameLane['points'][number]>();
      for (const p of lane.points) {
        const frame = frameAt(p.beat);
        points.set(frame, { frame, value: p.value, curve: p.curve });
      }
      return { parameter: lane.parameter, defaultValue, points: [...points.values()] };
    }),
  };
}

export function nativeFrameValue(lane: NativeFrameLane, frame: number): number {
  const points = lane.points;
  if (!points.length || frame < points[0].frame) return lane.defaultValue;
  let low = 0, high = points.length;
  while (low + 1 < high) {
    const mid = (low + high) >>> 1;
    if (points[mid].frame <= frame) low = mid;
    else high = mid;
  }
  const left = points[low], right = points[low + 1];
  if (!right || left.curve === 'hold') return left.value;
  return left.value + (right.value - left.value) * (frame - left.frame) / (right.frame - left.frame);
}

/** Both transports evaluate a source-aligned 128-frame grid plus exact knot frames. */
export function nativeBlockEvents(automation: NativeFrameAutomation, start: number, frames: number): NativeControlEvent[] {
  if (!automation.lanes.length) return [];
  const end = start + frames;
  const edges = new Set([start]);
  let next = automation.origin + Math.ceil((start - automation.origin) / NATIVE_AUTOMATION_QUANTUM) * NATIVE_AUTOMATION_QUANTUM;
  for (; next < end; next += NATIVE_AUTOMATION_QUANTUM) if (next >= start) edges.add(next);
  for (const lane of automation.lanes)
    for (const point of lane.points) if (point.frame > start && point.frame < end) edges.add(point.frame);
  return [...edges].sort((a, b) => a - b).map((frame) => ({
    offset: frame - start,
    parameters: Object.fromEntries(automation.lanes.map((lane) => {
      const grid = automation.origin + Math.floor((frame - automation.origin) / NATIVE_AUTOMATION_QUANTUM) * NATIVE_AUTOMATION_QUANTUM;
      const lastPoint = lastWhere(lane.points, (point) => point.frame <= frame)?.frame ?? -Infinity;
      return [lane.parameter, nativeFrameValue(lane, Math.max(grid, lastPoint))];
    })),
  }));
}

/** A transport change takes effect on its source frame, even when old PCM is in flight. */
export class NativeAutomationPlans {
  private plans: { at: number; value: NativeFrameAutomation; restore: Record<string, number>; seen: boolean }[] = [];
  replace(at: number, value: NativeFrameAutomation, restore: Record<string, number> = {}) {
    if (!Number.isSafeInteger(at)) throw Error('Invalid native transport frame.');
    // Superseded future plans never survive a seek, stop, new take, or lane edit.
    this.plans = this.plans.filter((plan) => plan.at < at);
    this.plans.push({ at, value, restore, seen: false });
  }
  events(start: number, frames: number): NativeControlEvent[] {
    const end = start + frames;
    const edges = [start, ...this.plans.filter((plan) => plan.at > start && plan.at < end).map((plan) => plan.at), end];
    const collected = new Map<number, Record<string, number>>();
    const add = (frame: number, parameters: Record<string, number>) =>
      collected.set(frame - start, { ...collected.get(frame - start), ...parameters });
    for (let index = 0; index < edges.length - 1; index++) {
      const first = edges[index], last = edges[index + 1];
      const plan = lastWhere(this.plans, (candidate) => candidate.at <= first);
      if (!plan) continue;
      if (!plan.seen) {
        if (Object.keys(plan.restore).length) add(first, plan.restore);
        plan.seen = true;
      }
      for (const event of nativeBlockEvents(plan.value, first, last - first))
        add(first + event.offset, event.parameters);
    }
    const previous = lastWhere(this.plans, (plan) => plan.at < end);
    const keep = previous ? this.plans.indexOf(previous) : -1;
    if (keep > 0) this.plans.splice(0, keep);
    return [...collected].sort(([a], [b]) => a - b).map(([offset, parameters]) => ({ offset, parameters }));
  }
}
