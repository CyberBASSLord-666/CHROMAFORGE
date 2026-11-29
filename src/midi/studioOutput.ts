import type { StudioTrack } from '../studio/model';
import type { MidiDestination } from '../studio/midiDestination';
import { MidiOutputHub, type OutputScope } from './outputHub';
import { selectRpn } from './mpeWire';
import {
  leaveMpeOutput,
  resetOutput,
  setupMpeOutput,
  TrackOutputState,
  type TrackMidiEvent,
} from './trackOutputState';
type Packet = { at: number; event: TrackMidiEvent };
type Lease = { owner: symbol; port: MIDIOutput; scope: OutputScope; ready: boolean };
type Lane = {
  route: MidiDestination;
  silent: boolean;
  live: TrackOutputState;
  planned: TrackOutputState;
  future: Packet[];
  lease?: Lease;
  blocked: boolean;
};
type Status = { state: 'armed' | 'opening' | 'off'; message: string };
const closed: Status = { state: 'off', message: 'Hardware is disarmed.' };
const fresh = (route: MidiDestination, bendRange: number) =>
  new TrackOutputState(!!route.mpe, bendRange);
const unassigned: MidiDestination = { portId: '', portName: '', channel: 1 };
const same = (a: MidiDestination, b: MidiDestination) =>
  a.portId === b.portId && a.channel === b.channel && !!a.mpe === !!b.mpe;
const overlaps = (a: MidiDestination, b: MidiDestination) =>
  a.portId === b.portId && (a.mpe || b.mpe || a.channel === b.channel);
/** Only Studio's arrangement scheduler feeds these lanes. Incoming MIDI and
 * Session/live gestures have no path back to arrangement outputs. */
