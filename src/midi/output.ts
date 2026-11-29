import type { ProbeOutput } from './roundTrip';
import { MidiOutputHub } from './outputHub';
import { StudioMidiOutput } from './studioOutput';
import { MidiClockSender } from './clock';
import type { PerformanceEvent } from '../model/types';

interface OutputState {
  available: { id: string; name: string }[];
  selected: string;
  channel: number;
  opening: boolean;
  sendClock: boolean;
  message: string;
}
const off = 'Output is off.';
const dataByte = (n: number) => Math.max(0, Math.min(127, Math.round(n * 127)));

/** Session-only, opt-in destination for raw local keyboard and pad gestures. */
export class LocalMidiOutput {
  private readonly hub = new MidiOutputHub();
  private readonly owner = Symbol('virtual keys');
  readonly studio = new StudioMidiOutput(this.hub);
  readonly clock = new MidiClockSender((message, timingOnly) => {
    if (timingOnly) this.update({ sendClock: false, message });
    else this.disable(message);
  });
  private ports = new Map<string, MIDIOutput>();
  private active?: MIDIOutput;
  private requested?: MIDIOutput;
  private generation = 0;
  private held = new Map<string, number>();
  private touched = false;
  private pendingResets = new Map<string, Set<number>>();
  private listeners = new Set<() => void>();
  private state: OutputState = {
    available: [],
    selected: '',
    channel: 1,
    opening: false,
    sendClock: false,
    message: off,
  };
  snapshot = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private update(change: Partial<OutputState>) {
    this.state = { ...this.state, ...change };
    for (const fn of this.listeners) fn();
  }
  setPorts(ports: Iterable<MIDIOutput>) {
    this.ports = new Map(
      Array.from(ports)
        .filter((p) => p.state === 'connected')
        .map((p) => [p.id, p]),
    );
    this.studio.setPorts(this.ports);
    const available = Array.from(this.ports.values(), (p) => ({
      id: p.id,
      name: p.name || 'Unnamed MIDI output',
    }));
    if (this.requested && this.ports.get(this.requested.id) !== this.requested) {
      this.disable('Output disconnected. Choose an output again to resume sending.');
    }
    if (
      available.length !== this.state.available.length ||
      available.some(
        (p, i) => p.id !== this.state.available[i].id || p.name !== this.state.available[i].name,
      )
    )
      this.update({ available });
  }
  openProbe(id: string): ProbeOutput {
    const port = this.ports.get(id);
    if (!port || port.state !== 'connected') throw Error('Test output unavailable.');
    const owner = Symbol('MIDI return-path test');
    return {
      ready: this.hub.open(port, owner),
      close: () => this.hub.close(port, owner),
      send: bytes => {
        if (port.state !== 'connected' || this.ports.get(id) !== port) throw Error('Test output disconnected.');
        port.send(bytes);
      },
    };
  }
  private closePort(port: MIDIOutput) {
    try {
      this.hub.close(port, this.owner);
    } catch {
      /* The driver may have disconnected. */
    }
  }
  private resetChannel(port: MIDIOutput, channel: number) {
    port.send([0xb0 | channel, 64, 0]);
    port.send([0xb0 | channel, 123, 0]);
    port.send([0xb0 | channel, 120, 0]);
    port.send([0xe0 | channel, 0, 64]);
    port.send([0xb0 | channel, 1, 0]);
    port.send([0xd0 | channel, 0]);
  }
  private release(port: MIDIOutput, force = false) {
    const channel = this.state.channel - 1;
    try {
      if (force || this.touched) {
        for (const note of this.held.values()) port.send([0x80 | channel, note, 0]);
        this.resetChannel(port, channel);
      }
    } catch (error) {
      const debt = this.pendingResets.get(port.id) ?? new Set<number>();
      debt.add(channel);
      this.pendingResets.set(port.id, debt);
      throw error;
    } finally {
      this.held.clear();
      this.touched = false;
    }
  }
  disable(message = off) {
    const port = this.active;
    this.clock.attach();
    this.active = undefined;
    this.requested = undefined;
    this.studio.reserveLocal('', 0);
    this.generation++;
    if (port) {
      try {
        this.release(port);
      } catch {
        /* A lost port cannot receive cleanup. */
      }
      this.closePort(port);
    }
    this.held.clear();
    this.touched = false;
    if (this.state.selected || this.state.message !== message || this.state.opening)
      this.update({ selected: '', opening: false, sendClock: false, message });
  }
  async select(id: string) {
    if (id && id === this.state.selected) return;
    this.disable();
    if (!id) return;
    const port = this.ports.get(id);
    if (!port) {
      this.update({ message: 'That output is unavailable. Reconnect it and choose it again.' });
      return;
    }
    const epoch = this.generation;
    this.requested = port;
    this.studio.reserveLocal(id, this.state.channel);
    this.update({ selected: id, opening: true, message: 'Opening MIDI output…' });
    try {
      await this.hub.open(port, this.owner);
      if (epoch !== this.generation) {
        if (this.requested !== port) this.closePort(port);
        return;
      }
      if (this.ports.get(id) !== port || port.state !== 'connected') throw Error('offline');
      for (const channel of this.pendingResets.get(id) ?? []) this.resetChannel(port, channel);
      this.pendingResets.delete(id);
      this.active = port;
      const clockPort = this.hub.scope(port, this.owner, () =>
        this.disable('MIDI clock output failed. Reconnect the device.'),
      );
      this.clock.attach(
        typeof (port as MIDIOutput & { clear?: () => void }).clear === 'function'
          ? clockPort
          : { send: clockPort.send },
      );
      this.update({
        opening: false,
        message: 'Sending local keys and pads to ' + (port.name || 'MIDI output') + '.',
      });
    } catch {
      if (epoch === this.generation) {
        this.disable('Could not open the output. Reconnect it and choose it again.');
        this.closePort(port);
      }
    }
  }
  setClockEnabled(enabled: boolean) {
    const armed = Boolean(enabled && this.active);
    this.clock.arm(armed);
    this.update({ sendClock: armed });
  }
  setChannel(channel: number) {
    if (!Number.isInteger(channel) || channel < 1 || channel > 16 || channel === this.state.channel)
      return;
    this.panic();
    this.studio.reserveLocal(this.state.selected, channel);
    this.update({ channel });
  }
  panic(force = false) {
    if (force) this.clock.stop();
    if (!this.active) return;
    try {
      this.release(this.active, force);
    } catch {
      this.disable('MIDI output stopped responding. Choose it again to retry.');
    }
  }
  send(e: PerformanceEvent) {
    const port = this.active;
    if (!port || e.source !== 'keys' || e.type === 'automation' || e.type === 'noteExpression' || e.type === 'zoneExpression') return;
    const ch = this.state.channel - 1;
    let bytes: number[];
    switch (e.type) {
      case 'noteOn':
        if (this.held.has(e.id)) return;
        this.held.set(e.id, e.note);
        bytes = [0x90 | ch, e.note, Math.max(1, dataByte(e.velocity))];
        break;
      case 'noteOff': {
        const pitch = this.held.get(e.id);
        if (pitch === undefined) return;
        this.held.delete(e.id);
        bytes = [0x80 | ch, pitch, 0];
        break;
      }
      case 'sustain':
        bytes = [0xb0 | ch, 64, e.value >= 0.5 ? 127 : 0];
        break;
      case 'mod':
        bytes = [0xb0 | ch, 1, dataByte(e.value)];
        break;
      case 'bend': {
        const bend = Math.round(
          8192 + Math.max(-1, Math.min(1, e.value)) * (e.value < 0 ? 8192 : 8191),
        );
        bytes = [0xe0 | ch, bend & 127, bend >> 7];
        break;
      }
      case 'pressure':
        bytes =
          e.note === undefined
            ? [0xd0 | ch, dataByte(e.value)]
            : [0xa0 | ch, e.note, dataByte(e.value)];
        break;
    }
    try {
      this.touched = true;
      port.send(bytes);
    } catch {
      this.disable('MIDI output stopped responding. Choose it again to retry.');
    }
  }
  dispose() {
    this.studio.dispose();
    this.disable();
    this.ports.clear();
    this.listeners.clear();
  }
}
