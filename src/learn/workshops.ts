import type { LearnAction, LearnDestination, Lesson, Step } from './model';

const task = (
  title: string,
  instruction: string,
  action: LearnAction,
  location: LearnDestination,
): Step => ({ title, instruction, action, location });

export const WORKSHOPS: readonly Lesson[] = [
  {
    id: 'insert-alignment', title: 'Keep processed tracks in time', group: 'Studio',
    intro: 'Hear how the common timing plan keeps inserts and groups on the song clock, then check an aligned export.',
    steps: [
      task('Process a sharp attack', 'Use a saved practice song with a short drum or plucked part. Stop Studio, open its Track effects and add Soft saturation with a modest Drive. The engine measures the browser’s oversampling delay before aligning the other paths.', 'track-effect-edited', 'mixer'),
      task('Process a group', 'Assign another part to a mixer group, open that group’s Channel devices and add an effect. The common plan aligns track and group processing separately; an intentional echo remains part of the sound.', 'group-devices-edited', 'mixer'),
      task('Listen across the arrangement', 'Play the arrangement and compare the attacks through a tempo change. Stop before changing a delay-producing graph. A required timing rebuild finishes any active capture for review and reports the restart; it never slides an alignment delay while the song plays.', 'studio-arrangement-played', 'arrange'),
      task('Export a comparison', 'Export a track stem or selected passage with a suitable tail. The renderer removes common insert padding while keeping the selected musical duration. Compare attack positions, not identical waveforms: EQ, saturation and dynamics deliberately change the sound.', 'studio-stem-exported', 'song-export'),
    ],
  },
  {
    id: 'stereo-sample-instrument', title: 'Build an instrument from stereo recordings', group: 'Create',
    intro: 'Keep the left and right sides of a recording together while mapping it across keys and velocity layers.',
    steps: [
      task('Import a stereo recording', 'In Sound design choose Build a sample instrument. Leave Preserve stereo WAV channels on import enabled and add a short stereo WAV. Both channels share the existing recording budget; choose mono explicitly only when that is the sound you want.', 'user-stereo-samples-added', 'design'),
      task('Hear the mapped zone', 'Set the root key and key or velocity range, select the zone and audition it. Use a recording with distinct left and right material to hear that both sides remain independent. Keep any alternate recordings stereo for this exercise.', 'user-stereo-zone-auditioned', 'design'),
      task('Play the complete instrument', 'Apply the sample instrument to the current patch. Play soft and hard notes, then hold and release a note across a loop. A stereo layer shares one playback position while retaining independent channel filtering.', 'user-instrument-applied', 'design'),
      task('Save a portable version', 'Save the project to keep the mapped stereo PCM and zone settings. You can also export the instrument from its editor. Older mono instruments keep their original representation and sound.', 'project-saved', 'projects'),
    ],
  },
  {
    id: 'process-a-drum-pad', title: 'Process one drum pad', group: 'Studio',
    intro: 'Give a custom sample pad a shared effect chain that handles overlapping strikes and keeps its tails.',
    steps: [
      task('Add pad processing', 'Select a Drums track with a custom sample pad, stop Studio playback and open Sample drum rack. Select the pad, open its Channel devices and add an effect. The pad’s gain, tuning, pan and filter still shape each strike before this shared chain.', 'drum-pad-devices-edited', 'session'),
      task('Play the processed pad', 'Audition the pad several times. Its overlapping hits feed one shared processor. A choke cuts the source hit while an added room or delay can finish its tail; the complete pad output still reaches the track’s channel devices and sends.', 'drum-pad-effects-played', 'session'),
      task('Keep the processed kit', 'Save the project. Pad settings remain editable, and freeze or export includes their processing once. Unfreeze before changing the source kit; source changes invalidate its old cache.', 'project-saved', 'projects'),
    ],
  },
  {
    id: 'four-operator-fm', title: 'Build a four-operator FM sound', group: 'Create',
    intro: 'Hear how carrier and modulator routing changes a sound, then give each operator its own articulation.',
    steps: [
      task('Choose a starting voice', 'Open Sound design and choose Four-operator FM for Oscillator A. In Four-operator starting sounds, apply a voice. Play a few notes at a comfortable output level before changing its controls.', 'fm4-voiced', 'design'),
      task('Change the routing', 'In Four-operator FM, change Operator routing. The carrier labels identify operators you hear directly; modulators change another operator’s timbre. Compare the serial stack, paired voices, shared carrier and additive routes.', 'fm4-algorithm', 'design'),
      task('Shape one operator', 'Change a modulator’s Ratio or Level, then its Decay and Sustain. A short modulation envelope gives a bright attack and a softer body. Try Operator 4 feedback gently, listening for additional harmonics.', 'fm4-operator', 'design'),
      task('Keep the instrument', 'Save the project, then reopen it to retain the routing, feedback and all four envelopes. The original two-operator FM remains a separate oscillator choice with its own controls.', 'project-saved', 'projects'),
    ],
  },
  {
    id: 'map-rack-macros', title: 'Control a rack with macros', group: 'Studio',
    intro: 'Map one performance control to several parameters without rewriting their stored base values.',
    steps: [
      task('Prepare a parallel rack', 'Open Mixer → Channel devices → Track effects. Add a Parallel effect rack, then add a Resonant filter and Soft saturation inside one chain. Keep the second chain clear for a dry blend.', 'effect-rack-edited', 'mixer'),
      task('Map a parameter', 'In the rack’s macro controls, choose Configure macro, enter a useful name, choose Parameter to map and select Map parameter. Set At 0% and At 100%; Invert mapping exchanges these endpoints.', 'rack-macro-mapped', 'mixer'),
      task('Perform the macro', 'Move the named macro while playing. Map another descendant parameter to the same macro for a coordinated change. Each parameter has one mapping owner; a direct arrangement lane takes precedence while Arrange plays.', 'rack-macro-edited', 'mixer'),
      task('Record the movement', 'Open Arrangement mixer automation and select the rack’s macro lane. Add points, or arm that lane in Record mixer gestures. Reordering the rack preserves its identity and the automation assignment.', 'effect-parameter-automated', 'arrange'),
    ],
  },
  {
    id: 'rack-macro-variations', title: 'Save and recall rack variations', group: 'Studio',
    intro: 'Keep named snapshots of all eight macro values and recall them as one undoable change.',
    steps: [
      task('Save the first variation', 'In a configured Parallel effect rack, set its macros, enter a Variation name and choose Save macro variation. The snapshot contains all eight macro values; mapping definitions remain part of the rack.', 'rack-variation-saved', 'mixer'),
      task('Recall a different sound', 'Move the macros and save a second named variation. Choose the earlier Saved variation and select Recall variation. Undo Studio edit restores the complete previous set of macro values in one operation.', 'rack-variation-recalled', 'mixer'),
      task('Keep the collection', 'Save the project to retain your mappings and named variations. While arrangement automation is active, its lanes continue to control automated values; stop playback to compare the stored settings alone.', 'project-saved', 'projects'),
    ],
  },
  {
    id: 'persistent-clip-grooves', title: 'Share a groove across clips', group: 'Studio',
    intro: 'Give melodic and drum clips a shared feel while retaining their original note positions.',
    steps: [
      task('Assign a groove', 'Select a populated melodic or drum clip in Studio → Session and open Clip groove. Choose an Assigned groove, or create one from the selected notes. Assign the same groove to another clip to share its timing controls.', 'studio-groove-assigned', 'session'),
      task('Adjust the shared feel', 'Change Groove timing, Groove velocity or Groove quantization. These controls affect every clip assigned to this groove. Global groove amount scales all assignments; randomness uses the saved seed for repeatable playback.', 'studio-groove-adjusted', 'session'),
      task('Compare the source', 'Toggle Enable this clip’s groove and relaunch the clip to compare its original timing. This switch affects only the selected clip. Source notes remain editable; Session updates apply on a fresh launch or scene downbeat.', 'studio-groove-bypassed', 'session'),
      task('Commit one performance', 'Enable the groove again, then choose Commit groove to this clip. Its sounded timing and velocity become the source notes and the assignment is removed. Undo restores the original notes and assignment together.', 'studio-groove-committed', 'session'),
    ],
  },
  {
    id: 'native-independent-chains', title: 'Give tracks different native chains', group: 'Studio',
    intro: 'Use the optional desktop companion to assign separately authorized native effect chains to up to four Studio tracks.',
    steps: [
      task('Assign the desktop chains', 'Open the app through the desktop companion with your effect chains selected there. Stop Studio playback. In Mixer → Live track effects, assign tracks and use Effect chain for each track to choose a different available chain.', 'native-chain-assigned', 'mixer'),
      task('Start the live rack', 'Choose Start live track monitoring, then play the arrangement. Inspect Channel measurements and compare each track’s bypass. The displayed buffering and plug-in latency describe the software path; your interface contributes its own delay.', 'native-rack', 'mixer'),
      task('Keep the assignments', 'Save the project. Reopening retains the chain identities and track controls. The desktop companion must authorize and provide those chains again before live native processing can resume.', 'project-saved', 'projects'),
    ],
  },
  {
    id: 'native-portable-programs', title: 'Keep a native plug-in program', group: 'Studio',
    intro: 'Store a supported vendor program with its parameter settings, then make a portable audio print.',
    steps: [
      task('Adopt the desktop program', 'With Studio and the live rack stopped, open the selected Channel effect in Live track effects. Choose Use current desktop program or enable Keep full native program with project. Unsupported state capture shows a specific error.', 'native-program', 'mixer'),
      task('Save the sound settings', 'Save the project. Programs are bounded to 2 MiB per chain and an 8 MiB aggregate project budget. Reopening can restore that state only with the matching authorized plug-in chain installed on the desktop.', 'project-saved', 'projects'),
      task('Make a portable result', 'In the track’s native print controls, choose Use live channel settings, then render the native insert. Export the processed track as a WAV. The audio print can play on a device without the native plug-in.', 'studio-stem-exported', 'song-export'),
    ],
  },
  {
    id: 'native-parameter-movement', title: 'Automate a native parameter', group: 'Studio',
    intro: 'Write beat-based native parameter points that use the same schedule in live arrangement playback and offline printing.',
    steps: [
      task('Add a parameter lane', 'With the desktop companion connected, open Live track effects and select a configured Channel effect. Open Native parameter automation, choose an exposed parameter and add a point using a beat and normalized value.', 'native-automation', 'mixer'),
      task('Shape the movement', 'Add another point. Hold changes at the specified source frame; Linear interpolates on the native host’s 128-frame control grid. The companion rejects unsupported scheduling instead of pretending to automate the parameter.', 'native-automation', 'mixer'),
      task('Hear the arrangement', 'Start the live rack and play the arrangement across your points, then stop. Stop restores the saved base parameter values and invalidates future events. Session clip launching does not run these arrangement lanes.', 'studio-arrangement-played', 'arrange'),
      task('Keep the lane', 'Save the project. When printing a native insert, copy the live channel settings so the same program, base parameters and automation reach the offline renderer.', 'project-saved', 'projects'),
    ],
  },
  {
    id: 'parallel-effects', title: 'Build a parallel effect rack', group: 'Studio',
    intro: 'Blend a clear signal with a separately processed branch and keep the complete rack with your song.',
    steps: [
      task('Split the processing', 'Open Studio → Mixer → Channel devices → Track effects on a sounding track. Add Parallel effect rack. Rename its two chains Clear and Color; their initial 50% levels add to the original level.', 'effect-rack-edited', 'mixer'),
      task('Color one branch', 'Inside Color, add Soft saturation and change Drive. Leave Clear unprocessed. Compare the branch mute controls and adjust their levels; an effect after the rack receives the sum of both chains.', 'track-effect-edited', 'mixer'),
      task('Keep the complete rack', 'Save the project. Reopen it and check the chain names and nested effects. Device identities remain stable when you reorder the chain, so later automation follows the intended device.', 'project-saved', 'projects'),
    ],
  },
  {
    id: 'stereo-delay', title: 'Give a phrase a timed echo', group: 'Studio',
    intro: 'Set a repeating echo against the song clock and leave room for its decay.',
    steps: [
      task('Set the echo', 'In Mixer → Channel devices → Track effects, add Stereo delay. With tempo sync enabled, change Delay division, then adjust Feedback and Dry/wet. Feedback repeats the echo; Dry/wet controls its blend.', 'delay-effect-edited', 'mixer'),
      task('Hear it in time', 'Play the arrangement and listen to the repeats against the beat. Lower Delay high cut to soften successive echoes. Try a dotted division after hearing a simple quarter-note echo.', 'studio-arrangement-played', 'arrange'),
      task('Print the decay', 'Stop playback and open Export song. Choose One track stem · WAV, select this track and leave an effects tail long enough to hear the repeats fade. Render the WAV.', 'studio-stem-exported', 'song-export'),
    ],
  },
  {
    id: 'stereo-chorus', title: 'Widen a part with chorus', group: 'Studio',
    intro: 'Use a gently moving stereo delay to spread a sustained sound.',
    steps: [
      task('Create movement', 'Add Stereo chorus in a track’s Track effects. Change Chorus rate and Depth, then set a modest Dry/wet blend. Stereo phase changes how differently the two sides move.', 'chorus-effect-edited', 'mixer'),
      task('Compare the result', 'Play the arrangement. Compare the effect’s bypass switch, keeping the track level similar. Strong Depth and Feedback are audible special effects; reduce them for subtle width.', 'studio-arrangement-played', 'arrange'),
      task('Save the setting', 'Save the project to keep the chorus with this track. Its motion follows song time in live playback and offline rendering.', 'project-saved', 'projects'),
    ],
  },
  {
    id: 'algorithmic-room', title: 'Place a sound in a room', group: 'Studio',
    intro: 'Shape the space around a part with pre-delay, diffusion and decay.',
    steps: [
      task('Build the space', 'Add Algorithmic room in Track effects. Begin with a low Dry/wet value. Change Room decay, then Pre-delay and High cut. Pre-delay separates the dry attack from the first reverberant sound.', 'reverb-effect-edited', 'mixer'),
      task('Listen between phrases', 'Play the arrangement and listen during the gaps. Shorten Decay if one phrase obscures the next; change Diffusion to alter the density of the reflections.', 'studio-arrangement-played', 'arrange'),
      task('Keep the tail in the file', 'Export the track stem with an effects tail. For audio on the Timeline, extend Session length beyond the last section to leave the required decay time.', 'studio-stem-exported', 'song-export'),
    ],
  },
  {
    id: 'insert-compression', title: 'Control dynamics with an insert compressor', group: 'Studio',
    intro: 'Reduce peaks without introducing look-ahead delay inside a parallel rack.',
    steps: [
      task('Set the threshold', 'Add Compressor in Track effects. Lower Threshold until louder notes change, then adjust Ratio. Attack lets the transient through before reduction; Release controls recovery.', 'compressor-effect-edited', 'mixer'),
      task('Compare at a similar level', 'Play the arrangement. Use Makeup to compare the processed and bypassed sound at similar loudness. The linked detector applies the same reduction to both stereo channels.', 'studio-arrangement-played', 'arrange'),
      task('Keep the processing', 'Save the project. You can also place this compressor inside a parallel rack and blend its branch with the clear signal.', 'project-saved', 'projects'),
    ],
  },
  {
    id: 'noise-gate', title: 'Close noise between notes', group: 'Studio',
    intro: 'Use a linked stereo gate that opens for the wanted sound and closes smoothly between phrases.',
    steps: [
      task('Find the opening level', 'Add Noise gate in Track effects. Set Threshold between the unwanted noise and the quietest note you want to retain. Hysteresis lowers the closing threshold to avoid rapid reopening.', 'gate-effect-edited', 'mixer'),
      task('Preserve the decay', 'Play the arrangement. Adjust Hold and Release so sustained notes finish naturally. Gate attenuation controls how far the level falls when closed.', 'studio-arrangement-played', 'arrange'),
      task('Keep the gate', 'Save the project. The gate responds to either channel and applies the same gain to both, preserving the stereo image.', 'project-saved', 'projects'),
    ],
  },
  {
    id: 'automate-track-device', title: 'Automate a device with the song', group: 'Studio',
    intro: 'Draw an effect movement that remains attached to the same device when you rearrange its rack.',
    steps: [
      task('Add the device', 'In Mixer → Channel devices → Track effects, add a Resonant filter to a track. Configure its mode before recording automation.', 'track-effect-edited', 'mixer'),
      task('Draw the movement', 'Open Arrangement mixer automation. Select the track, device and Filter frequency lane. Add a point near the beginning and another later with a higher frequency. Choose Hold for an exact change or Linear for a sweep.', 'effect-parameter-automated', 'arrange'),
      task('Record a movement', 'Play Arrange, open Record mixer gestures and start Latch capture. Move the device’s frequency control, finish capture and Apply mixer take. The pass is one undoable edit and preserves automation outside its recorded interval.', 'mix-capture-applied', 'mixer'),
      task('Hear the result', 'Play the arrangement again, including a start inside the movement. Reorder the effect and confirm its lane still controls the same device. Save the project before exporting your mix.', 'studio-arrangement-played', 'arrange'),
    ],
  },
  {
    id: 'timeline-channel-devices', title: 'Process a recorded audio track', group: 'Timeline',
    intro: 'Use the same channel devices on recorded or imported audio and keep the processing editable.',
    steps: [
      task('Shape the audio', 'Select a Timeline audio track and open Session & track settings → Channel devices. Add a filter, compressor, delay or parallel rack. Clip envelopes and pan feed the devices; Track gain follows them.', 'timeline-devices-edited', 'timeline'),
      task('Keep the source and settings', 'Save the project or export a project bundle. The original audio stays unchanged; the track stores its device settings separately.', 'project-saved', 'projects'),
      task('Export the processed audio', 'Return to Timeline and export a WAV. The same graph is used for Timeline playback, the linked Studio mix and WAV export. Extend Session length for any effect tail after the last section.', 'timeline-exported', 'timeline'),
    ],
  },
  {
    id: 'monitor-a-recording', title: 'Monitor an input while recording dry', group: 'Timeline',
    intro: 'Hear a microphone or line input through channel devices while preserving an editable dry recording.',
    steps: [
      task('Enable the listening path', 'Use headphones. In Timeline, choose Microphone / line input and enable the input. Open Input monitoring, choose a mono channel or stereo pair, set a low Monitor level and choose Enable input monitoring.', 'input-monitor-started', 'timeline'),
      task('Compare processed monitoring', 'Stop input monitoring. Choose a Timeline track under Monitor channel devices, then enable it again to hear that track’s effects. The recorder continues to capture the dry input.', 'input-monitor-stopped', 'timeline'),
      task('Keep a dry take', 'Record and finish a short take. Disable monitoring to listen to playback. You can change the saved track’s devices afterward without rerecording the source.', 'timeline-recorded', 'timeline'),
    ],
  },
  {
    id: 'repeat-clip-performance', title: 'Play rhythmic clip repeats', group: 'Studio',
    intro: 'Hold a launch control to repeat a clip on the selected grid, then release without an extra scheduled attack.',
    steps: [
      task('Choose Repeat', 'Select a populated Session clip. In Clip launch & follow actions choose Repeat while held and a launch grid such as ¼ or ½ beat. Immediate launch uses a one-beat repeat interval.', 'clip-repeat-configured', 'session'),
      task('Perform the repeat', 'Hold the clip’s Play button, or focus it and hold Space. Release to stop future repeats; the current pass continues. Repeat retriggers start from the clip beginning.', 'clip-repeat-used', 'session'),
      task('Keep the launch setup', 'Save the project. To turn a performance into an arrangement, arm scene capture and append the completed take.', 'project-saved', 'projects'),
    ],
  },
  {
    id: 'jump-between-clips', title: 'Jump to a chosen clip', group: 'Studio',
    intro: 'Send a follow action to a specific populated slot, including across an empty scene.',
    steps: [
      task('Choose a destination', 'Select a populated clip and enable its follow action. Choose Jump and select a destination on this same track. The A and B choices can have different targets and a weighted probability.', 'clip-jump-configured', 'session'),
      task('Hear the jump', 'Launch the source clip and let its follow interval complete. The destination follows its stable scene identity, so reordering scenes does not change the intended target.', 'clip-jump-used', 'session'),
      task('Keep the route', 'Save the project. Removing the target retires that jump choice; it does not redirect the action to an unrelated clip.', 'project-saved', 'projects'),
    ],
  },
  {
    id: 'scene-follow-performance', title: 'Chain whole scenes', group: 'Studio',
    intro: 'Let a complete scene choose what follows, including a deliberate empty-scene rest.',
    steps: [
      task('Set the scene action', 'In Session select a scene and open Scene follow actions. Choose its interval and action, or set weighted A and B choices. A Jump target can be any existing scene.', 'scene-follow-edited', 'session'),
      task('Launch the whole scene', 'Launch the scene and let its follow interval complete. One decision controls the whole scene; at the same instant it takes precedence over individual clip follow actions.', 'scene-follow-used', 'session'),
      task('Capture the performance', 'Arm scene capture, perform the chain and append the completed take to Arrange. The captured launches preserve what actually happened, including empty-scene rests.', 'scene-capture-applied', 'session'),
    ],
  },
  {
    id: 'group-channel-devices', title: 'Process a group together', group: 'Studio',
    intro: 'Place shared processing before a group fader while keeping each track’s own inserts.',
    steps: [
      task('Shape the group', 'In Mixer routing, assign related tracks to a group. Open Channel devices for that group and add compression, EQ or a parallel effect rack. The group fader follows this processing.', 'group-devices-edited', 'mixer'),
      task('Hear the shared effect', 'Play the arrangement and compare the group’s device bypass. Group ducking retains its detector path after the group fader.', 'studio-arrangement-played', 'arrange'),
      task('Save the routing', 'Save the project to keep the group, its devices and track assignments together. Offline rendering uses the same group graph.', 'project-saved', 'projects'),
    ],
  },
  {
    id: 'return-channel-devices', title: 'Shape an effects return', group: 'Studio',
    intro: 'Process the shared echo or room before its return fader.',
    steps: [
      task('Process the return', 'In Mixer routing, open Channel devices for Echo return or Room return. Add a filter or another effect. This processes the return signal before its level control.', 'return-devices-edited', 'mixer'),
      task('Listen in context', 'Play the arrangement and adjust the track send to feed this return. Compare its device bypass while listening to the dry tracks and return together.', 'studio-arrangement-played', 'arrange'),
      task('Save the return chain', 'Save the project. Group and return device settings remain editable and are included in offline exports.', 'project-saved', 'projects'),
    ],
  },
  {
    id: 'perform-clip-launches',
    title: 'Perform with clip launch controls',
    group: 'Studio',
    intro: 'Choose when a clip starts, how it stops and which part follows it. Try this with the Circuit Bloom demo.',
    steps: [
      task('Set a clip to toggle', 'In Studio → Session, select a populated clip. Open Clip launch & follow actions, choose Toggle on / off and a one-beat launch grid. Trigger restarts on each press; Gate plays while the button or key is held.', 'clip-launch-edited', 'session'),
      task('Play the clip', 'Press the selected clip’s Play button. Press it again to queue its stop. With Gate selected, hold the button or focus it and hold Space. Follow actions can choose another clip in the same uninterrupted group of populated slots.', 'clip-launch-used', 'session'),
      task('Keep the performance settings', 'Open Project and choose Save project. The clip keeps its launch mode, grid, legato and follow settings when you reopen it. Export a project bundle for a portable backup.', 'project-saved', 'projects'),
    ],
  },
  {
    id: 'record-live-mix',
    title: 'Record a live mixer gesture',
    group: 'Studio',
    intro: 'Ride a fader during playback, then keep the movement as editable arrangement automation.',
    steps: [
      task('Start an automation take', 'Load an arranged practice song such as Circuit Bloom and start the arrangement. Open Record mixer gestures, choose a track’s Level lane and Latch mode, then choose Start mixer capture. Latch begins writing that lane when you first move its control.', 'mix-capture-started', 'mixer'),
      task('Keep the fader ride', 'Move the armed track fader while the song plays. Choose Finish mixer capture, then Apply mixer take. Write mode records armed lanes from the start; Latch leaves a lane unchanged until you move it. Discard mixer take abandons the take.', 'mix-capture-applied', 'mixer'),
      task('Hear the recorded movement', 'Play the arrangement again. Listen as the stored fader curve changes the level. In Arrange, open Arrangement mixer automation to edit its points. Undo Studio edit removes the applied take in one operation.', 'studio-arrangement-played', 'arrange'),
    ],
  },
  {
    id: 'shape-track-effects',
    title: 'Build a track effects chain',
    group: 'Studio',
    intro: 'Filter, move and saturate a whole Studio instrument or sample track, then keep the sound in a WAV.',
    steps: [
      task('Add an effect', 'In Studio → Mixer, open a populated track’s Channel devices and its Track effects. Add a Resonant filter and lower its cutoff, or choose Auto pan / tremolo for motion. Add Soft saturation for a driven sound. Move devices earlier or later to change processing order.', 'track-effect-edited', 'mixer'),
      task('Compare during playback', 'Play the arrangement and listen. Reopen the mixer to compare each effect’s bypass or the full channel bypass. Keep the track level comfortable when increasing resonance or drive.', 'studio-arrangement-played', 'arrange'),
      task('Render the processed track', 'Open Export song, choose One track stem · WAV and select your processed track, then render. The exported audio includes its serial effects. Play the finished WAV in the recording window and choose Download WAV.', 'studio-stem-exported', 'song-export'),
    ],
  },
  {
    id: 'reverse-a-take',
    title: 'Reverse part of a recording',
    group: 'Timeline',
    intro: 'Turn a cymbal or piano ending into a swell while keeping your original performance.',
    steps: [
      task('Bring in a short recording', 'In Timeline, import a WAV with a clear attack and a fading tail. Select its track and take. The start and end fields initially cover the whole take.', 'timeline-imported', 'timeline'),
      task('Reverse the tail', 'Set Range start beat and Range end beat inside the take. Open Process selected audio, choose Reverse and press Apply to a copy. The take lanes now hold both versions.', 'take-processed', 'timeline'),
      task('Listen to the result', 'Choose Export timeline WAV and play the file in the recording window. The reversed passage should swell toward its loudest sound. Download WAV saves the audio. Undo timeline edit restores the earlier edit.', 'timeline-exported', 'timeline'),
    ],
  },
  {
    id: 'move-a-passage',
    title: 'Move a chorus between projects',
    group: 'Studio',
    intro: 'Carry a range of instruments and recorded takes to a second song. Practice with a saved copy of your song.',
    steps: [
      task('Choose the chorus', 'Stop playback. In Studio → Arrange → Song time, enter the first and last beats of the chorus and choose Copy time.', 'song-time-copied', 'arrange'),
      task('Pack its sounds', 'Open Exchange a passage between projects and choose Download passage. The file carries the source notes and the recordings they use.', 'passage-exported', 'arrange'),
      task('Open it in the second song', 'In a saved destination song, return to Studio → Arrange → Song time. Choose Open passage file and select the downloaded file. You can also practice in the same song.', 'passage-opened', 'arrange'),
      task('Place the chorus', 'Set Song cursor beat to the insertion point and choose Paste time at cursor. The incoming parts appear on their own tracks. Undo song time edit removes the entire insertion.', 'song-time-pasted', 'arrange'),
    ],
  },
  {
    id: 'draw-mix-movement',
    title: 'Bring an echo into the mix',
    group: 'Studio',
    intro: 'Raise a send through one passage so the echoes grow toward the next downbeat. Try a demo with a repeating part.',
    steps: [
      task('Draw an echo send', 'Stop the song. In Studio → Arrange, open Arrangement mixer automation. Choose the repeating track’s Echo send lane, set the grid to one beat and turn on Draw a continuous gesture. Drag from low to high. With a keyboard, enter a beat and value and choose Add mixer point instead.', 'mixer-envelope-edited', 'arrange'),
      task('Hear the transition', 'Play the arrangement from its beginning. Listen for the dry notes gaining echoes as playback crosses your points. Stop and try a gentler slope or reduce the Echo return level.', 'studio-arrangement-played', 'arrange'),
    ],
  },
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
    intro: 'Generate editable notes, try a scale or a one-key chord, and save the device for later.',
    steps: [
      task('Preview a pattern', 'Below the phrase editor, open MIDI device workshop. Select Lantern Pulse and choose Preview output. Listen to output auditions the notes with your current patch.', 'device-previewed', 'piano-roll'),
      task('Put the notes in a phrase', 'Use a blank practice phrase or choose the input layer you want to change. Choose Apply to phrase. Undo phrase edit restores the previous version. For one-key chords, choose One-key Minor Seventh and enable it under Play a device live. Dorian Drift combines random pitch with a D Dorian scale.', 'device-applied', 'piano-roll'),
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
      task('Listen to a mapped note', 'Set Root key to the pitch you recorded. Choose a Test key and Test velocity within that zone, then Listen to mapped note. Try a different key to hear the recording shift pitch. To hear two sounds together, add a second recording with Add WAVs as new layer and audition their shared key.', 'user-zone-auditioned', 'design'),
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
        'Expand Channel devices on that track. Raise or lower the low shelf a little, or enable Compressor. Use Bypass to compare. If an edit changes insert latency, playback stops to rebuild alignment; restart from Arrange to hear the change. Use Reset devices if you prefer the original sound.',
        'devices-edited',
        'mixer',
      ),
      task(
        'Export the processed track',
        'If a latency change stopped playback, choose Arrange → Play arrangement to hear the processed result. Stop Studio if it is playing, then open Export song and choose One track stem · WAV. Select Stem track, choose an effects tail and Render WAV. The stem includes its track level, pan and effects and begins at the same time as the mix.',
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
  {
    id: 'transfer-recording-collection',
    title: 'Back up a WAV with its collection',
    group: 'Connect & share',
    intro: 'Keep your original audio and its labels together. Have a finished WAV ready in Project → Recordings; you can practice the restore in this browser.',
    steps: [
      task('Give the take a collection', 'Choose Show Recordings. If the shelf is empty, close it and make a short take with Record WAV and Finish WAV. Beside the take choose Collections for, enter a new name such as Practice set and choose Create and add item, or check an unassigned group.', 'recording-tagged', 'recordings'),
      task('Keep a portable copy', 'Choose Done with collections. Beside your tagged take, tap the archive button or Tab to Back up and press Enter. Find the .chromatake file in Downloads. It carries both the WAV and its collection names.', 'recording-backup-requested', 'recordings'),
      task('Restore and verify the take', 'Open Move a recording to another browser and choose Import recording backup. Select the .chromatake file you just saved. Practice here to verify the existing take, or repeat these steps on your other device. Filter by collection to find the WAV.', 'recording-backup-restored', 'recordings'),
    ],
  },
  {
    id: 'shape-a-drum-pad',
    title: 'Pan and filter one drum pad',
    group: 'Studio',
    intro: 'Move a hit to one side and soften its bright attack. Use headphones or stereo speakers and a short WAV, such as a snare or a clap.',
    steps: [
      task('Hear the original sample', 'In Studio → Session, stop playback. Select a Drums track, or choose Drums under New track type and Add track. Open Sample drum rack. Select MIDI key 38, choose Load pad sample and pick your short WAV. Tap pad 38 or Tab to it and press Space.', 'custom-drum-pad-played', 'session'),
      task('Move the hit to one side', 'For that sample, set Pad pan (%) to −65 for left or +65 for right. Press Enter or tap outside the field to apply. Play the pad again and listen to where it sits.', 'drum-pad-panned', 'session'),
      task('Soften the attack', 'Check Enable pad low-pass filter. Set Pad cutoff (Hz) to 900 and press Enter or tap outside the field. The filter reduces frequencies above the cutoff, which can soften the bright edge of a snare.', 'drum-pad-cutoff-edited', 'session'),
      task('Hear the shaped pad', 'Play that same pad again with its pan off center and its filter on. Listen for the softer attack on one side. Afterward, center the pan and switch off the filter whenever you want to compare the original.', 'shaped-drum-pad-played', 'session'),
    ],
  },
];
