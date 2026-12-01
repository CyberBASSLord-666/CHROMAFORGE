import { readWavLayout } from '../audio/wavInfo';
import { pcm16Code } from '../audio/wav';
import { Sha256 } from '../timeline/digest';
import { changeInstrumentSource } from './recordedPatch';
import { samplePlaybackFrames, USER_LAYER_LIMIT } from './sampleZone';
import { bool, bounded, newId, record, textField, type Patch } from './types';

export interface UserSample {
  id: string;
  name: string;
  rate: number;
  frames: number;
  /** Omitted for legacy mono; stereo uses interleaved left/right PCM. */
  channels?: 2;
  /** Base64 little-endian signed 16-bit PCM, at the recording's original rate. */
  pcm: string;
}
export interface UserZone {
  root: number;
  lowKey: number;
  highKey: number;
  lowVelocity: number;
  highVelocity: number;
  sampleIds: string[];
  /** Fractions of each alternate recording retained for this zone. */
  start?: number;
  end?: number;
  gainDb?: number;
  loop?: boolean;
  /** Simultaneously playable mapping lanes. Existing instruments use layer 1. */
  layer?: number;
  /** Bounds within the whole recording, with an exclusive normalized end. */
  loopStart?: number;
  loopEnd?: number;
  /** With no mode override the loop ends on note/pedal release. */
  loopMode?: 'continuous';
}
export interface UserInstrument {
  name: string;
  samples: UserSample[];
  zones: UserZone[];
}
export const USER_SAMPLE_LIMIT = 32;
export const USER_ZONE_LIMIT = 64;
export const USER_SAMPLE_BYTES = 2 * 1024 * 1024;
export const MAX_SAMPLE_WAV_FILE_BYTES = USER_SAMPLE_BYTES * 4 + 1024 * 1024;
export const USER_INSTRUMENT_BYTES = 4 * 1024 * 1024;
export function userSampleBytes(sample: Pick<UserSample, 'frames' | 'channels'>): number {
  return sample.frames * (sample.channels ?? 1) * 2;
}
export function usesStereoSampler(bank?: UserInstrument): boolean {
  return bank?.samples.some(sample => sample.channels === 2) ?? false;
}
const ids = new WeakMap<UserInstrument, string>();
const fingerprints = new WeakMap<UserSample, string>();
const encoder = new TextEncoder();

