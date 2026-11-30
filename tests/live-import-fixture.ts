// Original, minimal fixtures for timing and Studio UI tests. No commercial recording or notes.
export function liveFixture(
  slot = false,
  options: {
    version?: string;
    notes?: string;
    loop?: string;
    clipExtra?: string;
    tempo?: string;
  } = {},
) {
  const note = (time: number, duration: number, velocity: number, id: number, enabled = true) =>
    `<MidiNoteEvent Time="${time}" Duration="${duration}" Velocity="${velocity}" NoteId="${id}" IsEnabled="${enabled}"/>`;
  const lane = (pitch: number, contents: string) =>
    `<KeyTrack><Notes>${contents}</Notes><MidiKey Value="${pitch}"/></KeyTrack>`;
  const notes =
    options.notes ??
    lane(60, note(1, 0.5, 72, 1) + note(2, 1, 102, 2) + note(2.5, 0.25, 51, 3, false)) +
      lane(67, note(2.5, 0.25, 85, 4));
  const clip = `<MidiClip Time="3"><CurrentStart Value="3"/><CurrentEnd Value="8"/><Name Value="Paper Waltz"/>
    <Loop>${options.loop ?? '<LoopStart Value="1"/><LoopEnd Value="3"/><StartRelative Value="1"/><LoopOn Value="true"/><OutMarker Value="3"/>'}</Loop>
    <Notes><KeyTracks>${notes}</KeyTracks></Notes>${options.clipExtra ?? ''}</MidiClip>`;
  const sequencer = slot
    ? `<ClipSlotList><ClipSlot><ClipSlot><Value>${clip}</Value></ClipSlot></ClipSlot></ClipSlotList>`
    : `<ClipTimeable><ArrangerAutomation><Events>${clip}</Events></ArrangerAutomation></ClipTimeable>`;
  return `<?xml version="1.0" encoding="UTF-8"?><Ableton MajorVersion="5" MinorVersion="12.0_12117" Creator="Ableton Live ${options.version ?? '12.2'}"><LiveSet>
    <Tracks><MidiTrack Id="5"><Name><EffectiveName Value="Glass &amp; Paper"/></Name><DeviceChain><MainSequencer>${sequencer}</MainSequencer></DeviceChain></MidiTrack></Tracks>
    <MainTrack><DeviceChain><Mixer><Tempo><Manual Value="96"/><AutomationTarget Id="99"/></Tempo><TimeSignature><Manual Value="200"/></TimeSignature></Mixer></DeviceChain>${options.tempo ?? ''}</MainTrack>
    <Locators><Locators><Locator><Time Value="3"/><Name Value="Entry"/></Locator></Locators></Locators></LiveSet></Ableton>`;
}
