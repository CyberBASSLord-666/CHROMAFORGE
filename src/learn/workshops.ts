import type { LearnAction, LearnDestination, Lesson, Step } from './model';

const task = (
  title: string,
  instruction: string,
  action: LearnAction,
  location: LearnDestination,
): Step => ({ title, instruction, action, location });

export const WORKSHOPS: readonly Lesson[] = [
  {
    id: 'edit-whole-song-time',
    title: 'Make room for a chorus',
    group: 'Studio',
    intro: 'Try a longer chorus and a shorter turnaround while keeping the instruments and recordings together. Use a practice song such as Tidal Thread.',
    steps: [
      task('Add a beat of breathing room', 'Stop playback. In Studio → Arrange → Song clip editor, set Song range start beat to 4 and Song range end beat to 5. Choose Insert silence. Every lane after the cut moves one beat later.', 'song-time-inserted', 'arrange'),
      task('Repeat a passage', 'Set the start to 0 and the end to 4. Choose Duplicate time to place a second copy after those four beats. Listen from the song cursor, then stop playback.', 'song-time-duplicated', 'arrange'),
      task('Shorten the turnaround', 'Select beats 4 to 5 and choose Delete time. Audio and MIDI after that beat move earlier together.', 'song-time-deleted', 'arrange'),
      task('Compare with the previous edit', 'Choose Undo song time edit to bring the removed passage back on every lane. Redo song time edit lets you compare the shorter version again.', 'song-time-undone', 'arrange'),
    ],
  },
  {
    id: 'song-time-clipboard',
    title: 'Reuse a passage anywhere',
    group: 'Studio',
    intro: 'Take a bar from one part of a song and try it somewhere else. Start with the Tidal Thread demo.',
    steps: [
      task('Copy the opening bar', 'Stop playback and open Studio → Arrange. In Song time set Song range start beat to 0 and Song range end beat to 4. Choose Copy time. Your original bar stays where it is.', 'song-time-copied', 'arrange'),
      task('Insert it at another beat', 'Set Song cursor beat to 8 and press Enter, or tap beat 8 on the ruler. Choose Paste time at cursor. Play from beat 8 to hear the opening bar between two later sections, then stop.', 'song-time-pasted', 'arrange'),
      task('Lift the inserted bar', 'The pasted range is selected. Choose Cut time to pick it up and bring the following music forward. You can now paste it at a different cursor beat, or choose Undo song time edit to keep the longer version.', 'song-time-cut', 'arrange'),
    ],
  },
  {
    id: 'punch-a-take',
    title: 'Replace just one passage',
    group: 'Timeline',
    intro: 'Keep the beginning and end of a take while recording a new middle.',
    steps: [
      task('Choose the passage', 'Open Timeline and select the audio track. Under Punch recording enter the in and out beats, then choose Enable punch range. The ruler begins at beat 0.', 'punch-configured', 'timeline'),
      task('Record the replacement', 'Move the Timeline playhead before punch-in, choose Enable input and Record take, then perform. Recording closes at punch-out. Start Timeline playback first if you want to hear the existing track.', 'punch-recorded', 'timeline'),
      task('Hear your edit', 'Choose Export timeline WAV. Preview the file and listen across both ends of the new take. The original is still available in the take lanes.', 'timeline-exported', 'timeline'),
    ],
  },
  {
    id: 'build-midi-device',
    title: 'Build a phrase with a MIDI device',
    group: 'Create',
    intro: 'Generate editable notes, hear them and save the device for later.',
    steps: [
      task('Preview a pattern', 'Below the phrase editor, open MIDI device workshop. Select Lantern Pulse and choose Preview output. Listen to output auditions the notes with your current patch.', 'device-previewed', 'piano-roll'),
      task('Put the notes in a phrase', 'Use a blank practice phrase or choose the input layer you want to change. Choose Apply to phrase. Undo phrase edit restores the previous version.', 'device-applied', 'piano-roll'),
      task('Keep the device', 'Choose Save device to project, or Update project device for a saved device. Save the project to keep your device with the song.', 'device-saved', 'piano-roll'),
    ],
  },
  {
    id: 'mpe-fingerboard',
    title: 'Bend a single note in a chord',
    group: 'Play',
    intro: 'Practice expressive touch or keyboard playing without a hardware controller.',
    steps: [
      task('Wake the instrument', 'Choose Start audio, then play a note on the performance keyboard. Keep the audio running for the fingerboard.', 'note-played', 'performance'),
      task('Hold a fingerboard pad', 'Open MIDI, expand Per-note expression (MPE) and find Try the MPE fingerboard. On a touchscreen, hold two pads with separate fingers. With a keyboard, focus a pad and hold Space.', 'mpe-pad-played', 'midi'),
      task('Move the held note', 'Slide one finger sideways to bend just that note. With Space held, use Left or Right. Up and Down change slide, and Shift with Up or Down changes pressure.', 'mpe-note-shaped', 'midi'),
    ],
  },
  {
    id: 'phone-first-wav',
    title: 'Make a WAV on your phone',
    group: 'Play',
    intro: 'Make a one-finger chord recording, hear it and save the audio file.',
    steps: [
      task(
        'Turn on sound',
        'Tap Start audio. Keep the browser tab open while playing and recording. This exercise uses the onscreen pads and works on a computer too.',
        'audio-ready',
        'performance',
      ),
      task(
        'Start the stereo recorder',
        'Tap Record WAV in the transport bar. Wait until its label changes to Finish WAV before playing your chord.',
        'wav-started',
        'performance',
      ),
      task(
        'Play a pad chord',
        'In the Performance keyboard, tap Pads and hold the first chord pad for a beat. Lift your finger and listen to the notes fade. Computer players can hold 1 with a polyphonic patch.',
        'chord-played',
        'performance',
      ),
      task(
        'Finish the take',
        'Let any echo fade, then tap Finish WAV. The recording opens with its filename and an audio player.',
        'wav-exported',
        'performance',
      ),
      task(
        'Listen to the file',
        'In Your WAV recording, press Play on the audio player. If you closed it, reopen Project → Last WAV. The preview plays the finished file.',
        'wav-previewed',
        'projects',
      ),
      task(
        'Request your copy',
        'Choose Download WAV and check your browser’s downloads. If your device offers Share WAV, you can use its share sheet instead. Keep the recording window open until you have the file.',
        'wav-requested',
        'projects',
      ),
    ],
  },
  {
    id: 'arrange-notes-and-audio',
    title: 'Arrange MIDI and audio together',
    group: 'Studio',
    intro: 'Write a note, place a recording on the same ruler and take home the finished WAV.',
    steps: [
      task('Place a blank MIDI clip', 'Open Studio, then Arrange. In Song clip editor, choose New blank MIDI clip and Place clip at cursor. Beat 0 is the first downbeat.', 'song-region-placed', 'arrange'),
      task('Write your first note', 'Expand Source notes beneath the ruler. Keep note number 60 for middle C, or choose another note. Set Note duration to 1 and press Add source note.', 'song-source-notes', 'arrange'),
      task('Put a recording beside it', 'Set Song cursor beat to 2 and press Enter. Choose Import audio at cursor and select a short recording. You can use a WAV from Recordings. Try moving its Region start beat and choosing Apply region edit.', 'song-audio-placed', 'arrange'),
      task('Hear the two parts', 'Set Song cursor beat back to 0, press Enter and choose Play from cursor. Listen for the note followed by the recording. Stop Studio when you are ready.', 'song-cursor-played', 'arrange'),
      task('Download your stereo mix', 'Open Export song. Select Stereo mix · WAV, choose an effects tail, then Render WAV. Use Download WAV in the recording window to keep the finished song.', 'studio-mix-exported', 'song-export'),
    ],
  },
  {
    id: 'build-user-instrument',
    title: 'Turn your recordings into an instrument',
    group: 'Create',
    intro: 'Map a WAV to the keyboard, audition a velocity layer and play your own instrument.',
    steps: [
      task('Add a recorded note', 'In Sound design, open the Oscillators or Sound source tab. Choose Build a sample instrument, then Add WAVs as zones and pick a short WAV, or choose Open Kiln Bells example. A pitch in the filename, such as Bell_C4.wav, sets the root key.', 'user-samples-added', 'design'),
      task('Listen to a mapped note', 'Set Root key to the pitch you recorded. Choose a Test key and Test velocity within that zone, then Listen to mapped note. Try a different key to hear the recording shift pitch.', 'user-zone-auditioned', 'design'),
      task('Use the instrument', 'Name the instrument and choose Use instrument. Close the editor and play your MIDI or onscreen keyboard. In Project, Save project keeps the audio with the song.', 'user-instrument-applied', 'design'),
    ],
  },
  {
    id: 'multisample-dynamics',
    title: 'Play a recorded steel-string guitar',
    group: 'Play',
    intro: 'Hear how a gentle touch and a firm stroke draw different attacks from a real guitar.',
    steps: [
      task(
        'Load the guitar',
        'Choose Start audio, open the preset browser and search for Session Steel. Select the preset name, then Done. The instrument status tells you when the recordings are ready.',
        'recorded-bank-selected',
        'presets',
      ),
      task(
        'Try a soft attack',
        'On a MIDI keyboard, play a key gently (velocity 1–48). On a computer or touchscreen set Velocity mode to Fixed and Attack velocity to 32, then tap a piano key or press A. Listen to the round attack.',
        'recorded-soft-played',
        'performance',
      ),
      task(
        'Compare a firm attack',
        'Play the same pitch firmly (velocity 97–127), or set Attack velocity to 112 and strike the same virtual key. Listen for the brighter edge. These attacks come from separate recordings of the player.',
        'recorded-hard-played',
        'performance',
      ),
    ],
  },
  {
    id: 'controller-expression',
    title: 'Map a controller knob by ear',
    group: 'Connect & share',
    intro: 'Learn a real MIDI CC, pick up the software value and use the knob while playing.',
    steps: [
      task(
        'Check the input',
        'Plug in a USB MIDI controller. In MIDI connections choose Connect MIDI, allow access, choose its Input device and All channels. Move a knob or play a note to show incoming activity.',
        'midi-message',
        'midi',
      ),
      task(
        'Bind one knob',
        'In MIDI Learn select Heat under Sound control, press Learn, then move an absolute knob or fader. Look for the CC number in its assignment. A sustain pedal sends the reserved CC64.',
        'midi-bound',
        'midi',
      ),
      task(
        'Cross the pickup point',
        'Keep Pickup on. Slowly sweep the assigned knob through the current value, then a little farther. Close the panel to see Heat move while holding a note. If the knob reaches its limit first, sweep back the other way.',
        'midi-control-applied',
        'midi',
      ),
      task(
        'Play the change',
        'Start audio, close MIDI connections and play another note. Sweep the knob as it sustains. The Heat macro shows its destination beside the control.',
        'note-played',
        'performance',
      ),
    ],
  },
  {
    id: 'pattern-to-song',
    title: 'Build a two-track song from scratch',
    group: 'Studio',
    intro: 'Make an arpeggio, add drums, arrange the scene and render your song.',
    steps: [
      task(
        'Generate the melody',
        'In Pattern maker & MIDI import, choose Build a pattern, Rising arpeggio, Natural minor and 2 bars. Choose Prepare pattern, then Load into looper. Save your project first if you want to keep an existing phrase.',
        'pattern-loaded',
        'pattern',
      ),
      task(
        'Accent one note',
        'Stop the phrase. In Phrase editor choose Notes and select a note. Set Velocity · MIDI to a different value, for example 110. Choose Apply note.',
        'roll-note-edited',
        'piano-roll',
      ),
      task(
        'Copy your melody to a track',
        'In Studio Session select Synth under New track type and choose Add track. On the empty synth slot choose Copy instrument phrase + sound. The slot keeps your edited notes and the track uses their patch.',
        'studio-clip-copied',
        'session',
      ),
      task(
        'Program a drum hit',
        'In the same scene add a Drums track. Turn on Kick step 1. Try another kick at step 9 and claps at steps 5 and 13.',
        'studio-drum-written',
        'session',
      ),
      task(
        'Launch the scene with drums',
        'Use the triangular play button above the slots to launch the whole scene. Listen for the clap against the arpeggio and then stop Studio.',
        'scene-launched',
        'session',
      ),
      task(
        'Set the song order',
        'In Arrange, choose that scene and Add to arrangement. Set the section to two repeats for a second pass. Use Play arrangement to hear it and Stop to finish.',
        'clip-arranged',
        'arrange',
      ),
      task(
        'Render the song',
        'Open Export song, select Stereo mix · WAV and choose an Effects tail long enough for the final note. Choose Render WAV and keep the file from the recording window.',
        'studio-mix-exported',
        'song-export',
      ),
    ],
  },
  {
    id: 'automate-phrase',
    title: 'Draw expression into a phrase',
    group: 'Create',
    intro: 'Add a note and a control point, then play and export the performance.',
    steps: [
      task(
        'Place a listening note',
        'Stop the phrase. In Phrase editor add a note on the Notes tab. Give it a one- or two-beat length using Apply note so the change will be easy to hear.',
        'roll-note-added',
        'piano-roll',
      ),
      task(
        'Write a control point',
        'Open Automation, keep the same layer and source, and choose a lane such as Modulation wheel. Use Add point or tap the graph. To hear a sweep, add a second point later with a different value.',
        'automation-edited',
        'piano-roll',
      ),
      task(
        'Hear the gesture repeat',
        'Start Play in Phrase looper. Listen to the timbre over the long note. Stop and move the point or change its value if you want a different amount.',
        'loop-played',
        'loop',
      ),
      task(
        'Keep the editable performance',
        'Stop the looper and choose Export MIDI. In a DAW, inspect the note and its controller lane. Use a WAV export when you want to keep the sound of this patch.',
        'midi-exported',
        'loop',
      ),
    ],
  },
  {
    id: 'mix-and-deliver',
    title: 'Balance a mix and deliver a stem',
    group: 'Studio',
    intro: 'Compare tracks in a running arrangement, process one, then render an aligned WAV.',
    steps: [
      task(
        'Listen to the full arrangement',
        'Use a populated Studio arrangement. For a practice song, import Midnight Switchboard into a fresh project. In Arrange choose Play arrangement and listen for the melody against the bass.',
        'studio-arrangement-played',
        'arrange',
      ),
      task(
        'Balance one channel',
        'Open Mixer. Lower one track’s Level while listening, or use Solo to identify it and then release Solo. Leave enough space for the melody.',
        'mix-changed',
        'mixer',
      ),
      task(
        'Shape that channel',
        'Expand Channel devices on that track. Raise or lower the low shelf a little, or enable Compressor. Use Bypass to compare. Use Reset devices if you prefer the original sound.',
        'devices-edited',
        'mixer',
      ),
      task(
        'Export the processed track',
        'Stop Studio, open Export song and choose One track stem · WAV. Select Stem track, choose an effects tail and Render WAV. The stem includes its track level, pan and effects and begins at the same time as the mix.',
        'studio-stem-exported',
        'song-export',
      ),
    ],
  },
  {
    id: 'fm-articulation',
    title: 'Design a playable FM bell',
    group: 'Create',
    intro: 'Start from a bell voicing, shape its decay, play it across registers and save it.',
    steps: [
      task(
        'Voice the oscillators',
        'In Sound design → Oscillators choose Two-operator FM for Oscillator A. In the Two-operator FM panel apply Porcelain bell. Modulator / carrier sets the frequency ratio and FM index adjusts the strength of the overtones.',
        'fm-voiced',
        'design',
      ),
      task(
        'Shape the envelope',
        'Open Envelopes. In Amplitude envelope change Decay or Release, then compare short and long settings. A shorter release trims the tail when you lift a key.',
        'envelope-edited',
        'design',
      ),
      task(
        'Play the bell',
        'Play a low note, then a higher one. Listen for the bright initial strike and the softer tail. Increase FM index for a stronger initial shimmer.',
        'note-played',
        'performance',
      ),
      task(
        'Save your instrument',
        'Open Project, give the session a name and choose Save project. This keeps your FM settings with the song. To reuse this patch in another session, save a user preset in the preset browser.',
        'project-saved',
        'projects',
      ),
    ],
  },
];
