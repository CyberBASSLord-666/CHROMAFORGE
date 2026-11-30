export interface SamplePack {
  id: string;
  name: string;
  description: string;
  /** Relative to the app's public base, including on nested and standalone installations. */
  file: string;
  studioSourceFile: string;
  credit: string;
  license: string;
  sourceUrl: string;
}

export const SAMPLE_PACKS: readonly SamplePack[] = [
  {
    id: 'room-upright',
    name: 'Room Upright',
    description: '28 upright piano recordings across 11 pitches. The middle register adds a third hammer dynamic for expressive chords and melodies.',
    file: 'sample-packs/room-upright.zip',
    studioSourceFile: 'Room-Upright-Studio-Source.zip',
    credit: 'Versilian Studios · VSCO 2 Community Edition',
    license: 'CC0 1.0',
    sourceUrl: 'https://versilian-studios.com/vsco-community/',
  },
  {
    id: 'pocket-bass',
    name: 'Pocket Bass',
    description: '30 finger-plucked double-bass recordings across 10 pitches. Repeated notes alternate takes, with two recorded dynamics in the low register.',
    file: 'sample-packs/pocket-bass.zip',
    studioSourceFile: 'Pocket-Bass-Studio-Source.zip',
    credit: 'Versilian Studios · VSCO 2 Community Edition',
    license: 'CC0 1.0',
    sourceUrl: 'https://versilian-studios.com/vsco-community/',
  },
  {
    id: 'studio-room-kit',
    name: 'Studio Room Kit',
    description: 'An acoustic jazz kit played by Austin McMahon. Play individual drums and cymbals from your controller or sequence an original groove.',
    file: 'sample-packs/studio-room-kit.zip',
    studioSourceFile: 'Studio-Room-Kit-Studio-Sources.zip',
    credit: 'Austin McMahon · Versilian Studios',
    license: 'CC0 1.0',
    sourceUrl: 'https://versilian-studios.com/virtuosity-drums/',
  },
];
