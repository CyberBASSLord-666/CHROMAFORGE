import { rulesForLayer,variedEvent } from './noteVariation';
import { EXPRESSION_DIMENSIONS, expressionKey, neutralValue, needsNote, CONTROL_TARGETS, type ControlTarget, type PerformanceEvent } from '../model/types';
import {
  emptyPhrase,
  MAX_EVENTS,
  MAX_LAYERS,
  parsePhrase,
  type Bars,
  type Grid,
  type Layer,
  type Phrase,
  type TimedEvent,
} from './phrase';
import { Take } from './take';

export interface LoopIO {
  now(): number;
  emit(event: PerformanceEvent, when: number): void;
  release(source: string): void;
  click(when: number, accent: boolean): void;
  ready(): boolean;
  clearClicks?(): void;
  readControl?(target: ControlTarget): number;
}
export type LoopMode = 'stopped' | 'playing' | 'count-in' | 'armed' | 'recording' | 'overdubbing';
export type LoopState = {
  mode: LoopMode;
  phrase: Phrase;
  pending: Layer | null;
  canUndo: boolean;
  message: string;
};
type Anchor = { time: number; beat: number; bpm: number };
const LOOKAHEAD = 0.085;
const sourceKey = (source: string, id: string) => JSON.stringify([source, id]);
const lowerBound = (events: TimedEvent[], base: number, beat: number) => {
  let low = 0,
    high = events.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (base + events[mid].beat < beat) low = mid + 1;
    else high = mid;
  }
  return low;
};

/** The scheduler owns musical time. The UI reads position() for display only. */
export class PhraseLooper {
  private phrase = emptyPhrase();
  private mode: LoopMode = 'stopped';
  private message = '';
  private snapshot: LoopState;
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private anchor: Anchor = { time: 0, beat: 0, bpm: 120 };
  private previous: Anchor | undefined;
  private through = 0;
  private generation = 0;
  private serial = 0;
  private pending: Take | undefined;
  private tail: Take | undefined;
  private starts = new Map<string, number>();
  private liveNotes = new Map<string, Extract<PerformanceEvent, { type: 'noteOn' }>>();
  private pedalNotes = new Map<string, Extract<PerformanceEvent, { type: 'noteOn' }>>();
  private liveControls = new Map<string, PerformanceEvent>();
  private emitted = new Map<string, { layer: string; expires: number; lastBeat: number }>();
  private lastRefresh = -1;
  private dirty = false;
  private editPast: Layer[][] = [];
  private editFuture: Layer[][] = [];
  get canUndoEdit() {
    return this.editPast.length > 0;
  }
  get canRedoEdit() {
    return this.editFuture.length > 0;
  }
  private resetEditHistory() {
    this.editPast = [];
    this.editFuture = [];
  }
  private ensureEditable() {
    if (this.mode !== 'stopped') throw new Error('Stop the transport to edit the phrase.');
  }
  editLayers(expected: Layer[], next: Layer[]) {
    this.ensureEditable();
    if (expected !== this.phrase.layers)
      throw new Error('The phrase changed. Select the note or point again.');
    const checked = parsePhrase({ ...this.phrase, layers: next });
    const old = new Set(expected);
    checked.layers = checked.layers.map((l, i) => (old.has(next[i]) ? next[i] : l));
    this.editPast.push(expected);
    this.editFuture = [];
    // Cap retained edit snapshots by both steps and event count.
    let events = 0;
    for (let i = this.editPast.length - 1; i >= 0; i--) {
      events += this.editPast[i].reduce((n, l) => n + l.events.length, 0);
      if (this.editPast.length - i > 32 || events > 128000) {
        this.editPast.splice(0, i + 1);
        break;
      }
    }
    this.phrase = checked;
    this.message = '';
    this.publish();
  }
  undoEdit() {
    this.travelEdit(this.editPast, this.editFuture);
  }
  redoEdit() {
    this.travelEdit(this.editFuture, this.editPast);
  }
  private travelEdit(from: Layer[][], to: Layer[][]) {
    this.ensureEditable();
    const layers = from.pop();
    if (!layers) return;
    to.push(this.phrase.layers);
    this.phrase = { ...this.phrase, layers };
    this.message = '';
    this.publish();
  }

