import { ChannelDevices } from '../audio/channelDevices';
import type { ChannelSettings } from '../studio/channelSettings';
import { ArrangementClock } from '../studio/tempoClock';
import type { TempoPoint } from './model';

export interface InputMonitorSettings {
  channels: readonly number[];
  gain: number;
  devices?: ChannelSettings;
  tempo: readonly TempoPoint[];
  beat: number;
}

/** A separate listening branch never feeds the dry recorder. It exists only
 * after an explicit Monitor action and is released with the input or Panic. */
export class InputMonitor {
  private readonly splitter: ChannelSplitterNode;
  private readonly merger: ChannelMergerNode;
  private readonly gain: GainNode;
  private readonly devices?: ChannelDevices;
  private readonly clock: ArrangementClock;
  private readonly origin: number;
  private readonly originSeconds: number;
  private cursor: number;
  private timer?: ReturnType<typeof setInterval>;
  private closed = false;
  private releaseNodes: () => void = () => {};
  constructor(private ctx: AudioContext, private source: AudioNode, available: number,
    settings: InputMonitorSettings) {
    if (!settings.channels.length || settings.channels.length > 2 ||
      settings.channels.some(channel => !Number.isInteger(channel) || channel < 0 || channel >= available) ||
      new Set(settings.channels).size !== settings.channels.length ||
      !Number.isFinite(settings.gain) || settings.gain < 0 || settings.gain > 1 ||
      !Number.isFinite(settings.beat) || settings.beat < 0)
      throw Error('Choose an available mono input or stereo pair and a monitor level from 0 to 100%.');
    this.clock = new ArrangementClock(settings.tempo);
    this.origin = ctx.currentTime;
    this.originSeconds = this.clock.secondsAt(settings.beat);
    this.cursor = settings.beat;
    const nodes: AudioNode[] = [];
    let splitter: ChannelSplitterNode | undefined, devices: ChannelDevices | undefined;
    let released = false;
    this.releaseNodes = () => {
      if (released) return;
      released = true;
      // The input can also feed a recorder. Never disconnect its other routes.
      if (splitter) { try { source.disconnect(splitter); } catch { /* Already detached or never attached. */ } }
      try { devices?.dispose(); } catch { /* Still release the monitor's own nodes. */ }
      for (const node of nodes) { try { node.disconnect(); } catch { /* Continue releasing the branch. */ } }
    };
    try {
      this.splitter = splitter = ctx.createChannelSplitter(available); nodes.push(this.splitter);
      this.merger = ctx.createChannelMerger(2); nodes.push(this.merger);
      this.gain = ctx.createGain(); nodes.push(this.gain);
      this.gain.gain.setValueAtTime(0, this.origin);
      this.gain.gain.linearRampToValueAtTime(settings.gain, this.origin + 0.008);
      if (settings.devices?.enabled) {
        this.devices = devices = new ChannelDevices(ctx, this.gain);
        this.devices.set(settings.devices, true);
      }
      this.merger.connect(this.devices?.input ?? this.gain);
      for (let side = 0; side < 2; side++)
        this.splitter.connect(this.merger, settings.channels[side] ?? settings.channels[0], side);
      // Finish graph allocation and its initial schedule before the input can
      // become audible. A failed constructor must leave no unowned monitor.
      this.schedule();
      this.gain.connect(ctx.destination);
      source.connect(this.splitter);
      if (this.devices) this.timer = setInterval(() => this.schedule(), 100);
    } catch (error) {
      this.closed = true;
      clearInterval(this.timer);
      this.releaseNodes();
      throw error;
    }
  }
  private schedule() {
    if (this.closed || !this.devices) return;
    const now = this.ctx.currentTime;
    const from = Math.max(this.cursor, this.clock.beatAt(this.originSeconds + now - this.origin));
    const until = this.clock.beatAt(this.originSeconds + now - this.origin + 0.8);
    const time = (beat: number) => this.origin + this.clock.secondsAt(beat) - this.originSeconds;
    this.devices.setTempo(this.clock.bpmAt(from), time(from));
    this.devices.scheduleEffects(this.clock, from, until, time);
    this.cursor = until;
  }
  setLevel(value: number) {
    if (!Number.isFinite(value) || value < 0 || value > 1)
      throw Error('Choose a monitor level from 0 to 100%.');
    if (!this.closed) this.gain.gain.setTargetAtTime(value, this.ctx.currentTime, 0.008);
  }
  dispose() {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.timer);
    // Disconnect only this branch; dry capture may still be running.
    try { this.source.disconnect(this.splitter); } catch { /* Input was already released. */ }
    try {
      const now = this.ctx.currentTime;
      this.gain.gain.cancelAndHoldAtTime(now);
      this.gain.gain.linearRampToValueAtTime(0, now + 0.005);
      setTimeout(this.releaseNodes, 15);
    } catch {
      // A closing or failed audio context must not prevent disconnection.
      this.releaseNodes();
    }
  }
}
