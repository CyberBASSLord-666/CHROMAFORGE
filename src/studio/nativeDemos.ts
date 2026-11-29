import { borrowedDaylight } from './borrowedDaylight';
import { demoStudio, type StudioState } from './model';
import { wireWeather } from './wireWeather';

/** Editable scores whose mix, patches and automation travel with the arrangement. */
export interface NativeStudioDemo {
  id: string;
  title: string;
  style: string;
  description: string;
  focus: string;
  bpm: number;
  seconds: number;
  trackCount: number;
  previewStep?: number;
  loadHint: string;
  build: (signal?: AbortSignal) => StudioState | Promise<StudioState>;
}

export const nativeDemos: readonly NativeStudioDemo[] = [
  {
    id: 'circuit-bloom',
    title: 'Circuit Bloom',
    style: 'Electronic',
    description: 'A compact bass-and-glass groove in three scenes.',
    focus: 'Launch Pulse, Lift and Afterglow to hear how the same band changes shape.',
    bpm: 120,
    seconds: 16,
    trackCount: 3,
    loadHint: 'Launch Pulse to hear the opening scene.',
    build: demoStudio,
  },
  {
    id: 'wire-and-weather',
    title: 'Wire & Weather',
    style: 'Electronic rock',
    description:
      'A plucked-wire hook, picked bass and clipped drums rise through four short sections.',
    focus: 'Solo the picked string, then bring the band back for the final downbeat.',
    bpm: 143,
    seconds: (32 * 60) / 143,
    trackCount: 6,
    loadHint: 'Choose Arrange and Play arrangement for the 143 BPM score.',
    build: wireWeather,
  },
  {
    id: 'borrowed-daylight',
    title: 'Borrowed Daylight',
    style: 'Electronic rock',
    description:
      'A steel-string theme grows from a quiet porch-light intro into a wide, full-band refrain.',
    focus:
      'Hear the lift into the chorus. In Studio, solo the three recorded guitar parts to hear the pick, low fifths and open-string reply.',
    bpm: 140,
    seconds: (160 * 60) / 140,
    trackCount: 8,
    previewStep: 2,
    loadHint: 'Choose Arrange and Play arrangement to hear all seven sections.',
    build: borrowedDaylight,
  },
  {
    id: 'glasshouse-at-dusk',
    title: 'Glasshouse at Dusk',
    style: 'Melodic electronica',
    description: 'Recorded mallets answer a pulsing bass and broken drums across four two-bar scenes.',
    focus: 'Solo Kiln Bells and listen for the soft and hard strikes. Open its clip to edit the melody.',
    bpm: 132,
    seconds: (32 * 60) / 132,
    trackCount: 4,
    loadHint: 'Choose Arrange and Play arrangement to hear all four scenes.',
    build: async (signal) => (await import('./glasshouse')).loadGlasshouse(signal),
  },
  {
    id: 'tidal-thread',
    title: 'Tidal Thread',
    style: 'Downtempo electronica',
    description: 'A pair of bending reeds threads through felt keys, deep bass and a swung broken beat in F♯ minor.',
    focus: 'Choose Bending reeds → First light → Edit in piano roll. Compare the two simultaneous notes under Per-note expression. The upper reed bends into tune while its partner holds steady.',
    bpm: 106,
    seconds: (48 * 60) / 106,
    trackCount: 5,
    previewStep: 1,
    loadHint: 'Play the arrangement to hear all six sections, or open the Bending reeds clip to edit its MPE curves.',
    build: async () => (await import('./tidalThread')).tidalThread(),
  },
];
