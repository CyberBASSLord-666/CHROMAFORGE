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
  build: () => StudioState;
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
];
