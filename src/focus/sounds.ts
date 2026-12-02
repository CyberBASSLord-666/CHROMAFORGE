import { searchLibrary, type LibraryEntry } from '../model/banks/search';

export const FOCUS_SOUND_ROLES = [
  { id: 'bass', label: 'Bass' },
  { id: 'lead', label: 'Lead' },
  { id: 'pad', label: 'Pads' },
  { id: 'keys', label: 'Keys' },
  { id: 'organic', label: 'Organic' },
] as const;

export type FocusSoundRole = (typeof FOCUS_SOUND_ROLES)[number]['id'];
export type FocusSoundScope = 'selected' | 'favorites' | 'all';

/** A small route into the existing library, not a new bank or changed voicing. */
export const FOCUS_SELECTED_SOUNDS = [
  { id: 'factory-prism-current', role: 'pad', hint: 'Hold a chord and move the color field.' },
  { id: 'factory-subduction', role: 'bass', hint: 'Short low notes with a little glide.' },
  { id: 'factory-copper-wire', role: 'lead', hint: 'Play a melody and bend the held notes.' },
  { id: 'factory-recorded-room-upright', role: 'keys', hint: 'Recorded piano; try soft and firm chords.' },
  { id: 'factory-recorded-steel-session', role: 'organic', hint: 'Recorded guitar; pick out an arpeggio.' },
  { id: 'factory-low-orbit-original', role: 'bass', hint: 'A round bass foundation for a new phrase.' },
  { id: 'factory-cobalt-stack-original', role: 'lead', hint: 'Wide saw tones for an anthem melody.' },
  { id: 'factory-distant-choir-original', role: 'pad', hint: 'Let the filtered fifths build behind a melody.' },
  { id: 'factory-atelier-felt-tines-original', role: 'keys', hint: 'Mellow FM keys for close chord voicings.' },
  { id: 'factory-string-cedar-fingerstyle', role: 'organic', hint: 'Modeled strings for separated, rounded plucks.' },
  { id: 'factory-atelier-folded-foil-original', role: 'bass', hint: 'Wavetable harmonics give low notes an edge.' },
  { id: 'factory-atelier-blue-reed-original', role: 'lead', hint: 'A restrained FM lead for a singing phrase.' },
  { id: 'factory-atelier-night-ferry-original', role: 'pad', hint: 'Hold long chords as the wavetable moves.' },
  { id: 'factory-glass-orchard', role: 'keys', hint: 'Bright plucked notes with a trailing echo.' },
  { id: 'factory-recorded-pocket-bass', role: 'organic', hint: 'Recorded double bass; leave room between plucks.' },
] as const satisfies readonly { id: string; role: FocusSoundRole; hint: string }[];

const selectedById = new Map<string, (typeof FOCUS_SELECTED_SOUNDS)[number]>(
  FOCUS_SELECTED_SOUNDS.map((sound) => [sound.id, sound]),
);

function matchesRole(entry: LibraryEntry, role: FocusSoundRole) {
  if (role === 'organic')
    return !!entry.patch.recordedBank || !!entry.patch.userInstrument
      || entry.patch.osc1 === 'string' || entry.patch.osc2 === 'string';
  if (role === 'keys') return entry.role === 'Keys' || entry.role === 'Pluck';
  return entry.role.toLowerCase() === role;
}

/** Reuse the library's token matching and ranking; retain the original patches. */
export function focusSoundResults(
  entries: readonly LibraryEntry[],
  options: {
    scope: FocusSoundScope;
    role: FocusSoundRole | '';
    query: string;
    favorites: ReadonlySet<string>;
  },
): LibraryEntry[] {
  const { scope, role, query, favorites } = options;
  const shelf = scope === 'selected'
    ? FOCUS_SELECTED_SOUNDS.flatMap(({ id }) => {
      const entry = entries.find((candidate) => candidate.patch.id === id);
      return entry ? [entry] : [];
    })
    : entries.filter((entry) => scope === 'all' || favorites.has(entry.patch.id));
  return searchLibrary(shelf.filter((entry) => !role || (scope === 'selected'
    ? selectedById.get(entry.patch.id)?.role === role
    : matchesRole(entry, role))), query, '', '');
}

export function focusSoundHint(entry: LibraryEntry): string {
  return selectedById.get(entry.patch.id)?.hint ?? entry.info?.description ?? entry.patch.category;
}
