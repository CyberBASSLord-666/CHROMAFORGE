import { usesMpe, mpeTracks } from './mpeFile';
import { rulesForLayer, variedEvent, phraseHasVariableNotes } from './noteVariation';
import type { PerformanceEvent } from '../model/types';
import { parsePhrase, type Phrase } from './phrase';

import {
  PPQ,
  EXPORT_CC,
  ascii,
  tickAt,
  Track,
  type PartEvent,
  type Part,
  splitUnisons,
  writeMessage,
  trackName,
  partName,
  finishMidi,
  conductorTrack,
  setBendRange,
  writeLane,
} from './smf';
export { PPQ, EXPORT_CC } from './smf';

/** SMF 1, one pass in 4/4. Mark the nominal wrap, then let long notes/pedals
 * finish. Instrument-wide automation gets its own routable track on channel
 * 16, port 0. Each expressive stem uses a unique port/channel pair. */
export function encodeMidiFile(input: Phrase, bendRange = 2): Uint8Array<ArrayBuffer> {
  const phrase = parsePhrase(input);
  const parts: Part[] = [],
    automation: PartEvent[] = [];
  const wrap = phrase.bars * 4 * PPQ;
  let end = wrap;
  phrase.layers.forEach((layer, layerIndex) => {
    const sources = new Map<string, Part>();
    const rules = rulesForLayer(layer);
    for (const row of layer.events) {
      const event = variedEvent(row.event, rules?.get(row), 0);
      if (!event) continue;
      const beat = row.beat;
      const item: PartEvent = { tick: tickAt(beat), order: 0, event };
      end = Math.max(end, item.tick);
      if (event.type === 'automation') {
        automation.push(item);
        continue;
      }
      let part = sources.get(event.source);
      if (!part) {
        part = {
          source: event.source,
          layer: layerIndex + 1,
          lanes: [[]],
          events: [],
          expression: [],
        };
        parts.push(part);
        sources.set(event.source, part);
      }
      part.events.push(item);
    }
  });
  if (!parts.length && !automation.length && !phraseHasVariableNotes(phrase))
    throw new Error('Record a phrase before exporting MIDI.');
  for (const part of parts) {
    if (!usesMpe(part.events)) splitUnisons(part);
    end = Math.max(end, part.events.at(-1)!.tick);
  }
  const conductor = conductorTrack('CHROMAFORGE', phrase.bpm);
  conductor.meta(0, 6, ascii('Loop start'));
  conductor.meta(wrap, 6, ascii('Loop end'));
  const chunks = [conductor.finish(end)];
  if (automation.length) {
    const track = new Track();
    trackName(track, 'CHROMAFORGE automation', 0);
    const targets = new Set(
      automation.map(
        (item) => (item.event as Extract<PerformanceEvent, { type: 'automation' }>).target,
      ),
    );
    track.meta(0, 1, ascii([...targets].map((t) => 'CC' + EXPORT_CC[t] + '=' + t).join(', ')));
    for (const item of automation.sort((a, b) => a.tick - b.tick)) writeMessage(track, item, 15);
    chunks.push(track.finish(end));
  }

  // Skip GM percussion channel 10 and reserve channel 16 for global controls.
  const melodicChannels = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14];
  let laneIndex = 0,
    fileSize = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  for (const part of parts) {
    if (usesMpe(part.events)) {
      const port = Math.max(automation.length ? 1 : 0, Math.ceil(laneIndex/melodicChannels.length));
      const tracks = mpeTracks(part.events,port,'Layer '+part.layer+' - '+partName(part.source),bendRange);
      laneIndex = (port + tracks.length) * melodicChannels.length;
      for(const t of tracks) {
        const chunk=t.finish(end);
        fileSize += chunk.length;
        if(fileSize > 16*1024*1024) throw Error('The expanded MIDI performance exceeds 16 MiB.');
        chunks.push(chunk);
      }
      continue;
    }
    const bends = part.events.some(({ event }) => event.type === 'bend');
    for (let lane = 0; lane < part.lanes.length; lane++) {
      const port = Math.floor(laneIndex / melodicChannels.length);
      if (port > 127) throw new Error('This phrase exceeds 128 independent MIDI ports.');
      const channel = melodicChannels[laneIndex++ % melodicChannels.length];
      const track = new Track();
      trackName(
        track,
        'Layer ' +
          part.layer +
          ' - ' +
          partName(part.source) +
          (lane ? ' - unison ' + (lane + 1) : ''),
        port,
      );
      if (bends) setBendRange(track, channel, bendRange);
      writeLane(track, channel, part.lanes[lane], part.expression);
      const chunk = track.finish(end);
      fileSize += chunk.length;
      if (fileSize > 16 * 1024 * 1024)
        throw new Error('The expanded MIDI performance exceeds 16 MiB.');
      chunks.push(chunk);
    }
  }
  return finishMidi(chunks);
}
