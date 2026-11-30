/** MIDI clock is channel-independent. A song-position unit contains six of the
 * 24 clock pulses per quarter note. Device timestamps use performance.now(). */
const PPQ = 24;
export type RemoteTransport = { kind: 'start' | 'continue' | 'stop'; beat: number };
export interface ArrangementMidiClock {
  begin(): void;
  window(from: number, to: number, millisecondsAt: (beat: number) => number): void;
  finish(at: number): void;
  stop(): void;
}
type ClockPort = Pick<MIDIOutput, 'send'> & { clear?: () => void };
interface PendingMessage {
  at: number;
  bytes: number[];
}
export class MidiClockSender implements ArrangementMidiClock {
  private port?: ClockPort;
  private enabled = false;
  private active = false;
  private engaged = false;
  private next = 0;
  private future: PendingMessage[] = [];
  private timer?: ReturnType<typeof setTimeout>;
  private pendingStop: number | null = null;
  constructor(
    private readonly fail: (reason: string, timingOnly?: boolean) => void,
    private readonly now = () => performance.now(),
  ) {}
  attach(port?: ClockPort) {
    this.cancel();
    this.port = port;
    this.enabled = false;
  }
  arm(value: boolean) {
    if (!value) this.cancel();
    this.enabled = !!this.port && value;
  }
  begin() {
    this.cancel();
    this.active = true;
  }
  private emit(port: ClockPort, bytes: number[], at?: number) {
    try {
      port.send(bytes, at);
      return true;
    } catch {
      this.clear();
      this.port = undefined;
      this.engaged = false;
      this.enabled = false;
      this.pendingStop = null;
      this.fail('MIDI clock output failed. Reconnect and arm the output again.');
      return false;
    }
  }
  private write(bytes: number[], at?: number) {
    const port = this.port;
    if (!port) return false;
    if (at === undefined) return this.emit(port, bytes);
    const entry: PendingMessage = { bytes, at };
    if (typeof port.clear === 'function') {
      if (!this.emit(port, bytes, at)) return false;
      if (at > this.now()) this.future.push(entry);
      return true;
    }
    // Ports without clear() need a retractable queue. Preserve wire order for
    // equal timestamps (position, continue, pulse), even across a timer tick.
    const index = this.future.findIndex((message) => message.at > at);
    if (index === -1) this.future.push(entry);
    else this.future.splice(index, 0, entry);
    if (index === 0 || this.timer === undefined || this.future[0].at <= this.now())
      return this.flush(port);
    return true;
  }
  private flush(port: ClockPort) {
    clearTimeout(this.timer);
    this.timer = undefined;
    while (this.future.length) {
      const first = this.future[0];
      const delay = first.at - this.now();
      if (delay > 0) {
        this.timer = setTimeout(() => this.flush(port), Math.ceil(delay));
        break;
      }
      this.future.shift();
      if (!this.emit(port, first.bytes, first.at)) return false;
    }
    return true;
  }
  private prune() {
    const t = this.now();
    if (typeof this.port?.clear === 'function')
      this.future = this.future.filter((e) => e.at > t);
    if (
      this.pendingStop !== null &&
      this.pendingStop <= t &&
      !this.future.some((e) => e.bytes[0] === 0xfc)
    )
      this.pendingStop = null;
  }
  private clear() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.future = [];
    try {
      this.port?.clear?.();
    } catch {
      /* The port may already have disconnected. */
    }
  }
  private cancel() {
    this.prune();
    if (this.engaged || this.pendingStop !== null) {
      this.engaged = false;
      this.pendingStop = null;
      this.clear();
      this.write([0xfc]);
    }
  }
  window(from: number, to: number, timeAt: (beat: number) => number) {
    if (!this.active || !this.port || !this.enabled || to <= from) return;
    this.prune();
    if (!this.engaged) {
      // Joining a running song uses a position a MIDI 1.0 receiver can represent.
      this.next = Math.ceil(from * 4 - 1e-7) * 6;
      if (this.next / PPQ >= to - 1e-8) return;
      const spp = this.next / 6,
        at = timeAt(this.next / PPQ);
      if (spp > 16383) {
        this.active = false;
        this.enabled = false;
        this.fail(
          'This section exceeds the MIDI Song Position Pointer range. Clock was disarmed.',
          true,
        );
        return;
      }
      if (spp && !this.write([0xf2, spp & 127, spp >> 7], at)) return;
      if (!this.write([spp ? 0xfb : 0xfa], at)) return;
      this.engaged = true;
    }
    for (; this.next / PPQ < to - 1e-8; this.next++) {
      if (this.next / PPQ < from - 1e-7) continue;
      if (!this.write([0xf8], timeAt(this.next / PPQ))) return;
    }
  }
  finish(at: number) {
    this.active = false;
    if (!this.engaged) return;
    this.prune();
    // A scene launch may supersede clock bytes already in the look-ahead window.
    if (this.future.some((e) => e.at >= at)) {
      const retained = this.future.filter((e) => e.at < at);
      this.clear();
      for (const e of retained) if (!this.write(e.bytes, e.at)) return;
    }
    this.engaged = false;
    if (this.write([0xfc], at)) this.pendingStop = at;
  }
  stop() {
    this.active = false;
    this.cancel();
  }
}

