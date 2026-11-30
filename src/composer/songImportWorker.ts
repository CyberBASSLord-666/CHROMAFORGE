import { previewLiveSong } from './liveSongImport';
import { buildStudioSong, previewMidiSong, type SongImportPreview } from './songImport';
import type { SongReaderRequest, SongReaderResponse } from './MidiSongReader';

let source: SongImportPreview | null = null;
self.onmessage = async ({ data }: MessageEvent<SongReaderRequest>) => {
  let reply: SongReaderResponse;
  try {
    if (data.type === 'read') {
      source = null;
      source = data.live
        ? await previewLiveSong(new Uint8Array(data.bytes), data.live === 'alc')
        : previewMidiSong(new Uint8Array(data.bytes));
      const { sources: _sources, ...details } = source;
      reply = { type: 'preview', value: details };
    } else {
      if (!source) throw Error('Choose a MIDI file before importing.');
      reply = {
        type: 'studio',
        value: buildStudioSong(source, data.choices, data.bpm, data.tempoPolicy),
      };
    }
  } catch (error) {
    reply = {
      type: 'error',
      message: error instanceof Error ? error.message : 'Could not import the MIDI file.',
    };
  }
  self.postMessage(reply);
};
