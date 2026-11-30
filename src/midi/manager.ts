import { ControllerCheck, type ControllerOrigin } from './controllerCheck';
import { MidiRoundTrip } from './roundTrip';
import type { ControlTarget, PerformanceEvent } from '../model/types';
import { reportLearnAction } from '../learn/model';
import { decodeMidi, type ChannelMessage } from './protocol';
import { LocalMidiOutput } from './output';
import { MidiClockInput } from './clock';
import { MpeReceiver, type ZoneInfo } from './mpe';
import {
  DEFAULT_MPE,
  type MpeSettings,
  parseMpeSettings,
  defaultMidiSettings,
  parseMidiSettings,
  type MidiBinding,
  type MidiSettings,
} from './settings';

export type MidiStatus =
  | 'idle'
  | 'requesting'
  | 'opening'
  | 'connected'
  | 'empty'
  | 'missing'
  | 'denied'
  | 'blocked'
  | 'unsupported'
  | 'insecure'
  | 'error';

export interface MidiSnapshot {
  status: MidiStatus;
  inputs: ReadonlyArray<{ id: string; name: string }>;
  selectedId: string | null;
  deviceName: string;
  channel: number;
  mpe: MpeSettings;
  zones: ZoneInfo[];
  bindings: ReadonlyArray<MidiBinding>;
  learning: ControlTarget | null;
  waitingForPickup: ControlTarget | null;
  received: boolean;
  lastChannel: number | null;
  lastActivity: number;
  activity: boolean;
  message: string;
  storageWarning: string;
}

interface Hooks {
  audioReady?: () => boolean;
  emit: (event: PerformanceEvent) => void;
  getControl: (target: ControlTarget) => number;
  releaseSource: (source: string) => void;
}
interface Environment {
  secure: boolean;
  embedded: boolean;
  allowed: boolean;
  request?: () => Promise<MIDIAccess>;
  storage?: Pick<Storage, 'getItem' | 'setItem'>;
}
function browserEnvironment(): Environment {
  let storage: Storage | undefined;
  try {
    storage = window.localStorage;
  } catch {
    /* Sandboxed or private browsing. */
  }
  const page = document as Document & {
    permissionsPolicy?: { allowsFeature(name: string): boolean };
    featurePolicy?: { allowsFeature(name: string): boolean };
  };
  const policy = page.permissionsPolicy ?? page.featurePolicy;
  return {
    secure: window.isSecureContext,
    embedded: window.self !== window.top,
    allowed: policy?.allowsFeature('midi') ?? true,
    storage,
    request:
      typeof navigator.requestMIDIAccess === 'function'
        ? () => navigator.requestMIDIAccess({ sysex: false })
        : undefined,
  };
}
const STORAGE_KEY = 'chromaforge.midi.v1';
const WAIT_FOR_INPUT = 'Play a note or move a control on your controller.';
const EMBED_HELP =
  'Open the instrument URL in its own Chrome or Edge tab. Embedded previews can block MIDI.';