function outputStamp(audio: AudioContext) {
  try {
    return audio.getOutputTimestamp?.();
  } catch {
    return undefined;
  }
}
export function outputWallTime(ctx: BaseAudioContext, when: number, now = performance.now()) {
  const audio = ctx as AudioContext,
    stamp = outputStamp(audio);
  if (
    stamp?.contextTime &&
    typeof stamp.performanceTime === 'number' &&
    stamp.performanceTime > 0 &&
    Math.abs(now - stamp.performanceTime) < 500
  ) {
    return Math.max(now, stamp.performanceTime + 1000 * (when - stamp.contextTime));
  }
  return Math.max(
    now,
    now + 1000 * (when - ctx.currentTime + (audio.baseLatency || 0) + (audio.outputLatency || 0)),
  );
}

interface ClockReading {
  bpm: number | null;
  jitterMs: number | null;
  rejected: number;
  ticks: number;
  active: boolean;
  running: boolean;
  beat: number;
  follow: boolean;
  notice: string;
}
const fresh = (): ClockReading => ({
  bpm: null,
  jitterMs: null,
  rejected: 0,
  ticks: 0,
  active: false,
  running: false,
  beat: 0,
  follow: false,
  notice: '',
});
const median = (list: number[]) => {
  const a = [...list].sort((x, y) => x - y),
    mid = Math.floor(a.length / 2);
  return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
};
/** A timing monitor and optional transport remote. It never echoes an input
 * byte, changes the conductor, or opens an audio context on hardware input. */
export class MidiClockInput {
  private state = fresh();
  private last: number | null = null;
  private intervals: number[] = [];
  private timer?: ReturnType<typeof setTimeout>;
  private current = 0;
  private lastPublish = -Infinity;
  private nextPosition: number | null = null;
  private recent = 0;
  private listeners = new Set<() => void>();
  private handler?: (cmd: RemoteTransport) => Promise<void> | void;
  private generation = 0;
  snapshot = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private publish(changes: Partial<ClockReading>) {
    this.state = { ...this.state, ...changes };
    for (const fn of this.listeners) fn();
  }
  bind(handler: (cmd: RemoteTransport) => Promise<void> | void) {
    this.handler = handler;
    return () => {
      if (this.handler === handler) this.handler = undefined;
    };
  }
  follow(enabled: boolean) {
    this.generation++;
    this.publish({ follow: enabled, notice: '' });
  }
  private command(kind: RemoteTransport['kind']) {
    if (!this.state.follow || !this.handler) return;
    const gen = ++this.generation;
    try {
      Promise.resolve(this.handler({ kind, beat: this.current / PPQ })).catch((e) => {
        if (gen === this.generation)
          this.publish({
            notice: e instanceof Error ? e.message : 'External transport command failed.',
          });
      });
    } catch (e) {
      this.publish({
        notice: e instanceof Error ? e.message : 'External transport command failed.',
      });
    }
  }
  private checkLiveness = () => {
    if (performance.now() - this.recent >= 1000) {
      this.timer = undefined;
      this.last = null;
      this.intervals = [];
      this.publish({ active: false });
    } else this.timer = setTimeout(this.checkLiveness, 1000);
  };
  receive(data: ArrayLike<number>, at: number): boolean {
    const status = data[0];
    if (![0xf2, 0xf8, 0xfa, 0xfb, 0xfc].includes(status)) return false;
    if (status === 0xf2) {
      if (
        data.length !== 3 ||
        ![data[1], data[2]].every((n) => Number.isInteger(n) && n >= 0 && n < 128)
      )
        return true;
      this.nextPosition = (data[1] + 128 * data[2]) * 6;
      if (!this.state.running) this.current = this.nextPosition;
      this.publish({ beat: this.current / PPQ });
      return true;
    }
    if (status !== 0xf8) {
      const kind = status === 0xfa ? 'start' : status === 0xfb ? 'continue' : 'stop';
      if (kind === 'start') this.current = 0;
      if (kind === 'continue' && this.nextPosition !== null) this.current = this.nextPosition;
      this.nextPosition = null;
      this.publish({ running: kind !== 'stop', beat: this.current / PPQ, notice: '' });
      this.command(kind);
      return true;
    }
    if (!Number.isFinite(at)) return true;
    this.current += this.state.running ? 1 : 0;
    this.recent = performance.now();
    if (!this.timer) this.timer = setTimeout(this.checkLiveness, 1000);

    if (this.last !== null) {
      const gap = at - this.last;
      if (gap >= 3 && gap <= 150) {
        this.intervals.push(gap);
        if (this.intervals.length > 48) this.intervals.shift();
      } else {
        this.rejected++;
        if (gap > 150) this.intervals = [];
      }
    }
    if (this.last === null || at > this.last) this.last = at;
    // Keep the mutable tally out of the subscription snapshot between paints.
    this.count++;
    if (at - this.lastPublish >= 180 || !this.state.active) {
      this.lastPublish = at;
      let bpm: number | null = null,
        jitterMs: number | null = null;
      if (this.intervals.length >= 4) {
        const center = median(this.intervals);
        bpm = 60000 / (PPQ * center);
        jitterMs = Math.sqrt(
          this.intervals.reduce((n, d) => n + (d - center) ** 2, 0) / this.intervals.length,
        );
      }
      this.publish({
        active: true,
        bpm,
        jitterMs,
        rejected: this.rejected,
        ticks: this.count,
        beat: this.current / PPQ,
      });
    }
    return true;
  }
  private count = 0;
  private rejected = 0;
  reset() {
    if (this.state.follow && this.state.running) this.command('stop');
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.generation++;
    this.last = null;
    this.intervals = [];
    this.current = 0;
    this.nextPosition = null;
    this.count = 0;
    this.rejected = 0;
    this.lastPublish = -Infinity;
    this.publish(fresh());
  }
  dispose() {
    this.reset();
    this.handler = undefined;
    this.listeners.clear();
  }
}
