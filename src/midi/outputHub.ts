import { leaveMpeOutput, resetMidiChannel } from './trackOutputState';
export interface OutputScope {
  send(bytes: number[], at?: number): void;
  clear(): void;
}
type Packet = { owner: symbol; bytes: number[]; at: number; timer?: ReturnType<typeof setTimeout> };
type Device = { users: Set<symbol>; opening?: Promise<void>; queue: Packet[] };
/** A driver's clear() affects the whole port. Keep a ledger so cancelling the
 * clock or one track preserves time-stamped messages owned by other channels. */
export class MidiOutputHub {
  private debt = new Map<string, Set<number>>();
  private abandonedMpeZones = new Set<string>();
  markMpeLost(portId: string) {
    this.abandonedMpeZones.add(portId);
    for (let channel = 1; channel <= 16; channel++) this.markLost(portId, channel);
  }
  markLost(portId: string, channel: number) {
    const due = this.debt.get(portId) ?? new Set<number>();
    due.add(channel);
    this.debt.set(portId, due);
  }
  private devices = new WeakMap<MIDIOutput, Device>();
  constructor(readonly now = () => performance.now()) {}
  private device(port: MIDIOutput) {
    let d = this.devices.get(port);
    if (!d) {
      d = { users: new Set(), queue: [] };
      this.devices.set(port, d);
    }
    return d;
  }
  async open(port: MIDIOutput, owner: symbol) {
    const d = this.device(port),
      first = d.users.size === 0;
    d.users.add(owner);
    try {
      if (first) d.opening = port.open().then(() => {});
      await d.opening;
      if (!d.users.has(owner)) return;
      const due = this.debt.get(port.id);
      if (due && (due.size || this.abandonedMpeZones.has(port.id))) {
        if (port.state !== 'connected') throw Error('MIDI output disconnected.');
        for (const channel of due) {
          resetMidiChannel((b) => port.send([b[0] | (channel - 1), ...b.slice(1)]));
          due.delete(channel);
        }
        if (this.abandonedMpeZones.has(port.id)) {
          leaveMpeOutput((bytes) => port.send(bytes));
          this.abandonedMpeZones.delete(port.id);
        }
        this.debt.delete(port.id);
      }
    } catch (e) {
      this.close(port, owner);
      throw e;
    }
  }
  close(port: MIDIOutput, owner: symbol) {
    const d = this.device(port);
    if (d.users.delete(owner) && !d.users.size) {
      d.opening = undefined;
      try {
        void port.close().catch(() => {});
      } catch {}
    }
  }
  scope(
    port: MIDIOutput & { clear?: () => void },
    owner: symbol,
    onError: () => void,
  ): OutputScope {
    const d = this.device(port);
    const prune = () => {
      const now = this.now();
      d.queue = d.queue.filter((p) => p.timer !== undefined || p.at > now);
    };
    return {
      send: (bytes, at) => {
        if (port.state !== 'connected') throw Error('MIDI output disconnected.');
        if (at === undefined || at <= this.now()) {
          port.send(bytes, at);
          return;
        }
        prune();
        if (d.queue.length >= 4096) throw Error('MIDI output scheduling capacity exceeded.');
        const packet: Packet = { owner, bytes, at };
        if (typeof port.clear === 'function') port.send(bytes, at);
        else
          packet.timer = setTimeout(
            () => {
              d.queue = d.queue.filter((p) => p !== packet);
              try {
                port.send(bytes, at);
              } catch {
                onError();
              }
            },
            Math.ceil(at - this.now()),
          );
        d.queue.push(packet);
      },
      clear: () => {
        prune();
        const removed = d.queue.filter((p) => p.owner === owner);
        if (!removed.length) return;
        d.queue = d.queue.filter((p) => p.owner !== owner);
        for (const p of removed) if (p.timer !== undefined) clearTimeout(p.timer);
        if (typeof port.clear === 'function') {
          port.clear();
          for (const other of d.queue) port.send(other.bytes, other.at);
        }
      },
    };
  }
}
