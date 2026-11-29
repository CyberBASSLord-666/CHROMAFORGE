export const PROBES = 16;
export interface ProbeOutput {
  ready: Promise<unknown>;
  send(bytes: number[]): void;
  close(): void;
}
type Status = 'idle' | 'opening' | 'running' | 'finished' | 'cancelled' | 'error';
type Report = {
  status: Status;
  sent: number;
  received: number;
  duplicates: number;
  fallbackTimestamps: number;
  message: string;
  median?: number;
  p95?: number;
  spread?: number;
};
const blank = (status: Status, message: string): Report => ({
  status,
  message,
  sent: 0,
  received: 0,
  duplicates: 0,
  fallbackTimestamps: 0,
});
const running = (s: Status) => s === 'running' || s === 'opening';
export const isMeasuring = (s: Report) => running(s.status);
export function roundTripStats(samples: number[]) {
  if (!samples.length) return {};
  const sorted = [...samples].sort((a, b) => a - b);
  const pct = (q: number) => sorted[Math.max(0, Math.ceil(sorted.length * q) - 1)];
  const median =
    (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
  if (samples.length === 1) return { median };
  return { median, p95: pct(0.95), spread: pct(0.95) - pct(0.05) };
}
type Probe = { sent: number; returned: boolean };
interface Run {
  input: MIDIInput;
  output: ProbeOutput;
  cleanup: () => void;
  seed: number;
  probes: Map<number, Probe>;
  samples: number[];
  timer?: ReturnType<typeof setTimeout>;
}

/** An explicit poly-pressure echo test. Never emits notes, program changes, SysEx or MIDI clock. */
export class MidiRoundTrip {
  private current?: Run;
  private guard = new Map<string, { keys: Set<number>; expires: number }>();
  private state: Report = blank('idle', 'Choose the sending port and its connected return input.');
  private subscribers = new Set<() => void>();
  constructor(private now = () => performance.now()) {}
  snapshot = () => this.state;
  subscribe = (fn: () => void) => {
    this.subscribers.add(fn);
    return () => {
      this.subscribers.delete(fn);
    };
  };
  private update(change: Partial<Report>) {
    this.state = { ...this.state, ...change };
    for (const fn of this.subscribers) fn();
  }
  private finish(status: Status, message: string) {
    const run = this.current;
    if (run) {
      this.current = undefined;
      clearTimeout(run.timer);
      run.cleanup();
      run.output.close();
      for (const [id, guard] of this.guard) if (guard.expires < this.now()) this.guard.delete(id);
      if (run.probes.size)
        this.guard.set(run.input.id, {
          keys: new Set(run.probes.keys()),
          expires: this.now() + 2000,
        });
    }
    this.update({ ...roundTripStats(run?.samples ?? []), status, message });
  }
  cancel = (message = 'Measurement cancelled.') => {
    if (this.current) this.finish('cancelled', message);
  };
  private key(bytes: ArrayLike<number>) {
    return bytes.length === 3 && bytes[0] === 0xaf ? bytes[1] * 128 + bytes[2] : -1;
  }
  /** Keep the tagged return packets out of MIDI Learn, the looper and the instrument. */
  isProbe(input: string, bytes: ArrayLike<number>) {
    const key = this.key(bytes),
      run = this.current,
      guard = this.guard.get(input);
    return Boolean(
      (run?.input.id === input && run.probes.has(key)) ||
        (guard && guard.expires >= this.now() && guard.keys.has(key)),
    );
  }
  private tick(run: Run) {
    if (this.current !== run) return;
    if (run.input.state !== 'connected') {
      this.finish('error', 'The return input disconnected. Reconnect it and run again.');
      return;
    }
    const i = this.state.sent;
    if (i >= PROBES) {
      this.finish(
        'finished',
        run.samples.length === PROBES
          ? 'All 16 probes returned.'
          : run.samples.length
            ? 'Some probes did not return. Check the cable or routing and repeat.'
            : 'No echo returned. Connect the selected output to the return input, enable an unfiltered thru path, and try again.',
      );
      return;
    }
    const key = (run.seed + 997 * i) & 16383;
    run.probes.set(key, { sent: this.now(), returned: false });
    this.update({ sent: i + 1 });
    try {
      run.output.send([0xaf, key >> 7, key & 127]);
    } catch {
      this.finish(
        'error',
        'The test output disconnected or stopped accepting MIDI. Reconnect it and run again.',
      );
      return;
    }
    if (this.current === run)
      run.timer = setTimeout(() => this.tick(run), i === PROBES - 1 ? 900 : 60);
  }
  async start(input: MIDIInput | undefined, acquire: () => ProbeOutput, keepOpen: () => boolean) {
    this.cancel();
    this.state = blank('opening', 'Opening the selected return path…');
    this.update({});
    if (!input || input.state !== 'connected') {
      this.finish('error', 'Choose a connected return input.');
      return;
    }
    let output: ProbeOutput;
    try {
      output = acquire();
    } catch {
      this.finish('error', 'Choose a connected test output.');
      return;
    }
    const alreadyOpen = input.connection === 'open';
    const closeInput = () => {
      if (!alreadyOpen && !keepOpen()) void input.close().catch(() => {});
    };
    const run: Run = {
      input,
      output,
      seed: crypto.getRandomValues(new Uint16Array(1))[0] & 16383,
      probes: new Map(),
      samples: [],
      cleanup: () => {
        input.removeEventListener('midimessage', onMessage);
        closeInput();
      },
    };
    const onMessage = (event: MIDIMessageEvent) => {
      if (this.current !== run || !event.data) return;
      const probe = run.probes.get(this.key(event.data));
      if (!probe) return;
      if (probe.returned) {
        this.update({ duplicates: this.state.duplicates + 1 });
        return;
      }
      const now = this.now();
      // MIDIMessageEvent timestamps and performance.now() share the document's time origin.
      // Native drivers with a missing, future or coarse pre-send stamp use callback arrival.
      const stamped =
        event.timeStamp > 0 && event.timeStamp >= probe.sent && event.timeStamp <= now;
      const timestamp = stamped ? event.timeStamp : now;
      probe.returned = true;
      run.samples.push(timestamp - probe.sent);
      this.update({
        received: run.samples.length,
        fallbackTimestamps: this.state.fallbackTimestamps + (stamped ? 0 : 1),
      });
      if (run.samples.length === PROBES) this.finish('finished', 'All 16 probes returned.');
    };
    this.current = run;
    input.addEventListener('midimessage', onMessage);
    run.timer = setTimeout(() => {
      if (this.current === run)
        this.finish('error', 'Opening MIDI timed out. Reconnect the ports and try again.');
    }, 3000);
    try {
      await Promise.all([
        output.ready,
        input.open().then(() => {
          if (this.current !== run && this.current?.input !== input) closeInput();
        }),
      ]);
      if (this.current !== run) return;
      clearTimeout(run.timer);
      this.update({ status: 'running', message: 'Measuring the selected MIDI return path…' });
      this.tick(run);
    } catch {
      if (this.current === run)
        this.finish(
          'error',
          'Could not open this MIDI return path. Check both ports and try again.',
        );
    }
  }
}
