import type { ExpressionDimension, PerformanceEvent } from '../model/types';
import { defaultArpSettings, parseArpSettings, type ArpSettings } from './settings';

type On = Extract<PerformanceEvent, { type: 'noteOn' }>;
type SourceState = { bend: number; mod: number; pressure: number; pedal: boolean };
type Key = { input: On; bus: string; down: boolean; force: number; preview: boolean; dimensions: Map<ExpressionDimension, number> };
interface ArpIO {
  now(): number;
  ready(): boolean;
  bpm(): number;
  /** Null when the transport is stopped. */
  beat(): number | null;
  schedule(event: PerformanceEvent, at: number): void;
  capture(event: PerformanceEvent, at: number): void;
  clear(bus: string): void;
  resetLive(): void;
}
type Delivery = { event: PerformanceEvent; at: number; preview: boolean };
// Leave at most one unsounded attack available to cancel when the chord changes.
const MAX_LOOKAHEAD = 0.11;
const CLOCK_EPSILON = 1e-7;
const PREVIEW_SOURCE = 'arp-audition';
const keyId = (e: { source: string; id: string }) => JSON.stringify([e.source, e.id]);
const neutral = (): SourceState => ({ bend: 0, mod: 0, pressure: 0, pedal: false });

export class Arpeggiator {
  private settings = defaultArpSettings();
  private enabled = false;
  private previewEnd = 0;
  private keys = new Map<string, Key>();
  private expression = new Map<string, SourceState>();
  private zoneControls = new Map<string, Map<ExpressionDimension,number>>();
  private pending: Delivery[] = [];
  private sounding = new Map<string, On>();
  private pattern: { key: Key; note: number }[] = [];
  private index = 0;
  private serial = 0;
  private next: number | undefined;
  private timer?: ReturnType<typeof setInterval>;
  private listeners = new Set<() => void>();
  private snapshot = { ...this.settings, enabled: false, auditioning: false };
  constructor(
    private io: ArpIO,
    private automatic = true,
  ) {}
  subscribe = (f: () => void) => {
    this.listeners.add(f);
    return () => {
      this.listeners.delete(f);
    };
  };
  getSnapshot = () => this.snapshot;
  getSettings = () => ({ ...this.settings });
  private publish() {
    this.snapshot = { ...this.settings, enabled: this.enabled, auditioning: !!this.previewEnd };
    for (const f of this.listeners) f();
  }
  restoreSettings(value: ArpSettings) {
    const next = parseArpSettings(value);
    this.setEnabled(false);
    this.settings = next;
    this.publish();
  }
  configure(value: ArpSettings) {
    this.settings = parseArpSettings(value);
    this.rebuild();
    this.restart();
    this.publish();
  }
  setEnabled(enable: boolean) {
    if (this.enabled === enable) return;
    this.io.resetLive();
    this.stop();
    this.enabled = enable;
    this.publish();
  }
  private get step() {
    return this.settings.division === '1/8' ? 0.5 : 0.25;
  }
  private get period() {
    return (this.step * 60) / this.io.bpm();
  }
  private initialTime(now: number) {
    const beat = this.io.beat();
    if (beat === null) return now;
    return (
      now +
      (Math.max(0, Math.ceil(beat / this.step - 1e-7) * this.step - beat) * 60) / this.io.bpm()
    );
  }
  private rebuild() {
    const flat: { key: Key; note: number }[] = [];
    for (let oct = 0; oct < this.settings.octaves; oct++)
      for (const k of this.keys.values()) {
        const note = k.input.note + 12 * oct;
        if (note <= 127) flat.push({ key: k, note });
      }
    if (this.settings.order !== 'played') flat.sort((a, b) => a.note - b.note);
    if (this.settings.order === 'down') flat.reverse();
    if (this.settings.order === 'up-down' && flat.length > 2)
      flat.push(...flat.slice(1, -1).reverse());
    this.pattern = flat;
  }
  private submit(event: PerformanceEvent, at: number, preview: boolean) {
    this.io.schedule(event, at);
    this.pending.push({ event, at, preview });
    this.pending.sort((a, b) => a.at - b.at);
  }
  /** Audio is already dispatched. Publish only events whose samples have come due.
   * The loop clock calls this before closing a recording or advancing its bars. */
  drain(now = this.io.now()) {
    while (this.pending.length && this.pending[0].at <= now + 1e-7) {
      const d = this.pending.shift()!,
        e = d.event;
      if (e.type === 'noteOn') this.sounding.set(e.source, e);
      if (e.type === 'noteOff' && this.sounding.get(e.source)?.id === e.id)
        this.sounding.delete(e.source);
      if (!d.preview) this.io.capture(e, d.at);
    }
  }
  private expressionFor(key: Key) {
    const source = this.expression.get(key.input.source) ?? neutral();
    return { bend: source.bend, mod: source.mod, pressure: Math.max(key.force, source.pressure) };
  }
  private sendState(key: Key, now: number) {
    for (const [dimension,value] of this.zoneControls.get(key.input.source) ?? [])
      this.submit({type:'zoneExpression',source:key.bus,dimension,value},now,key.preview);
    for (const [type, value] of Object.entries(this.expressionFor(key)) as [
      'bend' | 'mod' | 'pressure',
      number,
    ][]) {
      if (value !== 0) this.submit({ type, value, source: key.bus }, now, key.preview);
    }
  }
  private cut(key: Key, now: number) {
    // Reclaim the next grid slot if its scheduled attack was cancelled by a live release.
    const future = this.pending.find(
      (d) => d.event.source === key.bus && d.event.type === 'noteOn',
    );
    if (future && this.next !== undefined && future.at < this.next) {
      this.next = Math.max(now, future.at);
      this.index = Math.max(0, this.index - 1);
    }
    this.pending = this.pending.filter((d) => d.event.source !== key.bus);
    const sounding = this.sounding.get(key.bus);
    if (sounding && !key.preview)
      this.io.capture(
        { type: 'noteOff', id: sounding.id, note: sounding.note, source: key.bus },
        now,
      );
    this.sounding.delete(key.bus);
    this.io.clear(key.bus);
  }
  private haltTimer() {
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
    this.next = undefined;
    this.index = 0;
  }
  private startClock(now: number) {
    if (this.next !== undefined) return;
    this.next = this.initialTime(now);
    // An idle live strike sounds immediately. Fill future transport slots after
    // a compound input (a chord pad) has delivered every note in the same task.
    if (this.next <= now + CLOCK_EPSILON) this.schedule(now, 0);
    if (this.automatic) {
      queueMicrotask(this.tick);
      if (this.timer === undefined) this.timer = setInterval(this.tick, 13);
    }
  }
  private restart() {
    if (!this.keys.size) return;
    const now = this.io.now();
    this.drain(now);
    for (const k of this.keys.values()) {
      this.cut(k, now);
      this.sendState(k, now);
    }
    this.index = 0;
    this.next = this.initialTime(now);
    this.schedule(now);
  }
  tempoChanged() {
    this.restart();
  }
  tick = () => this.schedule(this.io.now());
  private schedule(now: number, horizon = Math.min(MAX_LOOKAHEAD, this.period * 0.9)) {
    if (!this.enabled || !this.io.ready()) {
      this.stop();
      return;
    }
    this.drain(now);
    if (this.previewEnd && now >= this.previewEnd) this.releaseSource(PREVIEW_SOURCE);
    if (!this.pattern.length || this.next === undefined) return;
    const dt = this.period;
    if (this.next < now - CLOCK_EPSILON) {
      // Expired attacks cannot be rendered in their original audio samples.
      // Skip their time AND sequence positions, then resume on the same grid.
      const missed = Math.ceil((now - this.next - CLOCK_EPSILON) / dt);
      this.index += missed;
      this.next += missed * dt;
    }
    while (this.next <= now + horizon + CLOCK_EPSILON) {
      const at = this.next,
        entry = this.pattern[this.index++ % this.pattern.length];
      const { key, note } = entry,
        source = key.bus,
        id = 'arp-note-' + ++this.serial;
      this.submit(
        { type: 'noteOn', source, id, note, velocity: key.input.velocity },
        at,
        key.preview,
      );
      for (const [dimension,value] of key.dimensions)
        this.submit({type:'noteExpression',source,id,note,dimension,value},at,key.preview);
      this.submit({ type: 'noteOff', source, id, note }, at + dt * this.settings.gate, key.preview);
      this.next += dt;
    }
    this.drain(now);
  }
  private remove(keys: Key[], now: number) {
    for (const key of keys) {
      this.cut(key, now);
      this.keys.delete(keyId(key.input));
    }
    this.rebuild();
    if (!this.keys.size) this.haltTimer();
  }
  handle(event: PerformanceEvent): boolean {
    if (!this.enabled || event.type === 'automation') return false;
    const now = this.io.now();
    this.drain(now);
    const src = event.source;
    if (event.type === 'noteOn' && src !== PREVIEW_SOURCE && this.previewEnd)
      this.releaseSource(PREVIEW_SOURCE);
    if (event.type === 'noteOn') {
      const id = keyId(event),
        old = this.keys.get(id);
      if (old) this.remove([old], now);
      if (this.keys.size >= 32) this.remove([this.keys.values().next().value!], now);
      const key: Key = {
        input: event,
        bus: 'arp-' + ++this.serial,
        down: true,
        force: 0,
        dimensions: new Map(),
        preview: src === PREVIEW_SOURCE,
      };
      this.keys.set(id, key);
      this.sendState(key, now);
      this.rebuild();
      this.startClock(now);
    } else if (event.type === 'noteOff') {
      const key = this.keys.get(keyId(event));
      if (key) {
        key.down = false;
        if (!this.expression.get(src)?.pedal) this.remove([key], now);
      }
    } else if (event.type === 'zoneExpression') {
      if (!this.zoneControls.has(src) && this.zoneControls.size >= 128)
        this.zoneControls.delete(this.zoneControls.keys().next().value!);
      const state = this.zoneControls.get(src) ?? new Map<ExpressionDimension,number>();
      state.set(event.dimension,event.value);
      this.zoneControls.set(src,state);
      for (const key of this.keys.values()) if (key.input.source === src)
        this.submit({...event,source:key.bus},now,key.preview);
    } else if (event.type === 'noteExpression') {
      const key = this.keys.get(keyId(event));
      if (key) {
        key.dimensions.set(event.dimension,event.value);
        const send = (on: On,at:number) => this.submit({...event,source:on.source,id:on.id,note:on.note},at,key.preview);
        const current = this.sounding.get(key.bus);
        if (current) send(current,now);
        for (const item of [...this.pending])
          if (item.event.type === 'noteOn' && item.event.source === key.bus) send(item.event,item.at);
      }
    } else {
      const source = this.expression.get(src) ?? neutral();
      if (!this.expression.has(src) && this.expression.size >= 128)
        this.expression.delete(this.expression.keys().next().value!);
      this.expression.set(src, source);
      const keys = [...this.keys.values()].filter((k) => k.input.source === src);
      if (event.type === 'sustain') {
        source.pedal = event.value >= 0.5;
        if (!source.pedal)
          this.remove(
            keys.filter((k) => !k.down),
            now,
          );
      } else {
        if (event.type !== 'pressure' || event.note === undefined) source[event.type] = event.value;
        for (const k of keys) {
          if (event.type === 'pressure' && event.note !== undefined) {
            if (k.input.note !== event.note) continue;
            k.force = event.value;
          }
          this.submit(
            {
              type: event.type,
              source: k.bus,
              value: event.type === 'pressure' ? Math.max(source.pressure, k.force) : event.value,
            },
            now,
            k.preview,
          );
        }
      }
      if (!source.pedal && !source.bend && !source.mod && !source.pressure)
        this.expression.delete(src);
    }
    this.drain(now);
    return true;
  }
  releaseSource(source: string) {
    const now = this.io.now();
    this.drain(now);
    this.remove(
      [...this.keys.values()].filter((k) => k.input.source === source),
      now,
    );
    this.expression.delete(source);
    this.zoneControls.delete(source);
    if (source === PREVIEW_SOURCE && this.previewEnd) {
      this.previewEnd = 0;
      this.publish();
    }
  }
  audition() {
    if (!this.enabled || !this.io.ready())
      throw Error('Start audio and enable the arpeggiator to audition it.');
    if (this.previewEnd) {
      this.releaseSource(PREVIEW_SOURCE);
      return;
    }
    if (this.keys.size) throw Error('Release the live keys and sustain pedal before auditioning.');
    // Rehearsal notes stay out of both the looper and the rolling performance history.
    this.previewEnd = this.io.now() + (8 * 60) / this.io.bpm();
    for (const n of [48, 52, 55, 59])
      this.handle({
        type: 'noteOn',
        note: n,
        id: String(n),
        source: PREVIEW_SOURCE,
        velocity: 0.79,
      });
    this.publish();
  }
  stop() {
    const now = this.io.now();
    this.drain(now);
    for (const k of this.keys.values()) this.cut(k, now);
    this.keys.clear();
    this.pattern = [];
    this.expression.clear();
    this.zoneControls.clear();
    this.pending = [];
    this.sounding.clear();
    this.haltTimer();
    if (this.previewEnd) {
      this.previewEnd = 0;
      this.publish();
    }
  }
  dispose() {
    this.stop();
    this.listeners.clear();
  }
}
