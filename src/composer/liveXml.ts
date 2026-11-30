// Live Set documents are usually gzip-compressed XML. No referenced media or device is opened.
import { SaxesParser } from 'saxes';

import { MAX_LIVE_FILE } from './liveImportLimits';
const MAX_XML = 24 * 1024 * 1024;
const tags = new Set(
  (
    'Ableton LiveSet Tracks MidiTrack AudioTrack GroupTrack ReturnTrack MainTrack MasterTrack Name EffectiveName UserName ' +
    'DeviceChain Devices DrumGroupDevice MainSequencer ClipTimeable ArrangerAutomation Events MidiClip AudioClip Sample ClipSlotList ClipSlot Value ' +
    'Mixer On Speaker Manual Tempo TimeSignature AutomationTarget AutomationEnvelopes Envelopes AutomationEnvelope ' +
    'EnvelopeTarget PointeeId Automation FloatEvent EnumEvent CurrentStart CurrentEnd Loop LoopStart LoopEnd StartRelative ' +
    'LoopOn OutMarker Disabled Notes KeyTracks KeyTrack MidiKey MidiNoteEvent GrooveSettings GrooveId ' +
    'PerNoteEventStore EventLists PerNoteEventList ClipEnvelopeList ClipEnvelope Locators Locator Time TrackGroupId'
  ).split(' '),
);
const attributes = new Set(
  'Id Name Creator MinorVersion Value Time Duration Velocity IsEnabled Probability VelocityDeviation OffVelocity NoteId'.split(
    ' ',
  ),
);
export interface LiveNode {
  tag: string;
  attrs: Record<string, string>;
  children: LiveNode[];
}
export const nodes = (node: LiveNode | undefined, tag: string): LiveNode[] =>
  node?.children.filter((child) => child.tag === tag) ?? [];
export function path(node: LiveNode | undefined, ...tags: string[]): LiveNode | undefined {
  for (const tag of tags) node = node?.children.find((child) => child.tag === tag);
  return node;
}
export const value = (node: LiveNode | undefined, ...tags: string[]) =>
  path(node, ...tags)?.attrs.Value;

export async function readLiveXml(bytes: Uint8Array<ArrayBuffer>): Promise<LiveNode> {
  if (!bytes.length || bytes.length > MAX_LIVE_FILE)
    throw Error('Choose a Live Set or Clip up to 12 MiB.');
  const parser = new SaxesParser();
  const stack: (LiveNode | undefined)[] = [];
  let root: LiveNode | undefined,
    seen = 0,
    retained = 0,
    size = 0;
  parser.on('doctype', () => {
    throw Error('Live XML with a document type or entity declaration cannot be imported.');
  });
  parser.on('opentag', (tag) => {
    if (++seen > 800000 || stack.length >= 96)
      throw Error('This Live file exceeds the XML structure limit.');
    const parent = stack.at(-1);
    if (!stack.length && tag.name !== 'Ableton')
      throw Error('This is not an Ableton Live document.');
    if ((!stack.length || parent) && tags.has(tag.name)) {
      if (++retained > 220000)
        throw Error('This Live file contains too many arrangement elements.');
      const attrs: Record<string, string> = Object.create(null);
      for (const [key, raw] of Object.entries(tag.attributes))
        if (attributes.has(key)) {
          if (raw.length > 2048)
            throw Error('This Live file contains an oversized arrangement value.');
          attrs[key] = raw;
        }
      const node: LiveNode = { tag: tag.name, attrs, children: [] };
      if (parent) parent.children.push(node);
      else root = node;
      stack.push(node);
    } else stack.push(undefined);
  });
  parser.on('closetag', () => {
    stack.pop();
  });
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false });
  const source = new Blob([bytes]).stream();
  const compressed = bytes[0] === 0x1f && bytes[1] === 0x8b;
  if (compressed && typeof DecompressionStream === 'undefined')
    throw Error('This browser cannot open compressed Live files. Use standalone Chrome or Edge.');
  const input = (
    compressed ? source.pipeThrough(new DecompressionStream('gzip')) : source
  ).getReader();
  try {
    for (;;) {
      const part = await input.read();
      if (part.done) break;
      size += part.value.length;
      if (size > MAX_XML)
        throw Error('The expanded Live XML exceeds 24 MiB. Export a smaller Set.');
      parser.write(decoder.decode(part.value, { stream: true }));
    }
    parser.write(decoder.decode()).close();
  } catch (error) {
    await input.cancel().catch(() => {});
    throw Error(
      'Could not read Live Set or Clip. ' +
        (error instanceof Error ? error.message : 'Invalid gzip or XML.'),
    );
  } finally {
    input.releaseLock();
  }
  if (!root) throw Error('The Live document is empty.');
  return root;
}
