import { WORKSHOPS } from './workshops';
import type { LearnAction, LearnDestination, Lesson, Step } from './model';

const step = (
  title: string,
  instruction: string,
  action: LearnAction,
  location: LearnDestination,
): Step => ({ title, instruction, action, location });

export const LESSONS: readonly Lesson[] = [
  {
    id: 'first-note',
    title: 'Play your first note',
    group: 'Play',
    intro: 'Start the instrument and hear its first voice.',
    steps: [
      step(
        'Start audio',
        'Choose Start audio in the transport bar. If audio was interrupted, choose Resume audio.',
        'audio-ready',
        'performance',
      ),
      step(
        'Play one note',
        'Touch a white piano key or press its displayed computer key. The default first key is A. Release it and listen to the sound fade.',
        'note-played',
        'performance',
      ),
    ],
  },
  {
    id: 'pad-expression',
    title: 'Play an expressive chord',
    group: 'Play',
    intro: 'Use a single pad to voice a chord, then add aftertouch.',
    steps: [
      step(
        'Play a chord',
        'Start audio with a polyphonic sound such as Prism Current. Hold 1, or choose Pads and hold the first pad. It plays several notes together.',
        'chord-played',
        'performance',
      ),
      step(
        'Add channel pressure',
        'Hold the chord again and raise Aftertouch in the performance keyboard. On a computer, you can keep 1 held while moving the slider.',
        'pressure-applied',
        'performance',
      ),
    ],
  },
  {
    id: 'color-surface',
    title: 'Shape the spectral field',
    group: 'Play',
    intro: 'Hear two controls move together while the field follows your notes.',
    steps: [
      step(
        'Give the field a pitch',
        'Start audio and play a note. Its pitch determines the color, and its envelope determines how long the light stays.',
        'note-played',
        'performance',
      ),
      step(
        'Move across the field',
        'Hold a note if you can. Drag the XY surface, or focus it and press an arrow key. The X and Y readouts identify the sound parameters you are shaping.',
        'xy-changed',
        'performance',
      ),
    ],
  },
  {
    id: 'browse-sounds',
    title: 'Find a sound',
    group: 'Play',
    intro: 'Narrow the sound library, then load and play a patch.',
    steps: [
      step(
        'Narrow the library',
        'Open the preset browser using the current sound name. Choose a sound category or pack, or enter a search term.',
        'library-filtered',
        'presets',
      ),
      step(
        'Keep a favorite',
        'Select the Favorite control beside an unstarred result. The Favorites shelf keeps sounds you want to find again.',
        'preset-favorited',
        'presets',
      ),
      step(
        'Load a patch',
        'Select a preset name in the results to load it. The audition control lets you hear a candidate before you choose.',
        'preset-selected',
        'presets',
      ),
      step(
        'Try the sound yourself',
        'Close the preset browser with Done. Start audio if needed, then play with your controller, the onscreen keys or the A key.',
        'note-played',
        'performance',
      ),
    ],
  },
  {
    id: 'design-sound',
    title: 'Design a sound',
    group: 'Create',
    intro: 'Change the sound at its source, then listen to the result.',
    steps: [
      step(
        'Change a sound parameter',
        'In Sound design, change a parameter. For example, open Oscillators and select a different wave shape for Oscillator A to change the harmonics.',
        'patch-edited',
        'design',
      ),
      step(
        'Listen to the change',
        'Play two or three notes in different registers. Try the onscreen piano or the A, D and G keys.',
        'note-played',
        'performance',
      ),
    ],
  },
  {
    id: 'record-loop',
    title: 'Record a phrase',
    group: 'Create',
    intro: 'Record notes into a repeating phrase and play it back.',
    steps: [
      step(
        'Commit a take',
        'In Phrase looper, choose Record for a fresh phrase or Overdub to add a layer. Play several notes, release them, then use the looper’s Stop button.',
        'loop-recorded',
        'loop',
      ),
      step(
        'Hear the loop',
        'Choose Play in Phrase looper. Listen to the recorded notes and watch the playhead move. Stop when you are ready.',
        'loop-played',
        'loop',
      ),
    ],
  },
  {
    id: 'recall-take',
    title: 'Recover an unrecorded idea',
    group: 'Create',
    intro: 'Bring back a short performance you just played.',
    steps: [
      step(
        'Play something live',
        'Start audio and play a few notes. Release the keys so the phrase has a clear ending.',
        'note-played',
        'performance',
      ),
      step(
        'Recall the performance',
        'Choose Capture last take, select a length that includes your notes, review the preview, and choose Open captured take when you want to use it.',
        'capture-recalled',
        'capture',
      ),
    ],
  },
  {
    id: 'edit-notes',
    title: 'Edit a phrase in the piano roll',
    group: 'Create',
    intro: 'Place a note, then adjust its timing, length or velocity.',
    steps: [
      step(
        'Place a note',
        'Stop the phrase transport. Expand Phrase editor below the looper, choose Notes, then choose Add note or select an empty grid cell.',
        'roll-note-added',
        'piano-roll',
      ),
      step(
        'Change the note',
        'Select a note. Change its pitch, start, length or velocity and choose Apply note. You can also move or resize it directly in the grid.',
        'roll-note-edited',
        'piano-roll',
      ),
    ],
  },
  {
    id: 'launch-arrange',
    title: 'Launch, arrange and mix a scene',
    group: 'Studio',
    intro: 'Play a populated scene, place it in the song order and balance a track.',
    steps: [
      step(
        'Launch a populated scene',
        'Open Session and launch a scene that contains a clip. In an empty studio, capture a phrase into a slot or use Load demo in a fresh project.',
        'scene-launched',
        'session',
      ),
      step(
        'Build the song order',
        'In Arrange, choose a populated scene and use Add to arrangement. Each entry tells the transport which scene to play next.',
        'clip-arranged',
        'arrange',
      ),
      step(
        'Adjust a track',
        'Open Mixer. In a song with more than eight tracks, Find tracks searches by name, number or type. Move Level, change Pan, or use Solo to hear the selected track on its own. Turning Solo off brings back the full mix.',
        'mix-changed',
        'mixer',
      ),
    ],
  },
  {
    id: 'studio-midi-song',
    title: 'Make a MIDI song your own',
    group: 'Studio',
    intro: 'Import a multitrack song, hear it, change a note and take the result with you.',
    steps: [
      step(
        'Preview the parts',
        'In Studio, choose Import MIDI song and Try example song. Midnight Switchboard has five parts. You can also choose your own MIDI file. A preview lets you inspect the parts before importing.',
        'studio-midi-prepared',
        'midi-song',
      ),
      step(
        'Bring the song into Studio',
        'Keep a melodic part so you can edit its notes. Choose the sounds and whether to follow the file’s tempo map, then Import selected tracks. If Studio already contains music, review the replacement prompt and save your current project first if needed.',
        'studio-midi-imported',
        'midi-song',
      ),
      step(
        'Hear the arrangement',
        'Choose Play arrangement in Arrange. Listen for the bass and drums under the saw hook in the example. Stop playback before editing.',
        'studio-arrangement-played',
        'arrange',
      ),
      step(
        'Change a note and keep it',
        'In Session, select a melodic clip and choose Edit in piano roll. Select a note, change its pitch or velocity, then choose Apply note and Save notes back to Studio.',
        'studio-clip-written',
        'session',
      ),
      step(
        'Export your new version',
        'Open Export song. Choose Arrangement notes · MIDI, then Export arrangement MIDI for editable notes. To keep the sound you hear, choose Stereo mix · WAV and Render WAV.',
        'song-exported',
        'song-export',
      ),
    ],
  },
  {
    id: 'sample-instrument',
    title: 'Make an instrument from a sample',
    group: 'Studio',
    intro: 'Import a sound or record a short microphone take, then shape the clip.',
    steps: [
      step(
        'Load a sample',
        'In Session, choose Sample as the new track type and select Add track, or select an existing sample track and its slot. Choose Import audio sample or pick from Sample pool. To use a microphone, select Record microphone, allow access, then choose Stop + use take.',
        'sample-loaded',
        'session',
      ),
      step(
        'Shape the clip',
        'Open Sample editor for the loaded clip. Move Trim start or Trim end, change clip gain or pitch, or reverse the sample. The clip settings let you shape how it plays.',
        'sample-edited',
        'session',
      ),
    ],
  },
  {
    id: 'studio-conductor',
    title: 'Set the song’s tempo and meter',
    group: 'Studio',
    intro: 'Change the pace and establish a new bar length in an arrangement.',
    steps: [
      step(
        'Change the tempo',
        'In Arrange, stop Studio and find Conductor. Choose New tempo marker, set Quarter-note position to 4, enter a different Tempo (BPM) and choose Add tempo marker. If a marker already sits there, select it, change the tempo and choose Apply tempo marker.',
        'studio-tempo-edited',
        'arrange',
      ),
      step(
        'Change the meter',
        'Choose Meter markers and New meter marker. At quarter-note position 4, set Beats per bar to 3 and Beat unit to 1/4, then Add meter marker. You can also change an existing meter marker. Read the new bar labels in Arrange. Studio Undo restores the previous map.',
        'studio-meter-edited',
        'arrange',
      ),
    ],
  },
  {
    id: 'deliver-arrangement',
    title: 'Export a song or aligned stems',
    group: 'Connect & share',
    intro: 'Render a stereo arrangement, individual WAV tracks, or an arrangement MIDI file.',
    steps: [
      step(
        'Export the arrangement',
        'Use an arrangement with at least one populated scene. Open Export song, choose the stereo mix, a single track, stems or arrangement MIDI, then choose Render WAV, Render stems or Export arrangement MIDI. Leave an effects tail for fading echoes. Longer renders show progress and can be cancelled.',
        'song-exported',
        'song-export',
      ),
    ],
  },
  {
    id: 'timeline-record',
    title: 'Record and hear a take',
    group: 'Timeline',
    intro: 'Capture a whole performance and listen back to the source.',
    steps: [
      step(
        'Record a take',
        'Open Timeline. Your first take creates an audio track. Start audio, then choose Instrument output for a synth take or Microphone / line input for an external source. Choose Enable input, then Record take. Play a few notes and choose Finish take.',
        'timeline-recorded',
        'timeline',
      ),
      step(
        'Check the recorded sound',
        'Choose Audition take to hear the recorded source. Listen for the start of the performance and the decay after the final note.',
        'timeline-auditioned',
        'timeline',
      ),
    ],
  },
  {
    id: 'timeline-comp',
    title: 'Build a comp from takes',
    group: 'Timeline',
    intro: 'Choose the strongest part of a take for the track.',
    steps: [
      step(
        'Use part of a take',
        'Record or import two performances onto the same Timeline track. Select a take lane and set the start and end beats you want to keep. Choose Use take in range. You can choose a different take for the next range and still return to the originals. To reuse an excerpt as a sample, select its lane and range, then choose Save selection as new WAV.',
        'timeline-comped',
        'timeline',
      ),
    ],
  },
  {
    id: 'timeline-warp',
    title: 'Fit a performance to the beat',
    group: 'Timeline',
    intro: 'Align a recorded attack to a beat and set a tempo change.',
    steps: [
      step(
        'Anchor a sound to a beat',
        'Choose a Timeline take and open Warp markers. Enter the source time of an attack in seconds and the beat where it should land relative to the take. Choose Add warp marker, or edit an existing interior marker and choose Apply warp marker.',
        'timeline-warped',
        'timeline',
      ),
      step(
        'Change the tempo map',
        'Open Tempo map and choose New tempo point. Set Tempo beat and Tempo BPM, then choose Add tempo point. Listen across the change. The tempo map controls beat spacing across the timeline, while warp markers belong to one take.',
        'timeline-tempo-edited',
        'timeline',
      ),
    ],
  },
  {
    id: 'timeline-export',
    title: 'Export a timeline mix or stems',
    group: 'Timeline',
    intro: 'Make a stereo mix or aligned audio tracks for a DAW.',
    steps: [
      step(
        'Download the timeline audio',
        'In Timeline, open Export timeline audio. Choose Stereo timeline mix or Selected audio track, then choose Export timeline WAV. To mix in your DAW, export each track and place the files at the same starting time.',
        'timeline-exported',
        'timeline',
      ),
    ],
  },
  {
    id: 'hardware-midi',
    title: 'Connect a MIDI controller',
    group: 'Connect & share',
    intro: 'Choose a real input and verify incoming hardware activity.',
    steps: [
      step(
        'Inspect MIDI inputs',
        'Plug in your keyboard, then choose Connect MIDI and allow access in your browser. Use a standalone HTTPS or localhost tab if your embedded preview restricts MIDI.',
        'midi-opened',
        'midi',
      ),
      step(
        'Send a hardware message',
        'Choose the device name and matching channel, or select all channels. Play a key or move a knob on the controller. Without hardware, skip this step and keep using virtual controls.',
        'midi-message',
        'midi',
      ),
    ],
  },
  {
    id: 'record-wav',
    title: 'Export the sound you hear',
    group: 'Connect & share',
    intro: 'Capture the instrument and its effects into a stereo WAV file.',
    steps: [
      step(
        'Start output recording',
        'Choose Record WAV in the transport bar. Start audio when prompted.',
        'wav-started',
        'performance',
      ),
      step(
        'Perform a short idea',
        'Play a few notes or a chord. Leave space after releasing the keys if you want delay and reverb tails in your recording.',
        'note-played',
        'performance',
      ),
      step(
        'Download the recording',
        'Choose Finish WAV and press Play in the recording window to hear your take. Choose Download WAV to save a copy, or reopen the latest take from Project → Last WAV. To listen before a download starts, choose Project → When a WAV is ready → Preview before downloading.',
        'wav-exported',
        'performance',
      ),
    ],
  },
  {
    id: 'save-project',
    title: 'Save and back up a project',
    group: 'Connect & share',
    intro: 'Keep your current work in this browser and take a portable copy.',
    steps: [
      step(
        'Save on this device',
        'Open Project, give the session a name, then choose Save project. Use a new project if you want to practice separately.',
        'project-saved',
        'projects',
      ),
      step(
        'Export a backup',
        'In Project, choose Export project bundle to carry the session and all recorded audio into another browser. Export JSON also carries small Timeline recordings. A bundle is the easiest way to move a whole session with long takes and sample instruments.',
        'project-exported',
        'projects',
      ),
    ],
  },
  {
    id: 'export-midi',
    title: 'Take a MIDI phrase to your DAW',
    group: 'Connect & share',
    intro: 'Export timing, notes and controller events from a phrase.',
    steps: [
      step(
        'Export a populated loop',
        'Record a phrase or open an existing project with a loop. Stop recording, then choose Export MIDI in Phrase looper. Import the file onto a MIDI instrument track in your DAW.',
        'midi-exported',
        'loop',
      ),
    ],
  },
  ...WORKSHOPS,
];

export const DESTINATION_LABELS: Record<LearnDestination, string> = {
  handoff: 'Export',
  pattern: 'Pattern maker',
  timeline: 'Timeline',
  performance: 'Performance',
  presets: 'Preset browser',
  design: 'Sound design',
  loop: 'Phrase looper',
  midi: 'MIDI connections',
  projects: 'Project desk',
  recordings: 'Recordings',
  'piano-roll': 'Phrase editor',
  capture: 'Capture last take',
  'midi-song': 'MIDI song importer',
  'song-export': 'Export song',
  session: 'Session',
  arrange: 'Arrange',
  mixer: 'Mixer',
};
