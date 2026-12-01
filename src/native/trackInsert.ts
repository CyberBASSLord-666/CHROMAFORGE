import { openWavBlob } from '../timeline/assets';
import { parseNativePrint, type NativePrint } from './print';
import { localPlugin } from './session';
import type { FrozenTrack } from '../studio/freeze';
import { compileNativeAutomation } from './automation';

export interface EffectControl {
  id: string;
  name: string;
  value: number;
}
function readEffect(raw: Record<string, unknown>) {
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
  const capabilities = raw.hostCapabilities as { version?: number; embeddedPrograms?: boolean; parameterScheduling?: boolean } | undefined;
  return { plugin, controls, programError: typeof raw.programError === 'string' ? raw.programError : '',
    embeddedPrograms: capabilities?.version === 2 && capabilities.embeddedPrograms === true,
    parameterScheduling: capabilities?.version === 2 && capabilities.parameterScheduling === true };
}
export async function readTrackEffects(signal: AbortSignal) {
  let raw;
  try {
    raw = await (await localPlugin('plugins', { signal })).json();
  } catch (error) {
    if ((error as { status?: number }).status !== 404) throw error;
    raw = { version: 1, plugins: [await (await localPlugin('plugin', { signal })).json()] };
  }
  if (raw.version !== 1 || !Array.isArray(raw.plugins) || raw.plugins.length < 1 || raw.plugins.length > 4)
    throw Error('The desktop returned an invalid chain catalog.');
  const effects = raw.plugins.filter((p: { kind?: string }) => p?.kind === 'effect').map(readEffect);
  if (!effects.length) throw Error('Authorize an effect chain in the desktop launcher for track processing.');
  if (new Set(effects.map((e: ReturnType<typeof readEffect>) => e.plugin.id)).size !== effects.length)
    throw Error('The desktop returned duplicate chain identities.');
  return effects as ReturnType<typeof readEffect>[];
}
export async function readTrackEffect(signal: AbortSignal, id?: string) {
  const effects = await readTrackEffects(signal);
  const effect = id ? effects.find((e) => e.plugin.id === id) : effects[0];
  if (!effect) throw Error('Authorize this saved chain in the desktop launcher to print it again.');
  return effect;
}

export function nativeControlDefaults(plugin: NativePrint): Record<string, number> {
  const slots = plugin.program?.slots ?? [];
  const defaults = Object.fromEntries(slots.flatMap((slot, index) =>
    Object.entries(slot.parameters).map(([key, value]) => [slots.length > 1 ? `${index + 1}/${key}` : key, value])));
  return { ...defaults, ...plugin.parameters };
}

export async function printTrackInsert(source: Blob, plugin: NativePrint, signal: AbortSignal, beatToSeconds?: (beat: number) => number) {
  if (plugin.program || plugin.automation?.length) {
    const host = await readTrackEffect(signal, plugin.id);
    if ((plugin.program && !host.embeddedPrograms) || (plugin.automation?.length && !host.parameterScheduling))
      throw Error('This companion cannot restore the saved program or automation. Launch the desktop companion bundled with this version.');
  }
  if (plugin.automation?.length && !beatToSeconds)
    throw Error('Automated native prints need the arrangement tempo map. Reopen the track insert.');
  const automation = plugin.automation?.length && beatToSeconds
    ? compileNativeAutomation(plugin.automation, beatToSeconds, 44100, nativeControlDefaults(plugin)) : undefined;
  const encoded = new TextEncoder().encode(
    JSON.stringify({
      operation: 'track-insert',
      id: plugin.id,
      parameters: plugin.parameters,
      tail: 0,
      ...(plugin.program ? { program: plugin.program } : {}),
      ...(automation ? { automation } : {}),
    }),
  );
  if (encoded.length > 3.5 * 1024 * 1024) throw Error('The effect settings and embedded program exceed their transfer allowance.');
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