  constructor(private io: LoopIO) {
    this.snapshot = this.snapshotValue();
  }
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  getSnapshot = () => this.snapshot;
  private snapshotValue(): LoopState {
    const beat = this.mode === 'stopped' ? 0 : this.beatAt(this.io.now());
    const tail = this.tail;
    const phrase = tail
      ? {
          ...this.phrase,
          layers: this.phrase.layers.map((layer) =>
            layer.id === tail.id ? tail.layer(beat - tail.start) : layer,
          ),
        }
      : this.phrase;
    return {
      mode: this.mode,
      phrase,
      pending: this.pending?.layer(Math.max(0, beat - this.pending.start)) ?? null,
      canUndo: this.phrase.layers.length > 1,
      message: this.message,
    };
  }
  private publish() {
    this.snapshot = this.snapshotValue();
    this.dirty = false;
    for (const fn of this.listeners) fn();
  }
  private get length() {
    return this.phrase.bars * 4;
  }
  private beatAt(time: number) {
    const a = this.previous && time < this.anchor.time ? this.previous : this.anchor;
    return a.beat + ((time - a.time) * a.bpm) / 60;
  }
  private timeAt(beat: number) {
    const a = this.previous && beat < this.anchor.beat ? this.previous : this.anchor;
    return a.time + ((beat - a.beat) * 60) / a.bpm;
  }
  position() {
    const absolute = this.mode === 'stopped' ? 0 : this.beatAt(this.io.now());
    return {
      beat: Math.max(0, absolute % this.length),
      absolute,
      beats: this.length,
      remaining: Math.max(0, Math.ceil((this.pending?.start ?? 0) - absolute)),
    };
  }
  setTempo(bpm: number) {
    if (!Number.isFinite(bpm)) return;
    bpm = Math.min(300, Math.max(30, Math.round(bpm)));
    if (bpm === this.phrase.bpm) return;
    // Already-dispatched events belong to the old tempo. Introduce the new
    // tempo exactly at the unscheduled frontier to keep beat/time continuous.
    if (this.mode !== 'stopped') {
      const time = Math.max(this.io.now(), this.timeAt(this.through));
      const beat = this.beatAt(time);
      this.previous =
        this.previous && this.io.now() < this.anchor.time ? this.previous : this.anchor;
      this.anchor = { time, beat, bpm };
    }
    this.phrase = { ...this.phrase, bpm };
    this.publish();
  }
  setBars(bars: Bars) {
    if (this.mode !== 'stopped' || this.phrase.layers.length || ![1, 2, 4, 8].includes(bars))
      return;
    if (bars !== this.phrase.bars) this.resetEditHistory();
    this.phrase = { ...this.phrase, bars };
    this.publish();
  }
  setQuantize(quantize: Grid) {
    if (!this.pending) {
      this.phrase = { ...this.phrase, quantize };
      this.publish();
    }
  }
  setCountIn(countIn: boolean) {
    this.phrase = { ...this.phrase, countIn };
    this.publish();
  }
  setMetronome(metronome: boolean) {
    this.phrase = { ...this.phrase, metronome };
    this.publish();
  }