function integer(value: unknown, min: number, max: number, name: string) {
  const n = bounded(value, min, max, name);
  if (!Number.isInteger(n)) throw Error('Expected an integer ' + name + '.');
  return n;
}
function sampleId(value: unknown) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,96}$/.test(value))
    throw Error('Invalid recording ID.');
  return value;
}
/** Keep verified PCM immutable so mapping or gain edits only hash small metadata. */
function canonicalSample(input: unknown, frames: number, channels: 1 | 2 = 1): UserSample {
  if (fingerprints.has(input as UserSample)) return input as UserSample;
  const s = record(input);
  const size = frames * channels * 2;
  const pad = (3 - (size % 3)) % 3;
  if (
    typeof s.pcm !== 'string' ||
    s.pcm.length !== Math.ceil(size / 3) * 4 ||
    !/^[a-zA-Z0-9+/]+={0,2}$/.test(s.pcm) ||
    (pad ? !s.pcm.endsWith('='.repeat(pad)) || s.pcm.at(-pad - 1) === '=' : s.pcm.endsWith('='))
  )
    throw Error('Invalid or incomplete sample data.');
  const sample = Object.freeze({
    id: sampleId(s.id),
    name: textField(s.name, 'recording name', 160),
    rate: integer(s.rate, 8000, 192000, 'recording sample rate'),
    frames,
    ...(channels === 2 ? { channels: 2 as const } : {}),
    pcm: s.pcm,
  });
  const hash = new Sha256();
  hash.update(encoder.encode(sample.pcm));
  fingerprints.set(sample, hash.finish());
  return sample;
}
export function parseUserInstrument(input: unknown): UserInstrument {
  if (ids.has(input as UserInstrument)) return input as UserInstrument;
  const raw = record(input);
  const name = textField(raw.name, 'instrument name');
  if (!Array.isArray(raw.samples) || !raw.samples.length || raw.samples.length > USER_SAMPLE_LIMIT)
    throw Error('An instrument needs 1–32 recordings.');
  if (!Array.isArray(raw.zones) || !raw.zones.length || raw.zones.length > USER_ZONE_LIMIT)
    throw Error('An instrument needs 1–64 zones.');
  let bytes = 0;
  const samples = raw.samples.map((item): UserSample => {
    const s = record(item);
    const channels = s.channels === undefined ? 1 : integer(s.channels, 1, 2, 'sample channel count') as 1 | 2;
    const frames = integer(s.frames, 2, USER_SAMPLE_BYTES / (2 * channels), 'sample frame count');
    const size = frames * channels * 2;
    bytes += size;
    if (bytes > USER_INSTRUMENT_BYTES) throw Error('The recordings exceed 4 MiB of PCM across all channels.');
    return canonicalSample(s, frames, channels);
  });
  const recordings = new Map(samples.map((sample) => [sample.id, sample]));
  if (recordings.size !== samples.length) throw Error('Each recording needs a unique ID.');
  const zones = raw.zones.map((item): UserZone => {
    const z = record(item);
    const root = integer(z.root, 0, 127, 'root note');
    const lowKey = integer(z.lowKey, 0, 127, 'lowest key');
    const highKey = integer(z.highKey, lowKey, 127, 'highest key');
    const lowVelocity = integer(z.lowVelocity, 1, 127, 'lowest velocity');
    const highVelocity = integer(z.highVelocity, lowVelocity, 127, 'highest velocity');
    if (
      !Array.isArray(z.sampleIds) ||
      !z.sampleIds.length ||
      z.sampleIds.length > USER_SAMPLE_LIMIT
    )
      throw Error('Choose at least one recording for each zone.');
    const sampleIds = z.sampleIds.map(sampleId);
    if (sampleIds.some((id) => !recordings.has(id))) throw Error('A zone refers to a missing recording.');
    if (new Set(sampleIds).size !== sampleIds.length) throw Error('Duplicate recording in a zone.');
    const start = z.start === undefined ? 0 : bounded(z.start, 0, 1, 'sample start');
    const end = z.end === undefined ? 1 : bounded(z.end, 0, 1, 'sample end');
    if (start >= end) throw Error('The sample end must follow its start.');
    const gainDb = z.gainDb === undefined ? 0 : bounded(z.gainDb, -48, 12, 'sample gain');
    const loop = z.loop === undefined ? false : bool(z.loop, 'sample loop');
    const layer = z.layer === undefined ? 1 : integer(z.layer, 1, USER_LAYER_LIMIT, 'sample layer');
    if (z.loopMode !== undefined && z.loopMode !== 'continuous')
      throw Error('Choose sustain or continuous sample looping.');
    if (!loop && (z.loopMode !== undefined || z.loopStart !== undefined || z.loopEnd !== undefined))
      throw Error('Enable the sample loop before setting its bounds or release mode.');
    const loopStart = z.loopStart === undefined ? start : bounded(z.loopStart, start, end, 'loop start');
    const loopEnd = z.loopEnd === undefined ? end : bounded(z.loopEnd, start, end, 'loop end');
    if (loopStart >= loopEnd) throw Error('The loop end must follow its start.');
    if (loopStart !== start || loopEnd !== end) {
      for (const id of sampleIds) {
        const positions = samplePlaybackFrames({ start, end, loopStart, loopEnd }, recordings.get(id)!.frames);
        if (positions.loopEnd <= positions.loopStart)
          throw Error('The loop needs at least two frames in every alternate recording.');
      }
    }
    Object.freeze(sampleIds);
    return Object.freeze({
      root,
      lowKey,
      highKey,
      lowVelocity,
      highVelocity,
      sampleIds,
      ...(start === 0 ? {} : { start }),
      ...(end === 1 ? {} : { end }),
      ...(gainDb === 0 ? {} : { gainDb }),
      ...(loop ? { loop } : {}),
      ...(layer === 1 ? {} : { layer }),
      ...(loopStart === start ? {} : { loopStart }),
      ...(loopEnd === end ? {} : { loopEnd }),
      ...(z.loopMode === 'continuous' ? { loopMode: 'continuous' as const } : {}),
    });
  });
  const bank = { name, samples, zones };
  Object.freeze(zones);
  Object.freeze(samples);
  Object.freeze(bank);
  // The digest covers both PCM and playing rules. A changed mapping gets its own
  // worklet installation even when a previous version is active on another track.
  const hash = new Sha256();
  hash.update(
    encoder.encode(
      JSON.stringify({
        name,
        zones,
        samples: samples.map(({ id, name, rate, frames, channels }, i) => [
          id,
          name,
          rate,
          frames,
          ...(channels === 2 ? [2] : []),
          fingerprints.get(samples[i]),
        ]),
      }),
    ),
  );
  ids.set(bank, 'user-sample-' + hash.finish());
  return bank;
}
// Check canonical zones so explicit legacy defaults keep their original file version.
export function needsExtendedSampler(bank?: UserInstrument) {
  return bank?.zones.some(zone => zone.layer !== undefined || zone.loopStart !== undefined ||
    zone.loopEnd !== undefined || zone.loopMode !== undefined) ?? false;
}

