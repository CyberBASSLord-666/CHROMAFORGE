import { LESSONS } from './lessons';
import type { Lesson } from './model';

// Reuse existing identities and action order so earlier practice still counts.
// Scope-specific wording describes the focused instrument's visible controls.
const firstNote = LESSONS.find((lesson) => lesson.id === 'first-note')!;
const recordLoop = LESSONS.find((lesson) => lesson.id === 'record-loop')!;

export const INSTRUMENT_LESSONS: readonly Lesson[] = [
  {
    ...firstNote,
    steps: firstNote.steps.map((step, index) => index === 0 ? {
      ...step,
      instruction: 'Choose Start audio. If audio was interrupted, choose Resume audio. You can play with a controller, the onscreen keyboard or computer keys.',
    } : step),
  },
  {
    ...recordLoop,
    intro: 'Record a repeating phrase, or recover an idea you just played with Capture last take.',
    steps: recordLoop.steps.map((step, index) => index === 0 ? {
      ...step,
      instruction: 'In Phrase looper, choose Record for a fresh phrase or Overdub to add a layer. Play, release the keys, then choose Stop. If you forgot to record, Capture last take can recall a recent performance; this practice step checks a recorded take.',
    } : step),
  },
  {
    id: 'focused-handoff',
    title: 'Keep and export your idea',
    group: 'Connect & share',
    intro: 'Save a sketch, render its sound, and take editable notes and settings with you.',
    steps: [
      {
        title: 'Keep the sketch',
        instruction: 'Record a phrase first. Open Sketches, give the idea a name and choose Save sketch. This local save keeps your sound and phrase in the current browser.',
        action: 'project-saved',
        location: 'projects',
      },
      {
        title: 'Render the sound',
        instruction: 'Stop phrase recording. In Export, choose Render phrase WAV and wait for the recording window. Listen to the result, then choose Download WAV. This keeps the rendered sound; the browser downloads list confirms the saved file.',
        action: 'wav-exported',
        location: 'handoff',
      },
      {
        title: 'Take the editable notes',
        instruction: 'Listen to and download the WAV in the recording window, then close it. Choose Export MIDI. Import the file onto a MIDI instrument track in your DAW. MIDI carries supported notes and controls; keep the WAV for the CHROMAFORGE sound.',
        action: 'midi-exported',
        location: 'handoff',
      },
      {
        title: 'Back up the sketch',
        instruction: 'Open Sketches and choose Export sketch. Keep the downloaded sketch file with the WAV and MIDI. Open the sketch in the focused instrument when you want to continue editing the idea.',
        action: 'project-exported',
        location: 'projects',
      },
    ],
  },
];

// Both workspaces read the complete progress registry, even though their visible
// catalogs differ. Merely opening one workspace must not erase the other's work.
export const LEARNING_CATALOG: readonly Lesson[] = [
  ...LESSONS,
  ...INSTRUMENT_LESSONS.filter((lesson) => !LESSONS.some((existing) => existing.id === lesson.id)),
];
