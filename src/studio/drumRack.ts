import type { StudioAsset, StudioState, StudioTrack } from './model';
import { parseChannelSettings, type ChannelSettings } from './channelSettings';
import { countTrackEffects, MAX_EFFECT_UNITS } from './trackEffects';

export const MAX_DRUM_PADS = 16;
export interface DrumPadFilter {
  enabled: boolean;
  cutoff: number;
  resonance: number;
}
export const DEFAULT_PAD_FILTER: Readonly<DrumPadFilter> = { enabled: true, cutoff: 5000, resonance: -3 };
export interface DrumPad {
  note: number;
  assetId: string;
  gain: number;
  pan?: number;
  filter?: DrumPadFilter;
  transpose?: number;
  choke?: number;
  /** Shared processing for all voices on this pad, before the track input. */
  devices?: ChannelSettings;
}
export type DrumRack = DrumPad[];
export const drumRackEffectCount = (rack: readonly DrumPad[] | undefined) =>
  (rack ?? []).reduce((sum, pad) => sum + countTrackEffects(pad.devices?.effects ?? []), 0);

export function parseDrumRack(value: unknown, assets: Set<string>): DrumRack {
  if (!Array.isArray(value) || value.length > MAX_DRUM_PADS) throw Error('A drum rack holds up to 16 sample pads.');
  const used = new Set<number>();
  const pads = value.map((raw): DrumPad => {
    if (!raw || !Number.isInteger(raw.note) || raw.note < 0 || raw.note > 127 || used.has(raw.note))
      throw Error('Each drum pad needs a distinct MIDI key from 0 to 127.');
    if (typeof raw.assetId !== 'string' || !assets.has(raw.assetId)) throw Error('Drum pad refers to a missing sample.');
    if (typeof raw.gain !== 'number' || !Number.isFinite(raw.gain) || raw.gain < 0 || raw.gain > 2)
      throw Error('Drum pad level must be between 0 and 2.');
    if (raw.transpose !== undefined && (!Number.isInteger(raw.transpose) || Math.abs(raw.transpose) > 24))
      throw Error('Pad tuning must be a whole number between −24 and 24 semitones.');
    if (raw.choke !== undefined && (!Number.isInteger(raw.choke) || raw.choke < 0 || raw.choke > 8))
      throw Error('Choose no choke, factory behavior, or a choke group from 1 to 8.');
    if (raw.pan !== undefined && (!Number.isFinite(raw.pan) || Math.abs(raw.pan) > 1))
      throw Error('Drum pad pan must be between −1 and 1.');
    const filter = raw.filter;
    if (filter !== undefined && (!filter || typeof filter.enabled !== 'boolean' ||
        !Number.isFinite(filter.cutoff) || filter.cutoff < 20 || filter.cutoff > 20000 ||
        !Number.isFinite(filter.resonance) || filter.resonance < -3 || filter.resonance > 18))
      throw Error('Choose a pad filter cutoff from 20 to 20000 Hz and resonance from −3 to 18 dB.');
    used.add(raw.note);
    return { note: raw.note, assetId: raw.assetId, gain: raw.gain,
      ...(raw.pan ? { pan: raw.pan } : {}),
      ...(filter ? { filter: { enabled: filter.enabled, cutoff: filter.cutoff, resonance: filter.resonance } } : {}),
      ...(raw.transpose ? { transpose: raw.transpose } : {}), ...(raw.choke !== undefined ? { choke: raw.choke } : {}),
      ...(raw.devices === undefined ? {} : { devices: parseChannelSettings(raw.devices) }) };
  });
  if (drumRackEffectCount(pads) > MAX_EFFECT_UNITS)
    throw Error('Use up to 64 effect devices across all pads in one drum rack, including bypassed devices and nested racks.');
  return pads.sort((a, b) => a.note - b.note);
}

export function trackSampleIds(track: StudioTrack) {
  return [...(track.drumRack ?? []).map(p => p.assetId),
    ...Object.values(track.clips).flatMap(c => c.kind === 'sample' ? [c.assetId] : [])];
}

/** Keep one embedded copy per source for all pads and sample tracks. This also
 * reclaims a replaced pad's last reference before applying the project pool limit. */
export function setDrumPad(studio: StudioState, trackId: string, note: number, pad?: DrumPad, imported?: StudioAsset): StudioState {
  const target = studio.tracks.find(t => t.id === trackId);
  if (target?.kind !== 'drums') throw Error('Select an existing drum track.');
  const assets = imported && !studio.assets.some(a => a.id === imported.id) ? [...studio.assets, imported] : studio.assets;
  const values = (target.drumRack ?? []).filter(p => p.note !== note);
  if (pad) {
    if (pad.note !== note) throw Error('The selected pad changed.');
    values.push(pad);
  }
  const next = { ...target }, drumRack = parseDrumRack(values, new Set(assets.map(a => a.id)));
  if (drumRack.length) next.drumRack = drumRack;
  else delete next.drumRack;
  const tracks = studio.tracks.map(t => t.id === trackId ? next : t);
  const previous = target.drumRack?.find(p => p.note === note);
  // Leave unrelated project assets available in the chooser.
  const obsolete = previous && !tracks.some(t => trackSampleIds(t).includes(previous.assetId)) ? previous.assetId : null;
  return { ...studio, tracks, assets: assets.filter(a => a.id !== obsolete) };
}
