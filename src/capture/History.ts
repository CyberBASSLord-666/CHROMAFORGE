import { clonePatch } from '../model/userInstrument';
import { getControl, newId, setControl, type Patch, type PerformanceEvent } from '../model';
import { emptyPhrase, MAX_EVENTS, parsePhrase, type Bars, type Phrase } from '../loop/phrase';
import { Take } from '../loop/take';
import { EXPRESSION_DIMENSIONS, expressionKey, neutralValue } from '../model/types';

type On = Extract<PerformanceEvent, { type: 'noteOn' }>;
type NoteState = { on: On; down: boolean };
type Expression = Extract<PerformanceEvent, { type: 'bend' | 'pressure' | 'sustain' | 'mod' | 'zoneExpression' | 'noteExpression' }>;
type Entry = { at: number; event: PerformanceEvent };
const id = (e: { source: string; id: string }) => JSON.stringify([e.source, e.id]);
const sustainKey = (source: string) => JSON.stringify([source, 'sustain', '']);

/** A checkpoint at the retained left boundary, including pedal-held released keys. */
class InputState {
  readonly notes = new Map<string, NoteState>();
  readonly expression = new Map<string, Expression>();
  copy() {
    const next = new InputState();
    for (const [k, v] of this.notes) next.notes.set(k, { ...v });
    for (const [k, v] of this.expression) next.expression.set(k, v);
    return next;
  }
  private forgetPressure(source: string, note: number) {
    for (const v of this.notes.values()) if (v.on.source === source && v.on.note === note) return;
    this.expression.delete(JSON.stringify([source, 'pressure', note]));
  }
  private forget(k: string, n: NoteState) {
    this.notes.delete(k);
    for (const axis of EXPRESSION_DIMENSIONS)
      this.expression.delete(expressionKey({type:'noteExpression',source:n.on.source,id:n.on.id,note:n.on.note,dimension:axis,value:0}));
    this.forgetPressure(n.on.source, n.on.note);
  }
  apply(e: PerformanceEvent) {
    if (e.type === 'automation') return;
    if (e.type === 'noteOn') {
      // The renderer has sixteen voices. Keep extra release identities under sustain
      // while bounding a disconnected or malformed controller's unreleased note stream.
      if (this.notes.size >= 128 && !this.notes.has(id(e))) {
        const [k, old] = this.notes.entries().next().value!;
        this.forget(k, old);
      }
      this.notes.set(id(e), { on: e, down: true });
      return;
    }
    if (e.type === 'noteOff') {
      const k = id(e),
        n = this.notes.get(k);
      if (!n) return;
      if (this.expression.has(sustainKey(e.source))) n.down = false;
      else this.forget(k, n);
      return;
    }
    if (e.type === 'noteExpression' && this.notes.get(id(e))?.on.note !== e.note) return;
    const k = expressionKey(e);
    if (e.type === 'sustain' && e.value < 0.5) {
      this.expression.delete(k);
      for (const [key, n] of this.notes)
        if (n.on.source === e.source && !n.down) this.forget(key, n);
      return;
    }
    if (
      e.type === 'pressure' &&
      e.note !== undefined &&
      !Array.from(this.notes.values()).some((n) => n.on.source === e.source && n.on.note === e.note)
    )
      return;
    if (e.value === neutralValue(e)) this.expression.delete(k);
    else {
      if (this.expression.size >= 1024 && !this.expression.has(k))
        this.expression.delete(this.expression.keys().next().value!);
      this.expression.set(k, e);
    }
  }
  events(): PerformanceEvent[] {
    const expression = [...this.expression.values()];
    const notes = [...this.notes.values()];
    return [
      ...expression.filter((e) => e.note === undefined),
      ...notes.map((n) => n.on),
      ...expression.filter((e) => e.note !== undefined),
      ...notes
        .filter((n) => !n.down)
        .map(({ on }) => ({
          type: 'noteOff' as const,
          id: on.id,
          note: on.note,
          source: on.source,
        })),
    ];
  }
  releaseEvents(source: string): PerformanceEvent[] {
    const result: PerformanceEvent[] = [];
    for (const { on, down } of this.notes.values())
      if (down && on.source === source)
        result.push({ type: 'noteOff', source, id: on.id, note: on.note });
    for (const e of this.expression.values())
      if (e.source === source) result.push({ ...e, value: neutralValue(e) });
    return result;
  }
}
const MAX_HISTORY = 8192;
type ClipSource = {
  bpm: number;
  first: number;
  end: number;
  floor: number;
  patch: Patch;
  seed: InputState;
  entries: Entry[];
};
export type CapturedTake = { patch: Patch; phrase: Phrase; notes: number; truncated: boolean };

