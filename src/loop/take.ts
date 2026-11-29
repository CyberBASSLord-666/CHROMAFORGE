import type { ControlTarget, PerformanceEvent } from '../model/types';
import type { Grid, Layer, TimedEvent } from './phrase';

type On = Extract<PerformanceEvent, { type: 'noteOn' }>;
type Held = { on: On; offset: number; start: number };

/** Give each physical gesture its own ID and move the paired release by the
 * same quantization offset. Continuous controls keep their original timing. */
export class Take {
  readonly events: TimedEvent[] = [];
  readonly held = new Map<string, Held>();
  readonly pedals = new Set<string>();
  private readonly pedalStarts = new Map<string, number>();
  private readonly pedalHeld = new Map<string, Held>();
  readonly sources = new Set<string>();
  readonly baseline = new Map<ControlTarget, number>();
  private serial = 0;
  private cached?: { closeAt: number; count: number; layer: Layer };

  constructor(
    readonly id: string,
    readonly start: number,
    readonly length: number,
    private grid: Grid,
    public budget: number,
  ) {}
  get hasTail() {
    return this.held.size > 0 || this.pedals.size > 0;
  }
  get reserved() {
    return this.events.length + this.held.size + this.pedals.size;
  }
  get full() {
    return this.reserved + 3 > this.budget;
  }

  capture(input: PerformanceEvent, relativeBeat: number, tail = false) {
    const beat = Math.min(this.length * 2, Math.max(0, relativeBeat));
    if (tail && !this.sources.has(input.source)) return;
    if (input.type === 'noteOn') {
      if (tail || this.full || beat >= this.length) return;
      const key = JSON.stringify([input.source, input.id]);
      if (this.held.has(key)) this.release(key, beat);
      const step = this.grid === '1/8' ? 0.5 : this.grid === '1/16' ? 0.25 : 0;
      const start = step ? Math.min(this.length - step, Math.round(beat / step) * step) : beat;
      const on = { ...input, id: 'n' + ++this.serial };
      this.pedalHeld.delete(key);
      this.held.set(key, { on, offset: start - beat, start });
      this.sources.add(on.source);
      this.events.push({ beat: start, event: on });
    } else if (input.type === 'noteExpression') {
      if (this.full) return;
      const key = JSON.stringify([input.source, input.id]);
      const down = this.held.get(key);
      const held = down ?? this.pedalHeld.get(key);
      if (held && held.on.note === input.note)
        this.events.push({
          beat: Math.min(this.length * 2, Math.max(held.start, down ? beat + held.offset : beat)),
          event: { ...input, id: held.on.id },
        });
    } else if (input.type === 'noteOff') {
      this.release(JSON.stringify([input.source, input.id]), beat);
    } else {
      // Reserve enough room for a paired pedal-up and every active note-off.
      if (
        this.full &&
        !(input.type === 'sustain' && input.value < 0.5 && this.pedals.has(input.source))
      )
        return;
      if (input.type === 'sustain') {
        if (input.value >= 0.5) {
          if (tail || this.pedals.has(input.source)) return;
          this.pedals.add(input.source);
          this.pedalStarts.set(input.source, beat);
        } else {
          if (!this.pedals.delete(input.source)) return;
          this.pedalStarts.delete(input.source);
          for (const [k, h] of this.pedalHeld)
            if (h.on.source === input.source) this.pedalHeld.delete(k);
        }
      } else if (tail && !this.hasTail) return;
      // Replaying a sweep must restore the value preceding its first motion.
      if (input.type === 'automation' && this.baseline.has(input.target)) {
        const initial = this.baseline.get(input.target)!;
        if (!tail && beat > 0 && initial !== input.value)
          this.events.push({ beat: 0, event: { ...input, value: initial } });
        this.baseline.delete(input.target);
      }
      this.sources.add(input.source);
      this.events.push({ beat, event: { ...input } });
    }
  }

  private off(held: Held, beat: number): TimedEvent {
    return {
      beat: Math.min(
        this.length * 2,
        Math.max(held.start + 0.002, beat + held.offset, this.pedalStarts.get(held.on.source) ?? 0),
      ),
      event: { type: 'noteOff', note: held.on.note, source: held.on.source, id: held.on.id },
    };
  }
  private release(key: string, beat: number) {
    const held = this.held.get(key);
    if (!held) return;
    this.events.push(this.off(held, beat));
    this.held.delete(key);
    if (this.pedals.has(held.on.source)) this.pedalHeld.set(key, held);
  }

  layer(closeAt: number): Layer {
    if (this.cached?.closeAt === closeAt && this.cached.count === this.events.length)
      return this.cached.layer;
    const events = this.events.slice();
    for (const held of this.held.values()) events.push(this.off(held, closeAt));
    for (const source of this.pedals)
      events.push({
        beat: Math.min(this.length * 2, Math.max(0, closeAt)),
        event: { type: 'sustain', source, value: 0 },
      });
    const layer = { id: this.id, events: events.sort((a, b) => a.beat - b.beat) };
    this.cached = { closeAt, count: this.events.length, layer };
    return layer;
  }
}
