import type { SynthEngine } from '../audio';
import { masterDynamics } from '../audio/stem';
import { MidiSongReader } from '../composer/MidiSongReader';
import { MAX_MIDI_FILE } from '../composer/midiImport';
import { TRACK_LIMIT, type StudioState } from './model';
import type { NativeStudioDemo } from './nativeDemos';
import { StudioPlayback } from './playback';
import { demoSongUrl, type DemoSong } from './demoCatalog';

export const DEMO_LISTEN_SECONDS = 20;
export type DemoListening = { songId: string; mode: 'loading' | 'playing'; seconds: number };
type Listen = (status: DemoListening | null, error?: string) => void;

/** A private Studio transport plays the bundled score into a monitor-only limiter.
 * The opened project, outgoing MIDI clock and WAV capture never attach to this bus. */
export class DemoAudition {
  private job?: AbortController;
  constructor(
    private audio: SynthEngine,
    private update: Listen,
  ) {}
  stop() {
    this.job?.abort();
    this.job = undefined;
    this.update(null);
  }
  async listen(song: DemoSong | NativeStudioDemo) {
    this.stop();
    const job = new AbortController();
    this.job = job;
    const { signal } = job,
      engine = this.audio;
    const seconds = Math.min(DEMO_LISTEN_SECONDS, song.seconds);
    this.update({ songId: song.id, mode: 'loading', seconds });
    let reader: MidiSongReader | undefined, player: StudioPlayback | undefined;
    let bus:
      | { limiter: DynamicsCompressorNode; ceiling: WaveShaperNode; level: GainNode }
      | undefined;
    let ctx: AudioContext | undefined, timer: ReturnType<typeof setTimeout> | undefined;
    let unsubscribe: (() => void) | undefined;
    const stopCurrent = () => {
      if (this.job === job) this.stop();
    };
    const audioState = () => {
      if (ctx?.state !== 'running') stopCurrent();
    };
    const hidden = () => {
      if (document.hidden) stopCurrent();
    };
    const panic = engine.onPanic(stopCurrent);
    signal.addEventListener(
      'abort',
      () => {
        reader?.close();
        unsubscribe?.();
        panic();
        clearTimeout(timer);
        document.removeEventListener('visibilitychange', hidden);
        ctx?.removeEventListener('statechange', audioState);
        const graph = bus,
          transport = player;
        const release = () => {
          transport?.dispose();
          graph?.limiter.disconnect();
          graph?.ceiling.disconnect();
          graph?.level.disconnect();
        };
        if (ctx?.state === 'running' && graph && transport?.getSnapshot().mode === 'arrangement') {
          const at = ctx.currentTime;
          graph.level.gain.cancelAndHoldAtTime(at);
          graph.level.gain.linearRampToValueAtTime(0, at + 0.008);
          setTimeout(release, 16);
        } else release();
      },
      { once: true },
    );
    document.addEventListener('visibilitychange', hidden);
    try {
      // Resume under the initiating click before fetching the small MIDI score.
      await engine.start();
      signal.throwIfAborted();
      ctx = engine.mixContext;
      ctx.addEventListener('statechange', audioState);
      let studio: StudioState, bpm: number, startStep = 0;
      if ('build' in song) {
        studio = await song.build(signal);
        signal.throwIfAborted();
        bpm = song.bpm;
        startStep = song.previewStep ?? 0;
      } else {
        const response = await fetch(demoSongUrl(song), { signal });
        if (!response.ok) throw Error('The song file could not be opened.');
        const bytes = await response.arrayBuffer();
        signal.throwIfAborted();
        if (bytes.byteLength > MAX_MIDI_FILE)
          throw Error('Demo score exceeds the supported file size.');
        reader = new MidiSongReader();
        const score = await reader.read(bytes);
        signal.throwIfAborted();
        const selections = score.parts
          .slice(0, TRACK_LIMIT)
          .map(({ id, kind, patchId }) => ({ id, kind, patchId }));
        ({ studio } = await reader.build(selections, score.tempo, 'source'));
        signal.throwIfAborted();
        bpm = score.tempo;
        reader.close();
        reader = undefined;
      }
      const { limiter, ceiling } = masterDynamics(ctx),
        level = ctx.createGain();
      level.gain.value = 0.82;
      ceiling.connect(level);
      level.connect(ctx.destination);
      bus = { limiter, ceiling, level };
      player = new StudioPlayback({
        get now() {
          return engine.now;
        },
        get state() {
          return engine.state;
        },
        mixContext: ctx,
        masterMixInput: limiter,
        start: () => engine.start(),
        onPanic: () => () => {},
        createMixStem: (fault, destination) => engine.createMixStem(fault, destination ?? limiter),
      });
      player.setSession(studio);
      player.setTempo(bpm);
      await player.playArrangement(startStep);
      signal.throwIfAborted();
      const until = ctx.currentTime + seconds + 0.04;
      level.gain.setValueAtTime(0.82, until - 0.035);
      level.gain.linearRampToValueAtTime(0, until);
      let running = true;
      unsubscribe = player.subscribe(() => {
        const snapshot = player!.getSnapshot();
        if (!running || snapshot.mode !== 'stopped') return;
        running = false;
        const error = snapshot.error;
        stopCurrent();
        if (error) this.update(null, 'Song preview stopped. ' + error);
      });
      timer = setTimeout(stopCurrent, (seconds + 0.05) * 1000);
      this.update({ songId: song.id, mode: 'playing', seconds });
    } catch (e) {
      if (this.job !== job || signal.aborted) return;
      this.stop();
      this.update(
        null,
        'Song preview unavailable. ' + (e instanceof Error ? e.message : 'Try again.'),
      );
    }
  }
}