/** Immutable capture time. Changing the requested length never picks up later playing. */
export class CapturedWindow {
  constructor(private readonly data: ClipSource) {}
  render(bars: Bars): CapturedTake {
    const { bpm, first, end, floor, seed, entries } = this.data;
    const secondsPerBeat = 60 / bpm,
      length = bars * 4;
    const desired = Math.max(first, end - length * secondsPerBeat);
    const start = Math.max(floor, desired);
    const state = seed.copy();
    let patch = this.data.patch;
    let cursor = 0;
    for (; cursor < entries.length && entries[cursor].at < start; cursor++) {
      const e = entries[cursor].event;
      state.apply(e);
      if (e.type === 'automation') patch = setControl(patch, e.target, e.value);
    }
    const take = new Take('capture-' + newId(), 0, length, 'off', MAX_EVENTS);
    for (const e of state.events()) take.capture(e, 0);
    const initialized = new Set<string>();
    for (; cursor < entries.length && entries[cursor].at <= end; cursor++) {
      const { event, at } = entries[cursor];
      // A just-played attack on the capture boundary still has a positive duration.
      const beat = Math.max(
        0,
        Math.min(event.type === 'noteOn' ? length - 0.002 : length, (at - start) / secondsPerBeat),
      );
      if (event.type === 'automation' && !initialized.has(event.target)) {
        initialized.add(event.target);
        take.baseline.set(event.target, getControl(patch, event.target));
      }
      take.capture(event, beat);
    }
    const layer = take.layer(Math.min(length, Math.max(0.002, (end - start) / secondsPerBeat)));
    const notes = layer.events.reduce((n, v) => n + (v.event.type === 'noteOn' ? 1 : 0), 0);
    if (!notes)
      throw Error('No live notes remain in this window. Play a note, or choose a longer capture.');
    const phrase = parsePhrase({ ...emptyPhrase(), bars, bpm, layers: [layer] });
    return { patch: clonePatch(patch), phrase, notes, truncated: floor > desired };
  }
}
class Segment {
  seed: InputState;
  state: InputState;
  private entries: (Entry | undefined)[];
  private offset = 0;
  private count = 0;
  private latestAt = 0;
  private first?: number;
  private last = 0;
  private floor = 0;
  constructor(
    private patch: Patch,
    readonly bpm: number,
    at: number,
    initial = new InputState(),
    private capacity = MAX_HISTORY,
  ) {
    this.entries = [];
    this.seed = initial.copy();
    this.state = initial;
    if (initial.notes.size) {
      this.first = at;
      this.last = at;
    }
  }
  get hasNotes() {
    return this.first !== undefined;
  }
  get silentSince() {
    return !this.state.notes.size && this.hasNotes ? this.last : undefined;
  }
  get expiringLastNote() {
    return this.count === this.capacity && this.entries[this.offset]!.at >= this.last;
  }
  append(at: number, event: PerformanceEvent) {
    at = Math.max(this.latestAt, at);
    this.latestAt = at;
    const wasSounding = this.state.notes.size > 0;
    this.state.apply(event);
    if (event.type === 'noteOn' && this.first === undefined) this.first = at;
    if (wasSounding || this.state.notes.size > 0) this.last = at;
    if (this.count === this.capacity) {
      const lost = this.entries[this.offset]!;
      this.seed.apply(lost.event);
      if (lost.event.type === 'automation')
        this.patch = setControl(this.patch, lost.event.target, lost.event.value);
      this.floor = lost.at;
      this.entries[this.offset] = { at, event };
      this.offset = (this.offset + 1) % this.capacity;
    } else {
      this.entries[(this.offset + this.count) % this.capacity] = { at, event };
      this.count++;
    }
  }
  window(at: number) {
    if (this.first === undefined) return null;
    return new CapturedWindow({
      bpm: this.bpm,
      first: this.first,
      end: this.state.notes.size ? Math.max(at, this.last) : this.last,
      floor: this.floor,
      patch: this.patch,
      seed: this.seed.copy(),
      entries: Array.from(
        { length: this.count },
        (_, i) => this.entries[(this.offset + i) % this.capacity]!,
      ),
    });
  }
}

/** Only live input owns take history. Playback voices, clicks and wall-clock timers never enter it.
 * Patch and tempo changes mark take boundaries because Phrase has one starting patch and tempo. */
export class PerformanceHistory {
  private open?: Segment;
  private saved: CapturedWindow | null = null;
  private ready = false;
  private listeners = new Set<() => void>();
  constructor(private capacity = MAX_HISTORY) {}
  subscribe = (f: () => void) => {
    this.listeners.add(f);
    return () => {
      this.listeners.delete(f);
    };
  };
  getSnapshot = () => this.ready;
  private publish(value: boolean) {
    if (value === this.ready) return;
    this.ready = value;
    for (const f of this.listeners) f();
  }
  private freeze(at: number) {
    const prior = this.open?.window(at);
    if (prior) this.saved = prior;
  }
  boundary(at: number, patch: Patch, bpm: number, carry: boolean) {
    this.freeze(at);
    const seed = carry ? this.open?.state.copy() : undefined;
    this.open = new Segment(patch, bpm, at, seed, this.capacity);
  }
  input(at: number, event: PerformanceEvent, patchBefore: Patch, bpm: number) {
    // Do not let a stream of idle CC messages erase the previous audible performance.
    const silence = this.open?.silentSince;
    if (
      !this.open ||
      this.open.bpm !== bpm ||
      (silence !== undefined &&
        (at - silence > (32 * 60) / bpm || (event.type !== 'noteOn' && this.open.expiringLastNote)))
    ) {
      this.boundary(at, patchBefore, bpm, true);
    }
    this.open!.append(at, event);
    if (this.open!.hasNotes) this.publish(true);
  }
  releaseSource(at: number, source: string) {
    const seg = this.open;
    if (seg) for (const e of seg.state.releaseEvents(source)) seg.append(at, e);
  }
  hasChord() {
    if (!this.open || this.open.state.notes.size < 3) return false;
    const pitches = new Set<number>();
    for (const { on } of this.open.state.notes.values()) {
      pitches.add(on.note);
      if (pitches.size === 3) return true;
    }
    return false;
  }
  capture(at: number) {
    const snapshot = this.open?.window(at) ?? this.saved;
    if (!snapshot) throw Error('Play a note with the keys, pads, or MIDI controller first.');
    return snapshot;
  }
  reset() {
    this.open = undefined;
    this.saved = null;
    this.publish(false);
  }
}
