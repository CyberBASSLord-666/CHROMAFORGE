import type { DisplayLane } from './ArrangementRuler';
import type { StudioState } from './model';

export interface EditPoint {
  beat: number;
  label: string;
  count: number;
}

/** A single stop per displayed beat, even at joins shared by several lanes. */
export function songEditPoints(
  lanes: DisplayLane[],
  locators: StudioState['locators'],
): EditPoint[] {
  const points = new Map<number, EditPoint>();
  function add(position: number, label: string) {
    const beat = Number(position.toFixed(6));
    const existing = points.get(beat);
    if (existing) existing.count++;
    else points.set(beat, { beat, label, count: 1 });
  }
  // Give an explicitly named locator priority over coincident clip edges.
  for (const locator of locators ?? []) add(locator.beat, locator.name);
  for (const lane of lanes) {
    for (const region of lane.regions) {
      add(region.start, lane.name + ' · start of ' + region.name);
      add(region.start + region.length, lane.name + ' · end of ' + region.name);
    }
  }
  return [...points.values()].sort((a, b) => a.beat - b.beat);
}

export function editsBeside(points: EditPoint[], cursor: number) {
  let lo = 0,
    hi = points.length;
  while (lo < hi) {
    const middle = Math.floor((lo + hi) / 2);
    if (points[middle].beat < cursor) lo = middle + 1;
    else hi = middle;
  }
  return {
    previous: points[lo - 1],
    next: points[lo]?.beat === cursor ? points[lo + 1] : points[lo],
  };
}
