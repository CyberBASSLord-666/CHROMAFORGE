import { drumRackEffectCount, type DrumPad } from '../studio/drumRack';
import { MAX_EFFECT_UNITS } from '../studio/trackEffects';
import type { ArrangementClock } from '../studio/tempoClock';
import { ChannelDevices } from './channelDevices';
import { LatencyPad } from './latencyPad';

interface PadBranch { strip: ChannelDevices; align: LatencyPad }
type EffectWindow = { clock: ArrangementClock; from: number; to: number; at: (beat: number) => number };

/** Persistent per-pad buses. A voice owns its filter, pan and choke envelope;
 * this graph owns processing after voices sum, including their audible tails.
 * Its destination is the track's source input, before native and track inserts.
 * Frozen playback bypasses this graph because its pad processing is baked. */
export class DrumPadDevices {
  private fallback: LatencyPad;
  private branches = new Map<number, PadBranch>();
  private previous?: readonly DrumPad[];
  private frames = 0;
  private tempo = 120;
  private window?: EffectWindow;
  private closed = false;
  constructor(private ctx: BaseAudioContext, private destination: AudioNode) {
    this.fallback = new LatencyPad(ctx, destination);
  }
  get latencyFrames() { return this.frames; }
  input(note: number): AudioNode {
    if (this.closed) throw Error('The drum pad graph has been disposed.');
    return this.branches.get(note)?.strip.input ?? this.fallback.input;
  }
  /** Call with the complete rack before scheduling any hit, so a later pad
   * cannot change the timing of voices that are already queued. */
  set(rack: readonly DrumPad[] | undefined, _initial = false) {
    if (this.closed || this.previous === rack) return;
    if ((rack?.length ?? 0) > 16) throw Error('A drum rack supports up to 16 custom pads.');
    if (drumRackEffectCount(rack) > MAX_EFFECT_UNITS) throw Error('A drum rack supports up to 64 stored effect devices across its pads.');
    const configured = new Map((rack ?? []).filter(pad => pad.devices?.enabled).map(pad => [pad.note, pad.devices!]));
    const next = new Map<number, PadBranch>(), fallback = new LatencyPad(this.ctx, this.destination);
    let frames = 0;
    try {
      for (const [note, settings] of configured) {
        const align = new LatencyPad(this.ctx, this.destination);
        let strip: ChannelDevices | undefined;
        try {
          strip = new ChannelDevices(this.ctx, align.input); next.set(note, { strip, align });
          strip.setTempo(this.tempo, this.ctx.currentTime); strip.set(settings, true);
        } catch (error) { strip?.dispose(); align.dispose(); next.delete(note); throw error; }
      }
      frames = Math.max(0, ...[...next.values()].map(branch => branch.strip.latencyFrames));
      fallback.setFrames(frames);
      for (const branch of next.values()) branch.align.setFrames(frames - branch.strip.latencyFrames);
      if (this.window) {
        const { clock, from, to, at } = this.window;
        for (const branch of next.values()) branch.strip.scheduleEffects(clock, from, to, at);
      }
    } catch (error) {
      for (const branch of next.values()) { branch.strip.dispose(); branch.align.dispose(); }
      fallback.dispose(); throw error;
    }
    // Pad edits are transport rebuilds. Commit only after every strip and its
    // alignment capacity is ready, keeping the previous graph on failure.
    for (const branch of this.branches.values()) { branch.strip.dispose(); branch.align.dispose(); }
    this.fallback.dispose(); this.fallback = fallback; this.branches = next;
    this.previous = rack; this.frames = frames;
  }
  setTempo(bpm: number, at = this.ctx.currentTime) {
    this.tempo = bpm;
    for (const branch of this.branches.values()) branch.strip.setTempo(bpm, at);
  }
  scheduleEffects(clock: ArrangementClock, from: number, to: number, at: (beat: number) => number) {
    this.window = { clock, from, to, at };
    for (const branch of this.branches.values()) branch.strip.scheduleEffects(clock, from, to, at);
  }
  dispose() {
    if (this.closed) return;
    this.closed = true;
    for (const branch of this.branches.values()) { branch.strip.dispose(); branch.align.dispose(); }
    this.branches.clear(); this.fallback.dispose();
    this.window = undefined;
  }
}