  private start(countIn: boolean) {
    if (!this.io.ready()) {
      this.message = 'Start audio to use the looper.';
      this.publish();
      return false;
    }
    this.generation++;
    const now = this.io.now();
    this.anchor = { time: now, beat: countIn ? -4 : 0, bpm: this.phrase.bpm };
    this.previous = undefined;
    this.through = this.anchor.beat;
    this.starts.clear();
    this.message = '';
    this.mode = 'playing';
    this.timer = setInterval(() => this.tick(), 18);
    return true;
  }
  play() {
    if (this.mode !== 'stopped') return;
    if (!this.phrase.layers.length) {
      this.message = 'Record your first phrase to play it back.';
      this.publish();
      return;
    }
    if (!this.start(false)) return;
    this.tick();
    this.publish();
  }
  record() {
    this.beginTake();
  }
  overdub() {
    if (this.phrase.layers.length) this.beginTake();
  }
  private beginTake() {
    if (this.pending) return;
    if (this.phrase.layers.length >= MAX_LAYERS) {
      this.message = 'All 24 layers are in use.';
      this.publish();
      return;
    }
    const budget = MAX_EVENTS - this.phrase.layers.reduce((n, layer) => n + layer.events.length, 0);
    if (budget < 8) {
      this.message = 'This phrase has reached its event limit.';
      this.publish();
      return;
    }
    let start = 0;
    if (this.mode === 'stopped') {
      if (!this.start(this.phrase.countIn)) return;
    } else {
      start = Math.ceil(this.beatAt(this.io.now()) / this.length) * this.length;
    }
    let id: string;
    do {
      id = 'take-' + ++this.serial;
    } while (this.phrase.layers.some((l) => l.id === id));
    this.message = '';
    this.pending = new Take(id, start, this.length, this.phrase.quantize, budget);
    this.starts.set(id, start / this.length + 1);
    this.mode = this.beatAt(this.io.now()) < 0 ? 'count-in' : 'armed';
    this.advance(this.beatAt(this.io.now()));
    this.tick();
    this.publish();
  }

  private replaceLayer(layer: Layer) {
    this.resetEditHistory();
    const layers = this.phrase.layers.filter((l) => l.id !== layer.id);
    // A tail can finish after the musician has already armed another layer.
    const index = this.phrase.layers.findIndex((l) => l.id === layer.id);
    layers.splice(index < 0 ? layers.length : index, 0, layer);
    this.phrase = { ...this.phrase, layers };
    this.dirty = true;
  }
  private finishTail(absolute: number) {
    if (!this.tail) return;
    this.replaceLayer(this.tail.layer(Math.min(this.length * 2, absolute - this.tail.start)));
    this.tail = undefined;
  }
  private finishTake(absolute: number, allowTail: boolean) {
    const take = this.pending;
    if (!take) return;
    this.pending = undefined;
    if (take.events.length) {
      const carry = allowTail && take.hasTail;
      if (carry) {
        this.finishTail(absolute);
        this.tail = take;
      }
      this.replaceLayer(take.layer(carry ? this.length * 2 : Math.max(0, absolute - take.start)));
    } else this.message = 'No playing was captured in this pass.';
    this.mode = 'playing';
    this.dirty = true;
  }
  // An old pedal tail and a new overdub can both receive input at the wrap.
  // Reserve their outstanding note-offs against one shared project budget.
  private assignBudget(take: Take) {
    let used = this.pending && this.pending !== take ? this.pending.reserved : 0;
    for (const layer of this.phrase.layers) {
      if (layer.id !== take.id)
        used += this.tail?.id === layer.id ? this.tail.reserved : layer.events.length;
    }
    take.budget = MAX_EVENTS - used;
  }
  private advance(beat: number) {
    if (this.tail && beat >= this.tail.start + 2 * this.length) this.finishTail(beat);
    const take = this.pending;
    if (!take) return;
    if (beat >= take.start && (this.mode === 'count-in' || this.mode === 'armed')) {
      this.mode = this.phrase.layers.length ? 'overdubbing' : 'recording';
      this.assignBudget(take);
      if (this.io.readControl)
        for (const target of CONTROL_TARGETS)
          take.baseline.set(target, this.io.readControl(target));
      for (const event of this.liveControls.values())
        if (!needsNote(event)) take.capture(event, 0);
      for (const event of this.pedalNotes.values()) take.capture(event, 0);
      for (const event of this.liveNotes.values()) take.capture(event, 0);
      for (const event of this.liveControls.values())
        if (needsNote(event)) take.capture(event, 0);
      for (const event of this.pedalNotes.values())
        take.capture({ type: 'noteOff', id: event.id, note: event.note, source: event.source }, 0);
      this.dirty = true;
    }
    if (beat >= take.start + this.length) this.finishTake(beat, true);
  }

