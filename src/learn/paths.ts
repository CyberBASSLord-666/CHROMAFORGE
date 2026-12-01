export interface LearningPath {
  id: string;
  title: string;
  level: string;
  goal: string;
  lessons: readonly string[];
}

export const LEARNING_PATHS: readonly LearningPath[] = [
  {
    id: 'effects', title: 'Effects and automation', level: 'Intermediate to advanced',
    goal: 'Build reusable effect chains, automate their controls, process groups and print the result.',
    lessons: ['parallel-effects', 'map-rack-macros', 'rack-macro-variations', 'process-a-drum-pad', 'stereo-delay', 'stereo-chorus', 'algorithmic-room',
      'insert-compression', 'noise-gate', 'automate-track-device', 'group-channel-devices', 'return-channel-devices', 'insert-alignment'],
  },
  {
    id: 'session-performance', title: 'Session performance', level: 'Intermediate',
    goal: 'Perform repeat launches, choose clip and scene destinations, and capture the result as an arrangement.',
    lessons: ['perform-clip-launches', 'repeat-clip-performance', 'jump-between-clips', 'scene-follow-performance', 'persistent-clip-grooves', 'record-live-mix'],
  },
  {
    id: 'native-production', title: 'Native processing', level: 'Advanced · desktop companion',
    goal: 'Authorize independent native chains, preserve vendor programs, automate parameters and make portable audio prints.',
    lessons: ['native-independent-chains', 'native-portable-programs', 'native-parameter-movement'],
  },
  {
    id: 'first-recording',
    title: 'First recording',
    level: 'Beginner',
    goal: 'Play a chord with one finger, record a WAV and keep a project you can reopen.',
    lessons: ['phone-first-wav', 'browse-sounds', 'save-project'],
  },
  {
    id: 'controller',
    title: 'Controller performance',
    level: 'Intermediate',
    goal: 'Connect a physical keyboard, assign a knob, shape the signal and record a phrase.',
    lessons: [
      'hardware-midi',
      'controller-expression',
      'mpe-fingerboard',
      'multisample-dynamics',
      'color-surface',
      'perform-clip-launches',
      'record-loop',
      'record-wav',
    ],
  },
  {
    id: 'compose',
    title: 'From pattern to song',
    level: 'Intermediate',
    goal: 'Build a two-track arrangement, edit its dynamics and deliver a mix.',
    lessons: ['pattern-to-song', 'arrange-notes-and-audio', 'edit-whole-song-time', 'song-time-clipboard', 'move-a-passage', 'automate-phrase', 'mix-and-deliver'],
  },
  {
    id: 'production',
    title: 'Sound design and production',
    level: 'Advanced',
    goal: 'Shape an FM patch, revise a score, conduct meter changes and export stems.',
    lessons: [
      'fm-articulation',
      'four-operator-fm',
      'build-midi-device',
      'build-user-instrument',
      'stereo-sample-instrument',
      'studio-midi-song',
      'studio-conductor',
      'draw-mix-movement',
      'record-live-mix',
      'shape-track-effects',
      'mix-and-deliver',
      'deliver-arrangement',
    ],
  },
  {
    id: 'takes',
    title: 'Recording and comping',
    level: 'Advanced',
    goal: 'Record several takes, choose sections, align attacks and export edited audio.',
    lessons: ['timeline-record', 'monitor-a-recording', 'punch-a-take', 'timeline-comp', 'timeline-warp', 'reverse-a-take', 'timeline-channel-devices', 'timeline-export'],
  },
];
