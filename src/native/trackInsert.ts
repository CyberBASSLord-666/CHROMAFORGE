import { openWavBlob } from '../timeline/assets';
import { parseNativePrint, type NativePrint } from './print';
import { localPlugin } from './session';
import type { FrozenTrack } from '../studio/freeze';

export interface EffectControl {
  id: string;
  name: string;
  value: number;
}
export async function readTrackEffect(signal: AbortSignal) {
  const raw = await (await localPlugin('plugin', { signal })).json();
  if (raw.kind !== 'effect')
    throw Error(
      'Open an effect as the first plug-in in the desktop companion. An instrument receives MIDI instead of track audio.',
    );
  if (!Array.isArray(raw.parameters) || raw.parameters.length > 512)
    throw Error('The companion returned an invalid effect control list.');
  const controls: EffectControl[] = raw.parameters.map((p: EffectControl) => {
    if (
      !p ||
      typeof p.id !== 'string' ||
      !p.id ||
      typeof p.name !== 'string' ||
      !p.name ||
      !Number.isFinite(p.value) ||
      p.value < 0 ||
      p.value > 1
    )
      throw Error('The companion returned an invalid effect control.');
    return { id: p.id, name: p.name, value: p.value };
  });
  if (new Set(controls.map((p) => p.id)).size !== controls.length)
    throw Error('The companion returned duplicate effect controls.');
  const plugin = parseNativePrint({ ...raw, parameters: {}, tail: 0 });
  return { plugin, controls };
}
export async function printTrackInsert(source: Blob, plugin: NativePrint, signal: AbortSignal) {
  const encoded = new TextEncoder().encode(
    JSON.stringify({
      operation: 'track-insert',
      id: plugin.id,
      parameters: plugin.parameters,
      tail: 0,
    }),
  );
  if (encoded.length > 256 * 1024) throw Error('The effect settings exceed 256 KiB.');
  const length = new ArrayBuffer(4);
  new DataView(length).setUint32(0, encoded.length);
  const response = await localPlugin('render', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-chromaforge-effect' },
    body: new Blob([length, encoded, source]),
    signal,
  });
  const value = response.headers.get('X-Chromaforge-Compensated-Frames');
  if (
    response.headers.get('X-Chromaforge-Plugin-Id') !== plugin.id ||
    !value ||
    !/^\d+$/.test(value) ||
    Number(value) > 88200
  )
    throw Error(
      'This companion did not confirm a latency-aligned track insert. Open the desktop companion from this version of CHROMAFORGE.',
    );
  const wav = await response.blob();
  const reader = await openWavBlob(wav);
  const format = new DataView(await wav.slice(0, 36).arrayBuffer());
  if (
    wav.size !== source.size ||
    reader.channels !== 2 ||
    reader.sampleRate !== 44100 ||
    format.getUint16(20, true) !== 3 ||
    format.getUint16(34, true) !== 32 ||
    wav.size !== reader.frames * 8 + 58
  )
    throw Error('The companion returned an incomplete stereo float track. The source is intact.');
  signal.throwIfAborted();
  const nativeInsert: NonNullable<FrozenTrack['nativeInsert']> = {
    plugin,
    latencyFrames: Number(value),
    bypass: false,
  };
  return { wav, nativeInsert };
}