  /** Accept only LIVE events here. Scheduled playback already has its own route. */
  capture(event: PerformanceEvent, when = this.io.now()) {
    const beat = this.beatAt(when);
    if (this.mode !== 'stopped') this.advance(beat);
    if (event.type === 'noteOn') {
      const key = sourceKey(event.source, event.id);
      this.pedalNotes.delete(key);
      this.liveNotes.set(key, event);
    } else if (event.type === 'noteOff') {
      const key = sourceKey(event.source, event.id);
      const on = this.liveNotes.get(key);
      this.liveNotes.delete(key);
      if (on && this.liveControls.has(JSON.stringify([event.source, 'sustain', '']))) {
        if (this.pedalNotes.size >= 16) {
          const oldest = this.pedalNotes.entries().next().value!;
          this.pedalNotes.delete(oldest[0]);
          this.forgetKeyPressure(oldest[1].source, oldest[1].note,oldest[1].id);
        }
        this.pedalNotes.set(key, on);
      } else this.forgetKeyPressure(event.source, event.note,event.id);
    } else {
      if (event.type === 'noteExpression' && !this.liveNotes.has(sourceKey(event.source,event.id)) &&
          !this.pedalNotes.has(sourceKey(event.source,event.id))) return;
      const key = expressionKey(event);
      if (
        event.type === 'automation' ||
        event.value === neutralValue(event) ||
        (event.type === 'sustain' && event.value < 0.5)
      )
        this.liveControls.delete(key);
      else this.liveControls.set(key, event);
      if (event.type === 'sustain' && event.value < 0.5) {
        for (const [key, note] of this.pedalNotes)
          if (note.source === event.source) {
            this.pedalNotes.delete(key);
            this.forgetKeyPressure(note.source, note.note,note.id);
          }
      }
    }
    if (this.tail && beat >= this.tail.start + this.length) {
      this.assignBudget(this.tail);
      this.tail.capture(event, beat - this.tail.start, true);
      if (!this.tail.hasTail) this.finishTail(beat);
      this.dirty = true;
    }
    const take = this.pending;
    if (take && beat >= take.start && beat < take.start + this.length) {
      this.assignBudget(take);
      take.capture(event, beat - take.start);
      if (take.full) this.message = 'Event limit reached. Active notes will finish normally.';
      this.dirty = true;
    }
  }

