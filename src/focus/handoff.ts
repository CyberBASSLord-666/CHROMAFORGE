import type { SynthEngine } from '../audio';
import type { Project } from '../model/project';
import { parseStudio, type StudioState } from '../studio/model';
import { parseSketch } from './sketch';

export interface PhraseWavOptions {
  signal?: AbortSignal;
  onProgress?: (progress: number) => void;
}

/** Adapt the captured phrase to the proven renderer without exposing or changing
 * a legacy session. Stable local IDs keep seeded performance decisions stable. */
export function phraseRenderSession(project: Project): StudioState {
  const snapshot = parseSketch(project);
  const sceneId = 'sketch-phrase';
  return parseStudio({
    masterGain: 1,
    conductor: {
      tempo: [{ beat: 0, bpm: snapshot.phrase.bpm }],
      meter: [{ beat: 0, numerator: 4, denominator: 4 }],
      endBeat: snapshot.phrase.bars * 4,
    },
    tracks: [{
      id: 'sketch-instrument', name: snapshot.patch.name, kind: 'synth',
      patch: snapshot.patch, gain: 1, pan: 0, mute: false, solo: false,
      clips: { [sceneId]: { kind: 'synth', phrase: snapshot.phrase } },
    }],
    scenes: [{ id: sceneId, name: snapshot.name, bars: snapshot.phrase.bars }],
    arrangement: [{ id: 'sketch-once', sceneId, repeats: 1 }],
    assets: [],
  });
}

/** The existing master renderer owns stereo 44.1 kHz output, protection,
 * effects and cancellation. No renderer or audio graph survives this request. */
export async function renderPhraseWav(
  engine: SynthEngine,
  project: Project,
  options: PhraseWavOptions = {},
): Promise<Blob> {
  options.signal?.throwIfAborted();
  const session = phraseRenderSession(project);
  const { StudioPlayback } = await import('../studio/playback');
  options.signal?.throwIfAborted();
  const renderer = new StudioPlayback(engine);
  try {
    renderer.setSession(session);
    renderer.setTempo(session.conductor!.tempo[0].bpm);
    const result = await renderer.renderArrangement({
      masterPrecision: 'pcm24', tailSeconds: 4,
      signal: options.signal, onProgress: options.onProgress,
    });
    options.signal?.throwIfAborted();
    return result;
  } finally {
    renderer.dispose();
  }
}
