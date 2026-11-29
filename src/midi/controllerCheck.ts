import type { ControlTarget } from '../model/types';
import type { ChannelMessage } from './protocol';

export type ControllerOrigin = 'unspecified' | 'external-controller' | 'virtual-or-simulated';

/** Counts the selected input before channel filtering. It retains no performance or device ID in the report. */
export class ControllerCheck {
  private session?: {
    id: string;
    name: string;
    origin: ControllerOrigin;
    startedAt: string;
    endedAt?: string;
    endReason?: string;
    connected: boolean;
    disconnects: number;
    reconnects: number;
    messagesAfterReconnect: number;
    messages: number;
    noteOns: number;
    noteOffs: number;
    paired: number;
    interrupted: number;
    unmatched: number;
    held: number;
    notes: Uint32Array;
    minVelocity: number;
    maxVelocity: number;
    pedalDown: boolean;
    pedalUp: boolean;
    bend: number;
    pressure: number;
    polyPressure: number;
    channels: Set<number>;
    controls: Set<number>;
    learned: Map<ControlTarget, { target: ControlTarget; channel: number; cc: number }>;
    moved: Set<ControlTarget>;
  };

  get running() {
    return Boolean(this.session && !this.session.endedAt);
  }

  start(id: string, name: string, origin: ControllerOrigin) {
    this.session = {
      id,
      name,
      origin,
      startedAt: new Date().toISOString(),
      connected: true,
      disconnects: 0,
      reconnects: 0,
      messagesAfterReconnect: 0,
      messages: 0,
      noteOns: 0,
      noteOffs: 0,
      paired: 0,
      interrupted: 0,
      unmatched: 0,
      held: 0,
      notes: new Uint32Array(16 * 128),
      minVelocity: 127,
      maxVelocity: 0,
      pedalDown: false,
      pedalUp: false,
      bend: 0,
      pressure: 0,
      polyPressure: 0,
      channels: new Set(),
      controls: new Set(),
      learned: new Map(),
      moved: new Set(),
    };
  }

  stop(reason = 'Finished by the musician') {
    if (this.session && !this.session.endedAt) {
      this.session.endedAt = new Date().toISOString();
      this.session.endReason = reason;
    }
  }

  connection(id: string, connected: boolean) {
    const s = this.session;
    if (!s || s.endedAt || s.id !== id || s.connected === connected) return;
    s.connected = connected;
    if (connected) {
      s.reconnects++;
    } else {
      s.disconnects++;
      s.interrupted += s.held;
      s.held = 0;
      s.notes.fill(0);
    }
  }

  learned(id: string, target: ControlTarget, channel: number, cc: number) {
    const s = this.session;
    if (s && s.id === id && !s.endedAt && s.connected)
      s.learned.set(target, { target, channel, cc });
  }

  moved(id: string, target: ControlTarget) {
    const s = this.session;
    if (s && s.id === id && !s.endedAt && s.connected) s.moved.add(target);
  }

  receive(id: string, m: ChannelMessage) {
    const s = this.session;
    if (!s || s.endedAt || s.id !== id || !s.connected) return;
    s.messages++;
    if (s.reconnects) s.messagesAfterReconnect++;
    s.channels.add(m.channel);
    if (m.kind === 'on' || m.kind === 'off') {
      const key = (m.channel - 1) * 128 + m.note;
      if (m.kind === 'on') {
        const v = Math.round(m.value * 127);
        s.minVelocity = Math.min(v, s.minVelocity);
        s.maxVelocity = Math.max(v, s.maxVelocity);
        s.notes[key]++;
        s.held++;
        s.noteOns++;
      } else {
        s.noteOffs++;
        if (s.notes[key]) {
          s.notes[key]--;
          s.held--;
          s.paired++;
        } else s.unmatched++;
      }
    } else if (m.kind === 'cc') {
      s.controls.add(m.cc);
      if (m.cc === 64) {
        if (m.value >= 64) s.pedalDown = true;
        else s.pedalUp = true;
      }
    } else if (m.kind === 'bend') s.bend++;
    else if (m.kind === 'pressure') s.pressure++;
    else if (m.kind === 'polyPressure') s.polyPressure++;
  }

  report() {
    const s = this.session;
    if (!s) return undefined;
    return {
      format: 'chromaforge-controller-check',
      version: 1,
      status: s.endedAt ? 'finished' : 'running',
      inputName: s.name,
      source: 'selected-web-midi-input',
      sourceReportedByMusician: s.origin,
      physicalTransportIndependentlyVerified: false,
      scope: 'Channel messages received by this input before instrument channel filtering',
      startedAt: s.startedAt,
      endedAt: s.endedAt ?? null,
      endReason: s.endReason ?? null,
      messages: s.messages,
      channels: [...s.channels].sort((a, b) => a - b),
      notes: {
        on: s.noteOns,
        off: s.noteOffs,
        paired: s.paired,
        stillHeld: s.held,
        interruptedByDisconnect: s.interrupted,
        unmatchedOff: s.unmatched,
        velocityRange: s.noteOns ? [s.minVelocity, s.maxVelocity] : null,
      },
      controls: {
        numbers: [...s.controls].sort((a, b) => a - b),
        sustainDown: s.pedalDown,
        sustainUp: s.pedalUp,
        pitchBendMessages: s.bend,
        channelPressureMessages: s.pressure,
        polyPressureMessages: s.polyPressure,
      },
      midiLearn: { learned: [...s.learned.values()], moved: [...s.moved].sort() },
      connection: {
        disconnects: s.disconnects,
        reconnects: s.reconnects,
        messagesAfterReconnect: s.messagesAfterReconnect,
      },
    };
  }
}