  private forgetKeyPressure(source: string, note: number,id:string) {
    for (const axis of EXPRESSION_DIMENSIONS)
      this.liveControls.delete(expressionKey({type:'noteExpression',source,note,id,dimension:axis,value:0}));

    for (const on of this.liveNotes.values()) if (on.source === source && on.note === note) return;
    for (const on of this.pedalNotes.values()) if (on.source === source && on.note === note) return;
    this.liveControls.delete(JSON.stringify([source, 'pressure', note]));
  }
  releaseInput(source: string) {
    for (const event of [...this.liveNotes.values()])
      if (event.source === source)
        this.capture({ type: 'noteOff', id: event.id, note: event.note, source });
    for (const [key, event] of [...this.liveControls])
      if (event.source === source) {
        if (event.type !== 'noteOn' && event.type !== 'noteOff')
          this.capture({ ...event, value: neutralValue(event) });
        this.liveControls.delete(key);
      }
  }
  private scheduleLayer(layer: Layer, from: number, to: number, now: number) {
    const rules=rulesForLayer(layer);
    const first = Math.max(0, this.starts.get(layer.id) ?? 0, Math.floor(from / this.length) - 2);
    const last = Math.floor(to / this.length);
    for (let cycle = first; cycle <= last; cycle++) {
      const base = cycle * this.length;
      for (let i = lowerBound(layer.events, base, from); i < layer.events.length; i++) {
        const item = layer.events[i];
        const beat = base + item.beat;
        if (beat >= to) break;
        const when = Math.max(now, this.timeAt(beat));
        const event=variedEvent(item.event,rules?.get(item),cycle);
        if(!event)continue;
        const source = 'loop:' + JSON.stringify([this.generation, layer.id, cycle, event.source]);
        this.emitted.set(source, {
          layer: layer.id,
          expires: when + 30,
          lastBeat: (cycle + 2) * this.length,
        });
        this.io.emit({ ...event, source }, when);
      }
    }
  }
  tick = () => {
    if (this.mode === 'stopped') return;
    if (!this.io.ready()) {
      this.stop();
      return;
    }
    const now = this.io.now(),
      beat = this.beatAt(now);
    this.advance(beat);
    let from = this.through;
    const to = this.beatAt(now + LOOKAHEAD);
    if (this.timeAt(from) < now - 0.16) {
      // A throttled document can miss entire cycles. Cut stale voices before
      // resuming current time, instead of issuing a burst of historical notes.
      this.clearSources();
      from = beat;
    }
    if (to > from) {
      for (const layer of this.phrase.layers) {
        const projected = this.tail?.id === layer.id ? this.tail.layer(this.length * 2) : layer;
        this.scheduleLayer(projected, from, to, now);
      }
      if (this.pending && to >= this.pending.start + this.length)
        this.scheduleLayer(this.pending.layer(this.length * 2), from, to, now);
      for (let b = Math.ceil(from); b < to; b++)
        if (this.phrase.metronome || (b < 0 && this.mode === 'count-in'))
          this.io.click(Math.max(now, this.timeAt(b)), b % 4 === 0);
      this.through = to;
    }
    for (const [source, { expires, lastBeat }] of this.emitted)
      if (expires <= now && lastBeat <= beat) {
        this.io.release(source);
        this.emitted.delete(source);
      }
    const heldNotesGrowing = Boolean(this.pending?.held.size || this.tail?.held.size);
    if ((this.dirty || heldNotesGrowing) && now - this.lastRefresh >= 0.09) {
      this.lastRefresh = now;
      this.publish();
    }
  };

  private clearSources(layer?: string) {
    for (const [source, owner] of this.emitted)
      if (!layer || owner.layer === layer) {
        this.io.release(source);
        this.emitted.delete(source);
      }
  }
  stop() {
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
    if (this.mode !== 'stopped') {
      const at = this.beatAt(this.io.now());
      this.advance(at);
      this.finishTake(at, false);
      this.finishTail(at);
    }
    this.clearSources();
    this.io.clearClicks?.();
    this.starts.clear();
    this.mode = 'stopped';
    this.publish();
  }
  undo() {
    if (this.pending || this.phrase.layers.length < 2) return;
    const layer = this.phrase.layers.at(-1)!;
    if (this.tail?.id === layer.id) this.tail = undefined;
    this.clearSources(layer.id);
    this.resetEditHistory();
    this.phrase = { ...this.phrase, layers: this.phrase.layers.slice(0, -1) };
    this.message = 'Last overdub removed.';
    this.publish();
  }
  clear() {
    this.stop();
    this.resetEditHistory();
    this.phrase = { ...this.phrase, layers: [] };
    this.message = 'Phrase cleared.';
    this.publish();
  }
  load(value: Phrase) {
    const phrase = parsePhrase(value);
    this.stop();
    this.resetEditHistory();
    this.phrase = phrase;
    this.liveNotes.clear();
    this.pedalNotes.clear();
    this.liveControls.clear();
    this.message = '';
    this.publish();
  }
  save(): Phrase {
    const beat = this.beatAt(this.io.now());
    const layers = this.phrase.layers.map((l) =>
      this.tail?.id === l.id ? this.tail.layer(beat - this.tail.start) : l,
    );
    if (this.pending?.events.length)
      layers.push(this.pending.layer(Math.max(0, beat - this.pending.start)));
    return structuredClone({ ...this.phrase, layers });
  }
  dispose() {
    this.stop();
    this.liveControls.clear();
    this.liveNotes.clear();
    this.pedalNotes.clear();
    this.listeners.clear();
  }
}
