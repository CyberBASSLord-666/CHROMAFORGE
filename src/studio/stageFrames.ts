import { TRACK_LIMIT } from './trackLimit';
import { crossfadeGain, defaultRouting } from './routing';
import { mixValueAt, type MixTarget } from './mixAutomation';
import type { LightVoice } from '../stage/filaments';
import type { StudioState } from './model';

export interface VoiceSnapshot {
  time: number;
  voices: readonly LightVoice[];
}
export interface HitTime {
  start: number;
  end: number;
}
export interface StageFeed {
  voices: (frame: VoiceSnapshot) => void;
  drum: (note: number, velocity: number, time: HitTime, buffer: AudioBuffer) => void;
}
interface Voices {
  waiting: VoiceSnapshot[];
  current?: VoiceSnapshot;
}
interface Hit {
  track: string;
  note: number;
  velocity: number;
  time: HitTime;
  duration: number;
  envelope: Float32Array;
}
// Independent of the sequencer. Only the opt-in Stage allocates queues or reads PCM.
export class StudioStageFrames {
  private channels = new Map<string, Voices>();
  private queueLimit = 20;
  setMonitorDelay(seconds: number) {
    // The worklet emits up to 48 visual frames/sec. Keep the normal small
    // queue unless the selected audio effect requires a longer look-back.
    this.queueLimit = 20 + Math.ceil(48 * Math.min(6, Math.max(0, seconds)));
    for (const ch of this.channels.values()) {
      if (ch.waiting.length > this.queueLimit) ch.waiting.splice(0, ch.waiting.length - this.queueLimit);
    }
  }
  private hits: Hit[] = [];
  private shapes = new WeakMap<AudioBuffer, Float32Array>();
  push(track: string, frame: VoiceSnapshot) {
    let ch = this.channels.get(track);
    if (!ch) {
      if (this.channels.size >= TRACK_LIMIT) return;
      ch = { waiting: [] };
      this.channels.set(track, ch);
    }
    if (ch.waiting.length >= this.queueLimit) ch.waiting.shift();
    ch.waiting.push({ time: frame.time, voices: frame.voices.slice(0, 8) });
  }
  drum(track: string, note: number, velocity: number, time: HitTime, buffer: AudioBuffer) {
    let envelope = this.shapes.get(buffer);
    if (!envelope) {
      // Fixed-size, bounded read of the actual generated drum buffer. Chokes
      // update the shared end time just as they do for the AudioBufferSourceNode.
      const data = buffer.getChannelData(0);
      envelope = new Float32Array(48);
      for (let i = 0; i < envelope.length; i++) {
        const end = Math.min(data.length, Math.ceil(((i + 1) * data.length) / envelope.length));
        const start = Math.floor((i * data.length) / envelope.length),
          step = Math.max(1, Math.floor((end - start) / 32));
        for (let x = start; x < end; x += step)
          envelope[i] = Math.max(envelope[i], Math.abs(data[x]));
      }
      this.shapes.set(buffer, envelope);
    }
    if (this.hits.length === 512) this.hits.shift();
    this.hits.push({ track, note, velocity, time, duration: buffer.duration, envelope });
  }
  frame(at: number, state: StudioState, beat?: number): LightVoice[] {
    const value = (target: MixTarget, base: number, trackId?: string) => {
      if (beat === undefined) return base;
      const l = state.automation?.find((x) => x.target === target && x.trackId === trackId);
      return l ? mixValueAt(l.points, beat, base) : base;
    };
    const routing =
      beat === undefined || !state.automation?.length
        ? state.routing
        : {
            ...(state.routing ?? defaultRouting),
            crossfader: value('crossfader', state.routing?.crossfader ?? 0.5),
          };
    const master = value('masterGain', state.masterGain);
    const groups = new Map(state.routing?.groups.map((g) => [g.id, g.mute ? 0 : g.gain]));
    const solo = state.tracks.some((t) => t.solo),
      levels = new Map(
        state.tracks.map((t) => [
          t.id,
          t.mute || (solo && !t.solo)
            ? 0
            : value('gain', t.gain, t.id) *
              crossfadeGain(t.route, routing) *
              master *
              (groups.get(t.route?.group ?? '') ?? 1),
        ]),
      );
    const result: LightVoice[] = [];
    for (const [id, ch] of this.channels) {
      while (ch.waiting.length && ch.waiting[0].time <= at) ch.current = ch.waiting.shift();
      const level = levels.get(id) ?? 0;
      if (level && ch.current && at - ch.current.time < 0.4)
        for (const v of ch.current.voices)
          if (v.level > 0.002) result.push({ ...v, level: Math.min(1, v.level * level) });
    }
    this.hits = this.hits.filter((h) => h.time.end > at);
    for (const h of this.hits) {
      const gain = levels.get(h.track) ?? 0;
      if (!gain || at < h.time.start) continue;
      const i = Math.min(
        h.envelope.length - 1,
        Math.floor(((at - h.time.start) / h.duration) * h.envelope.length),
      );
      const level = Math.min(1, h.envelope[i] * h.velocity * gain);
      if (level > 0.002) result.push({ note: h.note, velocity: h.velocity, level });
    }
    return result.sort((a, b) => b.level - a.level).slice(0, 16);
  }
  remove(track: string) {
    this.channels.delete(track);
    this.hits = this.hits.filter((h) => h.track !== track);
  }
  clear() {
    this.channels.clear();
    this.hits = [];
  }
}
