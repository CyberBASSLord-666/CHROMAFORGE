import { SynthEngine } from './audio';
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
import { lastSession } from './ui/Sessions';

export class Instrument {
  readonly audio = new SynthEngine();
  readonly loop: PhraseLooper;
  readonly midi: MidiManager;
  private patch: Patch = structuredClone(FACTORY_PRESETS[0]);
  private listeners = new Set<() => void>();
  private timer?: ReturnType<typeof setTimeout>;
  private automation: { event: Extract<PerformanceEvent, { type: 'automation' }>; at: number }[] =
    [];
  initialSession: { id: string; project: Project } | null = null;
  startupMessage = '';
  constructor() {
    this.loop = new PhraseLooper({
      now: () => this.audio.now,
      readControl: (t) => getControl(this.patch, t),
      clearClicks: () => this.audio.clearClicks(),
      ready: () => this.audio.state === 'running',
      emit: (e, at) => this.route(e, at),
      release: (source) => this.cancelSource(source),
      click: (at, strong) => this.audio.click(at, strong),
    });
    this.midi = new MidiManager({
      emit: this.live,
      getControl: (t) => getControl(this.patch, t),
      releaseSource: this.release,
    });
    try {
      const saved = lastSession();
      this.initialSession = saved;
      if (saved) {
        this.restore(saved.project);
        this.startupMessage = saved.recoveryMessage ?? '';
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
        bpm = next;
        this.audio.setTempo(bpm);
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
      const { event } = this.automation.shift()!;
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
  private route(e: PerformanceEvent, at?: number) {
    this.audio.dispatch(e, at);
    if (e.type !== 'automation') return;
    if (at === undefined || at <= this.audio.now + 0.001) {
      this.patch = setControl(this.patch, e.target, e.value);
      this.publish();
      return;
    }
    this.automation.push({ event: e, at });
    this.automation.sort((a, b) => a.at - b.at);
    this.flush();
  }
  live = (e: PerformanceEvent) => {
    if (this.audio.state !== 'running' && e.type !== 'automation') return;
    this.route(e);
    if (this.audio.state === 'running') this.loop.capture(e);
  };
  control = (target: ControlTarget, value: number) =>
    this.live({ source: 'surface', type: 'automation', target, value });
  edit = (patch: Patch) => {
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
    this.loop.releaseInput(source);
    this.cancelSource(source);
  };
  clearPerformance = () => {
    this.automation = [];
    this.flush();
    this.midi.resetPerformance();
    this.release('keys');
    this.audio.panic();
  };
  panic = () => {
    this.loop.stop();
    this.clearPerformance();
  };
  select = (patch: Patch) => {
    this.clearPerformance();
    this.edit(structuredClone(patch));
  };
  restore = (p: Project) => {
    this.panic();
    this.loop.load(p.phrase);
    this.midi.restoreSettings(p.midi);
    this.edit(p.patch);
  };
  dispose() {
    this.panic();
    this.midi.dispose();
    this.loop.dispose();
    this.audio.dispose();
    this.listeners.clear();
  }
}