/** Owns one selected input. Hooks run synchronously, directly in the MIDI callback. */
export class MidiManager {
  readonly output = new LocalMidiOutput();
  readonly controllerCheck = new ControllerCheck();
  startControllerCheck(origin: ControllerOrigin) {
    if (this.snapshot.status !== 'connected' || !this.input) return false;
    this.controllerCheck.start(this.input.id, this.input.name || 'Unnamed MIDI input', origin);
    return true;
  }
  readonly roundTrip = new MidiRoundTrip();
  measureReturnPath(inputId: string, outputId: string) {
    const input = this.access?.inputs.get(inputId);
    return this.roundTrip.start(input, () => this.output.openProbe(outputId), () => this.input === input);
  }
  readonly inputClock = new MidiClockInput();
  setSendClock(enabled: boolean) {
    if (enabled) this.inputClock.follow(false);
    this.output.setClockEnabled(enabled);
  }
  setRemoteTransport(enabled: boolean) {
    if (enabled) this.output.setClockEnabled(false);
    this.inputClock.follow(Boolean(enabled && this.input));
  }
  private readonly hooks: Hooks;
  private readonly env: Environment;
  private readonly mpe: MpeReceiver;
  readonly loadedBrowserSettings: boolean = false;
  private settings = defaultMidiSettings();
  private access?: MIDIAccess;
  private input?: MIDIInput;
  private disposed = false;
  private requestId = 0;
  private noteId = 0;
  private portEpoch = 0;
  private readonly listeners = new Set<() => void>();
  private readonly usedChannels = new Set<number>();
  private readonly held = new Map<number, { ids: string[]; skipped: number }>();
  private readonly pickup = new Map<ControlTarget, { physical: number; output?: number }>();
  private activityTimer?: ReturnType<typeof setTimeout>;
  private latestActivity = 0;
  private latestChannel = 0;
  private snapshot: MidiSnapshot = {
    status: 'idle',
    inputs: [],
    selectedId: null,
    deviceName: '',
    channel: 0,
    mpe: { ...DEFAULT_MPE },
    zones: [],
    bindings: [],
    learning: null,
    waitingForPickup: null,
    received: false,
    lastActivity: 0,
    lastChannel: null,
    activity: false,
    message: 'Connect a USB MIDI keyboard or controller to get started.',
    storageWarning: '',
  };

