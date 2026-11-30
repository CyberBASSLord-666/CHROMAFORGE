import { LiveDeviceRouter, liveDevicePlan } from './devices/live';
import type { MidiDeviceProgram } from './devices/program';
import { clonePatch } from './model/userInstrument';
import { SynthEngine } from './audio';
import { EXPRESSION_DIMENSIONS, expressionKey, needsNote } from './model/types';
import { PhraseLooper } from './loop/PhraseLooper';
import { MidiManager } from './midi/manager';
import {
  FACTORY_PRESETS,
  getControl,
  setControl,
  type Patch,
  type ControlTarget,
  type PerformanceEvent,
  type Project,
} from './model';
import { PerformanceHistory } from './capture/History';
import { reportLearnAction } from './learn/model';
import { lastSession, type LoadedSession } from './ui/Sessions';
import { Arpeggiator } from './arp/Arpeggiator';

export class Instrument {
  readonly audio = new SynthEngine();
  readonly loop: PhraseLooper;
  readonly history = new PerformanceHistory();
  readonly liveDevices = new LiveDeviceRouter();
  readonly midi: MidiManager;
  readonly arp: Arpeggiator;
  private patch: Patch = structuredClone(FACTORY_PRESETS[0]);
  private listeners = new Set<() => void>();
  private startupJob?: Promise<void>;
  private startupInput = new Map<string, Exclude<PerformanceEvent, { type: 'automation' }>>();
  private timer?: ReturnType<typeof setTimeout>;
  private automation: { event: Extract<PerformanceEvent, { type: 'automation' }>; at: number }[] =
    [];
  initialSession: { id: string; project: Project } | null = null;
  startupMessage = '';
  constructor(loaded?: LoadedSession | null, startupError = '') {
    this.startupMessage = startupError;
    this.loop = new PhraseLooper({
      // Flush already-sounding arp steps before the looper starts/closes a take.
      now: () => {
        const now = this.audio.now;
        this.arp?.drain(now);
        return now;
      },
      readControl: (t) => getControl(this.patch, t),
      clearClicks: () => this.audio.clearClicks(),
      ready: () => this.audio.state === 'running',
      emit: (e, at) => this.route(e, at, true),
      release: (source) => this.cancelSource(source),
      click: (at, strong) => this.audio.click(at, strong),
    });
    this.arp = new Arpeggiator({
      now: () => this.audio.now,
      ready: () => this.audio.state === 'running',
      bpm: () => this.loop.getSnapshot().phrase.bpm,
      beat: () =>
        this.loop.getSnapshot().mode === 'stopped' ? null : this.loop.position().absolute,
      schedule: (e, at) => this.audio.dispatch(e, at),
      capture: (e, at) => this.captureLive(e, at),
      clear: (source) => {
        this.history.releaseSource(this.audio.now, source);
        this.loop.releaseInput(source);
        this.audio.clearSource(source);
      },
      // Arming the live player must not interrupt already-playing phrase/studio voices.
      resetLive: () => {
        this.midi.resetPerformance();
        this.release('keys');
      },
    });
    this.midi = new MidiManager({
      audioReady: () => this.audio.state === 'running',
      emit: this.live,
      getControl: (t) => getControl(this.patch, t),
      releaseSource: this.release,
    });
    try {
      const saved = loaded === undefined ? lastSession() : loaded;
      this.initialSession = saved;
      if (saved) {
        this.restore(saved.project, 'resume');
        this.startupMessage = saved.recoveryMessage ?? startupError;
      }
    } catch (e) {
      this.startupMessage =
        'Could not restore the last session. ' + (e instanceof Error ? e.message : '');
    }
    this.audio.setPatch(this.patch);
    this.audio.setTempo(this.loop.getSnapshot().phrase.bpm);
    let bpm = this.loop.getSnapshot().phrase.bpm;
    this.loop.subscribe(() => {
      const next = this.loop.getSnapshot().phrase.bpm;
      if (next !== bpm) {
        this.history.boundary(this.audio.now, this.patch, next, true);
        bpm = next;
        this.audio.setTempo(bpm);
        this.arp.tempoChanged();
      }
    });
  }
  getPatch = () => this.patch;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private publish() {
    for (const fn of this.listeners) fn();
  }
  private flush = () => {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    const due = this.audio.now + 0.001;
    let changed = false;
    while (this.automation[0] && this.automation[0].at <= due) {
      const { event, at } = this.automation.shift()!;
      this.observeMix(event, at);
      this.patch = setControl(this.patch, event.target, event.value);
      changed = true;
    }
    if (changed) {
      this.audio.rememberAudiblePatch(this.patch);
      this.publish();
    }
    if (this.automation.length && this.audio.state === 'running')
      this.timer = setTimeout(
        this.flush,
        Math.max(3, (this.automation[0].at - this.audio.now) * 1000),
      );
  };
  private observeMix(event: Extract<PerformanceEvent, { type: 'automation' }>, at: number) {
    if (this.audio.state === 'running') {
      // Background notes remain in their own phrase. The shared synth's audible
      // parameter moves belong with the sound of any live notes played over them.
      this.history.input(
        at,
        { ...event, source: 'mix' },
        this.patch,
        this.loop.getSnapshot().phrase.bpm,
      );
    }
  }
  private route(e: PerformanceEvent, at?: number, fromPlayback = false) {
    this.audio.dispatch(e, at);
    if (e.type !== 'automation') return;
    if (at === undefined || at <= this.audio.now + 0.001) {
      if (fromPlayback) this.observeMix(e, at ?? this.audio.now);
      this.patch = setControl(this.patch, e.target, e.value);
      this.publish();
      return;
    }
    this.automation.push({ event: e, at });
    this.automation.sort((a, b) => a.at - b.at);
    this.flush();
  }
  private captureLive(e: PerformanceEvent, at: number) {
    this.history.input(at, e, this.patch, this.loop.getSnapshot().phrase.bpm);
    this.loop.capture(e, at);
    if (e.type === 'noteOn') {
      reportLearnAction('note-played');
      if (this.patch.recordedBank === 'steel-session' && this.audio.recordedSoundState === 'ready') {
        const velocity = Math.round(127 * e.velocity);
        if (velocity <= 48) reportLearnAction('recorded-soft-played');
        else if (velocity >= 97) reportLearnAction('recorded-hard-played');
      }
      if (this.patch.mode === 'poly' && this.history.hasChord()) reportLearnAction('chord-played');
    } else if (e.type === 'pressure' && e.note === undefined && e.value > 0)
      reportLearnAction('pressure-applied');
  }
  private rememberStartupInput(
    job: Promise<void>,
    event: Exclude<PerformanceEvent, { type: 'automation' }>,
  ) {
    if (job !== this.startupJob) {
      this.startupInput.clear();
      this.startupJob = job;
      const finish = (ready: boolean) => {
        if (this.startupJob !== job) return;
        this.startupJob = undefined;
        const held = [...this.startupInput.values()];
        this.startupInput.clear();
        if (!ready || this.audio.state !== 'running' || this.audio.recordedSoundState !== 'ready')
          return;
        // Establish channel expression before the first attack. Poly pressure
        // needs its key to exist, just as it does on the immediate MIDI path.
        for (const e of held)
          if (e.type !== 'noteOn' && !needsNote(e))
            this.playReadyInput(e);
        for (const e of held) if (e.type === 'noteOn') this.playReadyInput(e);
        for (const e of held)
          if (needsNote(e)) this.playReadyInput(e);
      };
      void job.then(
        () => finish(true),
        () => finish(false),
      );
    }
    const key =
      event.type === 'noteOn' || event.type === 'noteOff'
        ? JSON.stringify([event.source, 'note', event.id]) : expressionKey(event);
    this.startupInput.delete(key);
    if (event.type === 'noteOff') {
      for (const dimension of EXPRESSION_DIMENSIONS)
        this.startupInput.delete(expressionKey({...event,type:'noteExpression',dimension,value:0}));
    } else {
      this.startupInput.set(key, event);
      if (this.startupInput.size > 512)
        this.startupInput.delete(this.startupInput.keys().next().value!);
    }
  }
  live = (e: PerformanceEvent) => {
    const startup = this.audio.startup;
    if (startup && e.type !== 'automation') {
      this.rememberStartupInput(startup, e);
      return;
    }
    if (this.audio.state !== 'running') {
      if (e.type === 'automation') {
        this.route(e);
        this.history.boundary(
          this.audio.now,
          this.patch,
          this.loop.getSnapshot().phrase.bpm,
          false,
        );
      }
      return;
    }
    this.playReadyInput(e);
  };
  setLiveDevice = (program: MidiDeviceProgram | null) => {
    if (program) liveDevicePlan(program);
    this.midi.output.panic(true);
    this.clearPerformance();
    this.liveDevices.use(program, this.audio.now, this.loop.getSnapshot().phrase.bpm);
  };
  private playReadyInput(e: PerformanceEvent) {
    if (!this.liveDevices.getSnapshot()) { this.deliverReadyInput(e); return; }
    const loop = this.loop.getSnapshot();
    this.liveDevices.route(e, this.audio.now, loop.phrase.bpm, loop.mode === 'stopped' ? null : this.loop.position().absolute, this.deliverReadyInput);
  }
  private deliverReadyInput = (e: PerformanceEvent) => {
    this.midi.output.send(e);
    if (this.arp.handle(e)) return;
    this.arp.drain();
    const at = this.audio.now;
    // Capture automation against the old patch, before its value is applied.
    // Direct attacks go to the worklet first to keep the live path immediate.
    if (e.type === 'automation') {
      this.captureLive(e, at);
      this.route(e);
    } else {
      this.route(e);
      this.captureLive(e, at);
    }
  }
  control = (target: ControlTarget, value: number) =>
    this.live({ source: 'surface', type: 'automation', target, value });
  edit = (patch: Patch) => {
    this.history.boundary(this.audio.now, patch, this.loop.getSnapshot().phrase.bpm, true);
    this.patch = patch;
    this.audio.setPatch(patch);
    this.midi.resetPickup();
    this.publish();
  };
  private cancelSource = (source: string) => {
    this.audio.clearSource(source);
    this.automation = this.automation.filter((x) => x.event.source !== source);
    this.flush();
  };
  release = (source: string) => {
    this.liveDevices.release(source);
    for (const [key, event] of this.startupInput)
      if (event.source === source) this.startupInput.delete(key);
    if (source === 'keys') this.midi.output.panic();
    this.arp.releaseSource(source);
    this.history.releaseSource(this.audio.now, source);
    this.loop.releaseInput(source);
    this.cancelSource(source);
  };
  clearPerformance = () => {
    this.liveDevices.clear();
    this.startupInput.clear();
    this.arp.stop();
    this.history.boundary(this.audio.now, this.patch, this.loop.getSnapshot().phrase.bpm, false);
    this.automation = [];
    this.flush();
    this.midi.resetPerformance();
    this.release('keys');
    this.audio.panicLive();
  };
  panic = () => {
    this.midi.output.panic(true);
    this.loop.stop();
    this.clearPerformance();
    this.audio.panic();
  };
  select = (patch: Patch) => {
    this.clearPerformance();
    this.edit(clonePatch(patch));
  };
  restore = (p: Project, mode: 'open' | 'resume' = 'open') => {
    this.panic();
    this.loop.load(p.phrase);
    // An automatic resume can reopen a project saved before a controller assignment changed.
    if (mode === 'open' || !this.midi.loadedBrowserSettings) this.midi.restoreSettings(p.midi);
    this.arp.restoreSettings(p.arp);
    this.liveDevices.use(p.midiDevices?.find(d => d.id === p.liveMidiDevice) ?? null, this.audio.now, p.phrase.bpm);
    this.edit(p.patch);
    this.history.reset();
  };
  dispose() {
    this.panic();
    this.midi.dispose();
    this.arp.dispose();
    this.loop.dispose();
    this.audio.dispose();
    this.history.reset();
    this.listeners.clear();
  }
}
