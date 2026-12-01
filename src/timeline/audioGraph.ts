import { ChannelDevices } from '../audio/channelDevices';
import { channelSettingsLatencyFrames, type ProductionEffectLatency } from '../audio/effectLatency';
import { LatencyPad } from '../audio/latencyPad';
import { ArrangementClock } from '../studio/tempoClock';
import { MIX_RATE, type Stereo, type TrackPCM } from './dsp';
import type { TimelineState, TimelineTrack } from './model';

export function audibleTimelineTracks(timeline: TimelineState, trackId?: string) {
  if (trackId && !timeline.tracks.some(track => track.id === trackId))
    throw Error('Choose an existing audio track.');
  const solo = timeline.tracks.some(track => track.solo);
  return timeline.tracks.filter(track => track.sections.length && (trackId
    ? track.id === trackId : !track.mute && (!solo || track.solo)));
}
export function needsTimelineGraph(timeline: TimelineState, trackId?: string) {
  return audibleTimelineTracks(timeline, trackId).some(track => track.devices?.enabled);
}
/** Estimate with a calibration from the output context's sample rate. */
export function timelineLatencyFrames(timeline: TimelineState, calibration: ProductionEffectLatency, trackId?: string) {
  return Math.max(0, ...audibleTimelineTracks(timeline, trackId)
    .map(track => channelSettingsLatencyFrames(track.devices, calibration)));
}

/** One shared insert graph serves Timeline playback, linked Studio playback and
 * both WAV exporters. Clip gain and pan stay on the original warp clock. Track
 * gain follows the inserts, so riding a fader does not change compression. */
export class TimelineAudioGraph {
  private readonly strips = new Map<string, {
    track: TimelineTrack; input: AudioNode; level: GainNode;
    devices?: ChannelDevices; alignment: LatencyPad;
  }>();
  private readonly clock: ArrangementClock;
  private sources = new Set<AudioBufferSourceNode>();
  private intrinsicLatencyFrames = 0;
  get latencyFrames() { return this.intrinsicLatencyFrames; }
  constructor(private ctx: BaseAudioContext, timeline: TimelineState,
    destination: AudioNode, trackId?: string, private sourceRate = MIX_RATE) {
    if (!Number.isInteger(sourceRate) || sourceRate < 8000 || sourceRate > 384000)
      throw Error('Choose a supported Timeline graph sample rate.');
    this.clock = new ArrangementClock(timeline.tempo);
    try {
      for (const track of audibleTimelineTracks(timeline, trackId)) {
        const level = ctx.createGain();
        level.gain.value = track.gain;
        level.connect(destination);
        const alignment = new LatencyPad(ctx, level), post = alignment.input;
        const strip = { track, level, alignment, input: post as AudioNode, devices: undefined as ChannelDevices | undefined };
        this.strips.set(track.id, strip);
        let devices: ChannelDevices | undefined;
        if (track.devices?.enabled) {
          devices = new ChannelDevices(ctx, post);
          strip.devices = devices;
          devices.set(track.devices, true);
        }
        strip.input = devices?.input ?? post;
        this.intrinsicLatencyFrames = Math.max(this.intrinsicLatencyFrames, devices?.latencyFrames ?? 0);
      }
      this.setLatencyAlignment(this.latencyFrames);
    } catch (error) {
      this.dispose();
      throw error;
    }
  }
  /** Align inserts before faders. A linked Studio can supply its longer common
   * track-and-bus delay; musical echoes and reverberation are never removed. */
  setLatencyAlignment(totalFrames: number) {
    if (!Number.isSafeInteger(totalFrames) || totalFrames < this.latencyFrames || totalFrames > this.ctx.sampleRate * 10)
      throw Error('Timeline insert alignment must cover every track’s intrinsic delay.');
    for (const strip of this.strips.values()) {
      const padding = totalFrames - (strip.devices?.latencyFrames ?? 0);
      strip.alignment.setFrames(padding);
    }
  }
  /** PCM is pre-fader and each row has exactly `count` frames, including silence. */
  queue(rows: TrackPCM, startFrame: number, count: number, when: number) {
    for (const id of Object.keys(rows)) if (!this.strips.has(id))
      throw Error('Timeline render returned an unknown track.');
    this.schedule(startFrame, count, when);
    for (const [id, strip] of this.strips) {
      const pcm = rows[id];
      if (!pcm || pcm.length !== 2 || pcm.some(channel => channel.length !== count))
        throw Error('Timeline render returned an incomplete track window.');
      this.queueSource(pcm, strip.input, when);
    }
  }
  private queueSource(pcm: Stereo, output: AudioNode, when: number) {
    const buffer = this.ctx.createBuffer(2, pcm[0].length, this.sourceRate);
    buffer.copyToChannel(pcm[0], 0);
    buffer.copyToChannel(pcm[1], 1);
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(output);
    source.onended = () => { source.disconnect(); this.sources.delete(source); };
    this.sources.add(source);
    source.start(when);
  }
  schedule(startFrame: number, count: number, when: number) {
    const from = this.clock.beatAt(startFrame / this.sourceRate);
    const until = this.clock.beatAt((startFrame + count) / this.sourceRate);
    const time = (beat: number) => when + this.clock.secondsAt(beat) - startFrame / this.sourceRate;
    for (const strip of this.strips.values()) {
      strip.devices?.setTempo(this.clock.bpmAt(from), when);
      strip.devices?.scheduleEffects(this.clock, from, until, time);
    }
  }
  dispose(at?: number) {
    const now = this.ctx.currentTime, end = Math.max(now, at ?? now);
    for (const source of this.sources) {
      try { source.stop(end); } catch { /* A completed source is already silent. */ }
      if (end === now) source.disconnect();
    }
    this.sources.clear();
    const strips = [...this.strips.values()];
    this.strips.clear();
    const release = () => {
      for (const strip of strips) {
        strip.devices?.dispose(); strip.alignment.dispose(); strip.level.disconnect();
      }
    };
    if (end > now) setTimeout(release, Math.ceil((end - now) * 1000) + 20);
    else release();
  }
}