export class StudioMidiOutput {
  private ports = new Map<string, MIDIOutput>();
  private lanes = new Map<string, Lane>();
  private conflicts = { id: '', channel: 0 };
  private markLost(lane: Lane) {
    if (lane.route.mpe) {
      this.hub.markMpeLost(lane.route.portId);
    } else this.hub.markLost(lane.route.portId, lane.route.channel);
  }
  private state: Record<string, Status> = {};
  private listeners = new Set<() => void>();
  private running = false;
  constructor(private hub: MidiOutputHub) {}
  snapshot = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private publish(id: string, s: Status) {
    this.state = { ...this.state, [id]: s };
    for (const fn of this.listeners) fn();
  }
  setPorts(ports: Map<string, MIDIOutput>) {
    this.ports = ports;
    for (const [id, lane] of this.lanes)
      if (lane.lease && ports.get(lane.route.portId) !== lane.lease.port) {
        if (lane.lease.ready) this.markLost(lane);
        this.disarm(id, 'Output disconnected. Reconnect it and arm the track again.');
      }
  }
  reserveLocal(id: string, channel: number) {
    this.conflicts = { id, channel };
    for (const [key, lane] of this.lanes)
      if (
        lane.lease &&
        lane.route.portId === id &&
        (lane.route.mpe || lane.route.channel === channel)
      )
        this.disarm(key, 'Local keyboard output now uses this channel. Choose another channel.');
  }
  setTracks(tracks: StudioTrack[], mutedGroups: readonly string[] = []) {
    const solo = tracks.some((t) => t.solo);
    const ids = new Set<string>();
    for (const track of tracks) {
      if (track.kind !== 'synth') continue;
      const route = track.midiOut ?? unassigned,
        id = track.id,
        silent =
          track.mute ||
          (solo && !track.solo) ||
          (!!track.route?.group && mutedGroups.includes(track.route.group));
      ids.add(id);
      const old = this.lanes.get(id);
      if (!old) {
        this.lanes.set(id, {
          route,
          silent,
          live: fresh(route, track.patch.bendRange),
          planned: fresh(route, track.patch.bendRange),
          future: [],
          blocked: false,
        });
        continue;
      }
      if (!same(old.route, route)) this.disarm(id);
      old.route = route;
      if (old.lease?.ready && !route.mpe && old.live.bendRange !== track.patch.bendRange) {
        try {
          selectRpn(0, 0, track.patch.bendRange, (b) => this.write(old, b));
        } catch {
          this.disarm(id, 'Hardware output failed. Reconnect and arm the track again.');
        }
      }
      old.live.mpe = old.planned.mpe = !!route.mpe;
      old.live.bendRange = old.planned.bendRange = track.patch.bendRange;
      if (silent !== old.silent) {
        old.silent = silent;
        if (old.lease?.ready) this.refresh(id, old);
      }
    }
    for (const id of this.lanes.keys())
      if (!ids.has(id)) {
        this.disarm(id);
        this.lanes.delete(id);
        const next = { ...this.state };
        delete next[id];
        this.state = next;
      }
  }
  private write(lane: Lane, bytes: number[], at?: number) {
    const lease = lane.lease;
    if (!lease?.ready) return;
    lease.scope.send(
      [bytes[0] | (lane.route.mpe ? 0 : lane.route.channel - 1), ...bytes.slice(1)],
      at,
    );
  }
  private advance(l: Lane) {
    const now = this.hub.now();
    let n = 0;
    for (const p of l.future) {
      if (p.at > now) break;
      l.live.apply(p.event);
      n++;
    }
    if (n) l.future.splice(0, n);
  }
  private refresh(id: string, l: Lane) {
    try {
      this.advance(l);
      l.lease?.scope.clear();
      resetOutput((b) => this.write(l, b), !!l.route.mpe);
      l.planned = l.live.copy();
      if (l.silent) return;
      l.live.chase((b) => this.write(l, b));
      for (const p of l.future) l.planned.apply(p.event, (b) => this.write(l, b, p.at));
    } catch {
      this.disarm(id, 'Hardware output failed. Reconnect and arm this track again.');
    }
  }
  async arm(id: string) {
    const l = this.lanes.get(id);
    if (!l || l.lease) return;
    const { portId, channel } = l.route,
      port = this.ports.get(portId);
    if (!port) {
      this.publish(id, {
        state: 'off',
        message: 'Output unavailable. Connect MIDI and choose a named output.',
      });
      return;
    }
    const reserved =
      this.conflicts.id === portId && (l.route.mpe || this.conflicts.channel === channel);
    if (
      reserved ||
      Array.from(this.lanes.values()).some(
        (other) => other !== l && other.lease && overlaps(other.route, l.route),
      )
    ) {
      this.publish(id, {
        state: 'off',
        message: 'This output channel is already in use. Choose another channel.',
      });
      return;
    }
    const owner = Symbol(id);
    const lease: Lease = {
      owner,
      port,
      scope: this.hub.scope(port, owner, () =>
        this.disarm(id, 'Hardware output failed. Reconnect and arm again.'),
      ),
      ready: false,
    };
    l.lease = lease;
    this.publish(id, { state: 'opening', message: 'Opening ' + l.route.portName + '…' });
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        this.hub.open(port, owner),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(Error('MIDI output timed out.')), 5000);
        }),
      ]);
      if (l.lease !== lease) {
        this.hub.close(port, owner);
        return;
      }
      if (port.state !== 'connected' || this.ports.get(portId) !== port) throw Error('offline');
      lease.ready = true;
      if (l.route.mpe) setupMpeOutput((b) => this.write(l, b));
      else selectRpn(0, 0, l.live.bendRange, (b) => this.write(l, b));
      if (this.running) this.refresh(id, l);
      if (l.lease === lease)
        this.publish(id, {
          state: 'armed',
          message:
            'Armed · ' +
            l.route.portName +
            (l.route.mpe ? ' · MPE lower zone' : ' · channel ' + channel),
        });
    } catch {
      if (l.lease === lease)
        this.disarm(id, 'Could not open the MIDI output. Check the device and arm again.');
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }
  disarm(id: string, message = closed.message) {
    const l = this.lanes.get(id),
      lease = l?.lease;
    if (l && lease) {
      try {
        lease.scope.clear();
        if (lease.ready) {
          resetOutput((b) => this.write(l, b), !!l.route.mpe);
          if (l.route.mpe) leaveMpeOutput((b) => this.write(l, b));
        }
      } catch {
        this.markLost(l);
      }
      l.lease = undefined;
      this.hub.close(lease.port, lease.owner);
    }
    this.publish(id, { state: 'off', message });
  }
  disarmAll = () => {
    for (const [id, l] of this.lanes) if (l.lease) this.disarm(id);
  };
  begin() {
    this.running = true;
  }
  event(id: string, e: TrackMidiEvent, at: number) {
    const l = this.lanes.get(id);
    if (!this.running || !l || e.type === 'automation' || l.blocked) return;
    try {
      this.advance(l);
      if (l.future.length >= 2048)
        throw Error('This hardware part has too many events in one scheduling window.');
      const due = Math.max(at, l.future.at(-1)?.at ?? at);
      l.future.push({ at: due, event: e });
      if (l.lease?.ready && !l.silent) l.planned.apply(e, (b) => this.write(l, b, due));
    } catch (e) {
      this.disarm(id, e instanceof Error ? e.message : 'Hardware scheduling failed.');
      l.blocked = true;
      l.future = [];
      l.live = fresh(l.route, l.live.bendRange);
      l.planned = fresh(l.route, l.live.bendRange);
    }
  }
  cutAt(id: string, at: number) {
    const l = this.lanes.get(id);
    if (!l || !this.running) return;
    try {
      this.advance(l);
      if (l.future.some((p) => p.at >= at)) {
        l.future = l.future.filter((p) => p.at < at);
        l.lease?.scope.clear();
        l.planned = l.live.copy();
        if (l.lease?.ready && !l.silent)
          for (const p of l.future) l.planned.apply(p.event, (b) => this.write(l, b, p.at));
      }
      this.event(id, { type: 'cut' }, at);
    } catch {
      this.disarm(id, 'Hardware scheduling failed. Reconnect and arm again.');
    }
  }
  finish(at: number) {
    for (const id of this.lanes.keys()) this.cutAt(id, at);
  }
  stop() {
    const wasRunning = this.running;
    this.running = false;
    for (const [id, l] of this.lanes) {
      if (wasRunning && l.lease?.ready) {
        try {
          l.lease.scope.clear();
          resetOutput((b) => this.write(l, b), !!l.route.mpe);
        } catch {
          this.disarm(id, 'MIDI output disconnected. Reconnect and arm again.');
        }
      }
      l.live = fresh(l.route, l.live.bendRange);
      l.planned = fresh(l.route, l.live.bendRange);
      l.future = [];
      l.blocked = false;
    }
  }
  dispose() {
    this.stop();
    this.disarmAll();
    this.lanes.clear();
    this.listeners.clear();
  }
}