export function userInstrumentId(bank: UserInstrument) {
  return ids.get(parseUserInstrument(bank))!;
}
export { matchedUserZone, matchedUserZones, samplePlaybackFrames, USER_LAYER_LIMIT } from './sampleZone';
/** Preserve immutable PCM through editor, track and capture snapshots. */
export function clonePatch(patch: Patch): Patch {
  if (!patch.userInstrument) return structuredClone(patch);
  const { userInstrument, ...sound } = patch;
  return { ...structuredClone(sound), userInstrument: parseUserInstrument(userInstrument) };
}
export function applyUserInstrument(patch: Patch, source: UserInstrument): Patch {
  const bank = parseUserInstrument(source);
  const id = userInstrumentId(bank);
  const next = changeInstrumentSource(patch, id);
  // A custom recording should display its own name in the performance strip,
  // and must never collide with the factory program it was created from.
  if (!patch.id.startsWith('user-') || patch.id.startsWith('user-sample-')) {
    next.id = id;
    next.name = bank.name;
    next.category = 'User';
  }
  return { ...next, userInstrument: bank };
}
export function decodeUserSample(sample: UserSample) {
  const raw = atob(sample.pcm);
  const pcm = new Int16Array(sample.frames);
  if (sample.channels === 2) {
    const right = new Int16Array(sample.frames);
    for (let i = 0; i < sample.frames; i++) {
      pcm[i] = raw.charCodeAt(4 * i) | (raw.charCodeAt(4 * i + 1) << 8);
      right[i] = raw.charCodeAt(4 * i + 2) | (raw.charCodeAt(4 * i + 3) << 8);
    }
    return { rate: sample.rate, pcm, right };
  }
  for (let i = 0; i < pcm.length; i++)
    pcm[i] = raw.charCodeAt(2 * i) | (raw.charCodeAt(2 * i + 1) << 8);
  return { rate: sample.rate, pcm };
}
export async function importUserSample(file: Blob & { name: string }, channelMode: 'preserve' | 'mono' = 'preserve'): Promise<UserSample> {
  if (file.size > MAX_SAMPLE_WAV_FILE_BYTES)
    throw Error('Trim this WAV first. Each recording can use up to 2 MiB of PCM across its channels.');
  const layout = await readWavLayout(file);
  const encoding = layout?.subFormat ?? layout?.format;
  if (
    !layout ||
    layout.channels > 2 ||
    layout.rate < 8000 ||
    layout.rate > 192000 ||
    !(
      (encoding === 1 && [8, 16, 24, 32].includes(layout.bits)) ||
      (encoding === 3 && layout.bits === 32)
    )
  )
    throw Error('Choose a mono or stereo PCM WAV (8–32 bit) or a 32-bit float WAV, 8–192 kHz.');
  const frames = layout.dataSize / layout.blockAlign;
  const outputChannels = layout.channels === 2 && channelMode !== 'mono' ? 2 : 1;
  if (frames < 2 || frames * outputChannels * 2 > USER_SAMPLE_BYTES)
    throw Error(
      'Each recording must contain at least two frames and fit within 2 MiB of PCM across its channels. Shorten the WAV or explicitly import it as mono.',
    );
  const { bits, channels, rate } = layout;
  const v = new DataView(
    await file.slice(layout.dataOffset, layout.dataOffset + layout.dataSize).arrayBuffer(),
  );
  const read = (at: number) => {
    if (encoding === 3) {
      const value = v.getFloat32(at, true);
      if (!Number.isFinite(value)) throw Error('This WAV contains non-finite audio samples.');
      return value;
    }
    if (bits === 8) return (v.getUint8(at) - 128) / 128;
    if (bits === 16) return v.getInt16(at, true) / 32768;
    if (bits === 24) return (v.getUint16(at, true) + (v.getInt8(at + 2) << 16)) / 8388608;
    return v.getInt32(at, true) / 2147483648;
  };
  const bytes = new Uint8Array(frames * outputChannels * 2);
  for (let i = 0; i < frames; i++) {
    const at = i * layout.blockAlign;
    if (outputChannels === 2) {
      for (let c = 0; c < 2; c++) {
        const code = pcm16Code(read(at + c * bits / 8));
        bytes[4 * i + 2 * c] = code;
        bytes[4 * i + 2 * c + 1] = code >> 8;
      }
    } else {
      const mono = channels === 1 ? read(at) : (read(at) + read(at + bits / 8)) * 0.5;
      const code = pcm16Code(mono);
      bytes[2 * i] = code;
      bytes[2 * i + 1] = code >> 8;
    }
  }
  const pieces: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += 16384)
    pieces.push(String.fromCharCode(...bytes.subarray(offset, offset + 16384)));
  return canonicalSample(
    {
      id: newId(),
      name: file.name.trim().slice(0, 160) || 'Recording',
      rate,
      frames,
      pcm: btoa(pieces.join('')),
    },
    frames,
    outputChannels,
  );
}