  constructor(hooks: Hooks, env = browserEnvironment()) {
    this.hooks = hooks;
    this.env = env;
    this.mpe = new MpeReceiver({
      emit: (event) => {
        if (event.type === 'noteOn' || event.type === 'noteOff') this.emitNote(event);
        else if (event.type !== 'noteExpression' || !this.routedNotes.has(event.id))
          this.hooks.emit(event);
      },
      clear: (source) => { this.padRoute?.stop(); this.hooks.releaseSource(source); },
      changed: () => this.refreshSettings(),
      cc: (source, channel, cc, value) => this.control(source,channel,cc,value),
    });
    try {
      const saved = env.storage?.getItem(STORAGE_KEY);
      if (saved) {
        this.settings = parseMidiSettings(JSON.parse(saved));
        this.loadedBrowserSettings = true;
      }
    } catch {
      this.patch({ storageWarning: 'Saved MIDI settings could not be read.' });
    }
    this.refreshSettings();
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  getSnapshot = () => this.snapshot;
  private patch(change: Partial<MidiSnapshot>) {
    this.snapshot = { ...this.snapshot, ...change };
    for (const listener of this.listeners) listener();
  }
  private profile() {
    return this.settings.profiles.find((p) => p.id === this.settings.selectedId);
  }
  private refreshSettings() {
    const profile = this.profile();
    this.patch({
      selectedId: this.settings.selectedId,
      channel: this.settings.channel,
      mpe: profile?.mpe ?? DEFAULT_MPE,
      zones: this.mpe.describe(),
      deviceName: this.input?.name || profile?.name || '',
      bindings: (profile?.bindings ?? []).map((b) => ({ ...b })),
    });
  }
  private save() {
    try {
      if (!this.env.storage) throw new Error('storage unavailable');
      this.env.storage.setItem(STORAGE_KEY, JSON.stringify(this.settings));
      if (this.snapshot.storageWarning) this.patch({ storageWarning: '' });
    } catch {
      this.patch({
        storageWarning:
          'Browser storage is unavailable. Export a project to keep these assignments.',
      });
    }
    this.refreshSettings();
  }
  exportSettings(): MidiSettings {
    return parseMidiSettings(this.settings);
  }
  restoreSettings(settings: MidiSettings) {
    const checked = parseMidiSettings(settings);
    this.controllerCheck.stop('MIDI settings were restored');
    this.output.disable();
    this.detach();
    this.settings = checked;
    this.save();
    if (this.access) this.scan();
  }
  async connect(): Promise<void> {
    if (this.disposed || this.snapshot.status === 'requesting') return;
    if (!this.env.secure) {
      this.patch({
        status: 'insecure',
        message: 'Open the app over HTTPS or localhost to use a MIDI controller.',
      });
      return;
    }
    if (!this.env.request) {
      this.patch({
        status: 'unsupported',
        message: 'Web MIDI is unavailable here. Open this instrument in desktop Chrome or Edge.',
      });
      return;
    }
    if (!this.env.allowed) {
      this.patch({
        status: 'blocked',
        message: 'MIDI is blocked by this page’s permissions policy. ' + EMBED_HELP,
      });
      return;
    }
    if (this.access) {
      await this.scan();
      return;
    }
    const id = ++this.requestId;
    this.patch({ status: 'requesting', message: 'Waiting for MIDI permission…' });
    try {
      const access = await this.env.request();
      if (this.disposed || this.requestId !== id) return;
      this.access = access;
      access.addEventListener('statechange', this.onStateChange);
      await this.scan();
    } catch (error) {
      if (this.disposed || this.requestId !== id) return;
      const denied =
        error instanceof Error && ['NotAllowedError', 'SecurityError'].includes(error.name);
      this.patch({
        status: denied ? 'denied' : 'error',
        message: denied
          ? 'MIDI permission was denied. Allow MIDI in the site permissions, then reconnect.' +
            (this.env.embedded ? ' ' + EMBED_HELP : '')
          : 'The browser could not start its MIDI service. Reconnect the device and try again.',
      });
    }
  }
  private onStateChange = (event: MIDIConnectionEvent) => {
    if (event.port?.type === 'output') {
      this.output.setPorts(this.access?.outputs?.values() ?? []);
      return;
    }
    if (event.port?.type === 'input') void this.scan();
  };
  private async scan() {
    if (!this.access || this.disposed) return;
    this.output.setPorts(this.access.outputs?.values() ?? []);
    const available = Array.from(this.access.inputs.values()).filter(
      (p) => p.state === 'connected',
    );
    const inputs = available.map((p) => ({ id: p.id, name: p.name || 'Unnamed MIDI input' }));
    if (!this.settings.selectedId && available.length) {
      this.settings.selectedId = available[0].id;
      this.save();
    }
    const port = available.find((p) => p.id === this.settings.selectedId);
    if (port && port === this.input) {
      if (
        inputs.length !== this.snapshot.inputs.length ||
        inputs.some(
          (p, i) => p.id !== this.snapshot.inputs[i].id || p.name !== this.snapshot.inputs[i].name,
        )
      )
        this.patch({ inputs });
      return;
    }
    if (this.input) {
      if (!port) this.controllerCheck.connection(this.input.id, false);
      this.detach();
    }
    this.patch({ inputs });
    if (!port) {
      const missing = !!this.settings.selectedId;
      this.patch({
        status: missing ? 'missing' : 'empty',
        message: missing
          ? 'Selected input disconnected. Reconnect it or choose another input.'
          : 'No MIDI input detected. Connect your controller, then check its USB MIDI mode.',
      });
      return;
    }
    const epoch = ++this.portEpoch;
    this.input = port;
    this.mpe.configure(port.id,this.profile()?.mpe ?? DEFAULT_MPE);
    this.refreshSettings();
    this.patch({
      status: 'opening',
      deviceName: port.name || 'Unnamed MIDI input',
      message: 'Opening MIDI input…',
    });
    port.addEventListener('midimessage', this.onMessage);
    try {
      await port.open();
      if (this.portEpoch === epoch && this.input === port && !this.disposed) {
        this.controllerCheck.connection(port.id, true);
        this.patch({
          status: 'connected',
          message: this.snapshot.received ? 'Receiving MIDI.' : WAIT_FOR_INPUT,
        });
      }
    } catch {
      if (this.portEpoch !== epoch || this.input !== port || this.disposed) return;
      this.detach(false);
      this.patch({
        status: 'error',
        message: 'This MIDI input could not be opened. Close other MIDI software and retry.',
      });
    }
  }
  selectInput(id: string) {
    if (id === this.settings.selectedId) return;
    this.controllerCheck.stop('A different input was selected');
    this.detach();
    this.settings.selectedId = id;
    this.save();
    if (this.access) void this.scan();
  }
  setMpe(change: Partial<MpeSettings>) {
    if (!this.settings.selectedId) return;
    const mpe = parseMpeSettings({...(this.profile()?.mpe ?? DEFAULT_MPE),...change});
    let profile = this.profile();
    if (!profile) {
      if (this.settings.profiles.length >= 128) {
        this.patch({storageWarning:'The MIDI device profile limit has been reached.'});
        return;
      }
      profile = {id:this.settings.selectedId,name:this.input?.name ?? this.settings.selectedId,bindings:[]};
      this.settings.profiles.push(profile);
    }
    this.resetPerformance();
    if (mpe.mode === 'standard') delete profile.mpe;
    else profile.mpe = mpe;
    if (this.input) this.mpe.configure(this.input.id,mpe);
    this.patch({learning:null});
    this.save();
  }
  setChannel(channel: number) {
    if (
      !Number.isInteger(channel) ||
      channel < 0 ||
      channel > 16 ||
      channel === this.settings.channel
    )
      return;
    this.resetPerformance();
    this.settings.channel = channel;
    this.patch({ learning: null });
    this.save();
  }
  learn(target: ControlTarget | null) {
    if (!target || this.input) this.patch({ learning: target, waitingForPickup: null });
  }
  private bind(channel: number, cc: number, target: ControlTarget) {
    if (!this.input) return;
    let profile = this.profile();
    if (!profile) {
      if (this.settings.profiles.length >= 128) {
        this.patch({
          learning: null,
          storageWarning: 'The MIDI device profile limit has been reached.',
        });
        return;
      }
      profile = { id: this.input.id, name: this.input.name || 'Unnamed MIDI input', bindings: [] };
      this.settings.profiles.push(profile);
    }
    const existing = profile.bindings.find((b) => b.target === target);
    profile.bindings = profile.bindings.filter(
      (b) => b.target !== target && !(b.cc === cc && b.channel === channel),
    );
    profile.bindings.push({
      channel,
      cc,
      target,
      min: existing?.min ?? 0,
      max: existing?.max ?? 1,
      inverted: existing?.inverted ?? false,
      pickup: existing?.pickup ?? true,
    });
    this.pickup.clear();
    this.patch({ learning: null, waitingForPickup: target });
    this.save();
    if (this.controllerCheck.running) this.controllerCheck.learned(this.input.id, target, channel, cc);
    reportLearnAction('midi-bound');
  }
  updateBinding(
    target: ControlTarget,
    change: Partial<Pick<MidiBinding, 'min' | 'max' | 'inverted' | 'pickup'>>,
  ) {
    const entry = this.profile()?.bindings.find((b) => b.target === target);
    if (!entry) return;
    const value = { ...entry, ...change };
    if (
      !Number.isFinite(value.min) ||
      !Number.isFinite(value.max) ||
      value.min < 0 ||
      value.max > 1 ||
      value.min >= value.max
    )
      return;
    Object.assign(entry, change);
    this.pickup.delete(target);
    this.patch({ waitingForPickup: entry.pickup ? target : null });
    this.save();
  }
  clearBinding(target: ControlTarget) {
    const profile = this.profile();
    if (!profile) return;
    profile.bindings = profile.bindings.filter((b) => b.target !== target);
    this.pickup.delete(target);
    this.patch({ waitingForPickup: null });
    this.save();
  }
  resetPickup() {
    this.pickup.clear();
    if (this.snapshot.waitingForPickup !== null) this.patch({ waitingForPickup: null });
  }
  private onMessage = (event: MIDIMessageEvent) => {
    if (event.currentTarget !== this.input || !event.data) return;
    if (this.input && this.roundTrip.isProbe(this.input.id, event.data)) return;
    if (this.inputClock.receive(event.data, event.timeStamp)) {
      this.latestActivity = Date.now();
      if (!this.activityTimer) {
        this.patch({
          activity: true,
          received: true,
          lastActivity: this.latestActivity,
          message: 'Receiving MIDI timing or transport.',
        });
        this.activityTimer = setTimeout(this.refreshActivity, 130);
      }
      return;
    }
    const msg = decodeMidi(event.data);
    if (!msg) return;
    if (this.controllerCheck.running && this.input) this.controllerCheck.receive(this.input.id, msg);
    this.latestActivity = Date.now();
    this.latestChannel = msg.channel;
    // Do not commit UI state on each pitch-wheel or aftertouch sample.
    if (!this.activityTimer) {
      this.patch({
        activity: true,
        received: true,
        lastActivity: this.latestActivity,
        lastChannel: msg.channel,
        message: 'Receiving MIDI.',
      });
      this.activityTimer = setTimeout(this.refreshActivity, 130);
    }
    if (this.mpe.handle(msg)) return;
    if (this.settings.channel && this.settings.channel !== msg.channel) return;
    this.usedChannels.add(msg.channel);
    this.route(msg);
  };
  private refreshActivity = () => {
    this.activityTimer = undefined;
    const active = Date.now() - this.latestActivity < 125;
    this.patch({
      activity: active,
      lastActivity: this.latestActivity,
      lastChannel: this.latestChannel,
    });
    if (active) this.activityTimer = setTimeout(this.refreshActivity, 130);
  };
  private source(channel: number) {
    return 'midi:' + (this.input?.id ?? '') + ':' + channel;
  }
  private padRoute?: { trigger: (note: number, velocity: number) => boolean; stop: () => void };
  private routedNotes = new Set<string>();
  routeSamplePads(trigger: (note: number, velocity: number) => boolean, stop: () => void) {
    this.padRoute?.stop();
    const route = { trigger, stop };
    this.padRoute = route;
    return () => {
      if (this.padRoute !== route) return;
      this.padRoute = undefined;
      stop();
    };
  }
  private emitNote = (event: Extract<PerformanceEvent, { type: 'noteOn' | 'noteOff' }>) => {
    if (event.type === 'noteOn' && this.padRoute?.trigger(event.note, event.velocity)) {
      this.routedNotes.add(event.id);
      return;
    }
    if (event.type === 'noteOff' && this.routedNotes.delete(event.id)) return;
    this.hooks.emit(event);
  };
  private route(msg: ChannelMessage) {
    const source = this.source(msg.channel);
    const emit = this.hooks.emit;
    if (msg.kind === 'on' || msg.kind === 'off') {
      const key = msg.channel * 128 + msg.note;
      const held = this.held.get(key) ?? { ids: [], skipped: 0 };
      if (msg.kind === 'on') {
        const id = source + '/' + ++this.noteId;
        if (held.ids.length === 32) {
          this.emitNote({ type: 'noteOff', source, note: msg.note, id: held.ids.shift()! });
          held.skipped++;
        }
        held.ids.push(id);
        this.held.set(key, held);
        this.emitNote({ type: 'noteOn', id, source, note: msg.note, velocity: msg.value });
      } else if (held.skipped) {
        held.skipped--;
      } else {
        const id = held.ids.shift();
        if (id) this.emitNote({ type: 'noteOff', id, source, note: msg.note });
        if (!held.ids.length) this.held.delete(key);
      }
    } else if (msg.kind === 'cc') {
      if (msg.cc === 64) {
        emit({ type: 'sustain', source, value: msg.value >= 64 ? 1 : 0 });
      } else if (msg.cc === 120) {
        this.flush(msg.channel);
      } else if (msg.cc >= 123) {
        this.releaseKeys(msg.channel);
      } else if (msg.cc === 121) {
        for (const type of ['sustain', 'bend', 'mod', 'pressure'] as const)
          emit({ type, source, value: 0 });
        this.resetPickup();
      } else if (msg.cc < 120) {
        this.control(source,msg.channel,msg.cc,msg.value);
      }
    } else if (msg.kind === 'polyPressure') {
      emit({ type: 'pressure', source, note: msg.note, value: msg.value });
    } else if (msg.kind === 'pressure' || msg.kind === 'bend') {
      emit({ type: msg.kind, source, value: msg.value });
    }
  }
  private control(source: string,channel: number,cc: number,value: number) {
    if (this.snapshot.learning) {
      const target = this.snapshot.learning;
      this.bind(channel, cc, target);
      const binding = this.profile()?.bindings.find((b) => b.target === target);
      if (binding) this.pickup.set(target, { physical: this.physical(binding, value) });
    } else {
      const binding = this.profile()?.bindings.find(
        (b) => b.cc === cc && b.channel === channel,
      );
      if (binding) this.applyBinding(source, binding, value);
      else if (cc === 1) this.hooks.emit({ type: 'mod', source, value: value / 127 });
    }
  }
  private physical(b: MidiBinding, raw: number) {
    return b.min + (b.max - b.min) * (b.inverted ? 1 - raw / 127 : raw / 127);
  }
  private applyBinding(source: string, b: MidiBinding, raw: number) {
    const physical = this.physical(b, raw);
    const current = this.hooks.getControl(b.target);
    const reachable = Math.max(b.min, Math.min(b.max, current));
    const last = this.pickup.get(b.target);
    const epsilon = Math.max(0.0001, (b.max - b.min) / 127);
    const tracking = last?.output !== undefined && Math.abs(last.output - current) <= epsilon;
    const crossed = last !== undefined && (last.physical - reachable) * (physical - reachable) <= 0;
    if (b.pickup && !tracking && !crossed && Math.abs(physical - reachable) > epsilon) {
      this.pickup.set(b.target, { physical });
      if (this.snapshot.waitingForPickup !== b.target) this.patch({ waitingForPickup: b.target });
      return;
    }
    this.hooks.emit({ type: 'automation', source, target: b.target, value: physical });
    if (physical !== current) {
      if (this.controllerCheck.running && this.input) this.controllerCheck.moved(this.input.id, b.target);
      reportLearnAction('midi-control-applied');
    }
    this.pickup.set(b.target, { physical, output: physical });
    if (this.snapshot.waitingForPickup === b.target) this.patch({ waitingForPickup: null });
  }
  private releaseKeys(channel: number) {
    const source = this.source(channel);
    for (const [key, { ids }] of this.held)
      if (key >> 7 === channel) {
        for (const id of ids) this.emitNote({ type: 'noteOff', id, source, note: key & 127 });
        this.held.delete(key);
      }
  }
  private flush(channel: number) {
    this.padRoute?.stop();
    this.releaseKeys(channel);
    const source = this.source(channel);
    for (const type of ['sustain', 'bend', 'mod', 'pressure'] as const)
      this.hooks.emit({ type, source, value: 0 });
    this.hooks.releaseSource(source);
    this.usedChannels.delete(channel);
  }
  playFingerboard(event: PerformanceEvent) {
    if (event.source !== 'virtual:mpe-fingerboard' || this.hooks.audioReady?.() === false) return false;
    this.hooks.emit(event);
    return true;
  }
  releaseFingerboard() { this.hooks.releaseSource('virtual:mpe-fingerboard'); }
  resetPerformance() {
    this.mpe.clearPerformance();
    for (const channel of this.usedChannels) this.flush(channel);
    this.resetPickup();
  }
  private detach(close = true) {
    this.inputClock.reset();
    this.resetPerformance();
    ++this.portEpoch;
    const port = this.input;
    this.input = undefined;
    this.mpe.configure('', DEFAULT_MPE);
    if (port) {
      port.removeEventListener('midimessage', this.onMessage);
      if (close) void port.close().catch(() => {});
    }
    if (this.activityTimer) clearTimeout(this.activityTimer);
    this.activityTimer = undefined;
    this.latestActivity = 0;
    this.patch({
      learning: null,
      activity: false,
      received: false,
      lastActivity: 0,
      lastChannel: null,
      zones: [],
    });
  }
  dispose() {
    this.roundTrip.cancel();
    this.controllerCheck.stop('The instrument closed');
    this.disposed = true;
    ++this.requestId;
    this.access?.removeEventListener('statechange', this.onStateChange);
    this.access = undefined;
    this.output.dispose();
    this.detach();
    this.inputClock.dispose();
    this.listeners.clear();
  }
}
