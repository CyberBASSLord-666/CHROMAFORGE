import type { SongImportPreview, SongPartChoice } from './songImport';
import type { StudioState } from '../studio/model';

export type SongPreviewDetails = Omit<SongImportPreview, 'sources'>;
type BuiltSong = { studio: StudioState; warnings: string[] };
export type SongReaderRequest =
  | { type: 'read'; bytes: ArrayBuffer; live?: 'als' | 'alc' }
  | { type: 'build'; choices: SongPartChoice[]; bpm: number; tempoPolicy: 'source' | 'project' };
export type SongReaderResponse =
  | { type: 'preview'; value: SongPreviewDetails }
  | { type: 'studio'; value: BuiltSong }
  | { type: 'error'; message: string };

/** One worker owns the parsed source from the file picker through confirmation. */
export class MidiSongReader {
  private worker: Worker | null;
  private pending: {
    resolve: (reply: SongReaderResponse) => void;
    reject: (error: Error) => void;
  } | null = null;

  constructor() {
    this.worker = new Worker(new URL('./songImportWorker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = ({ data }: MessageEvent<SongReaderResponse>) => {
      const request = this.pending;
      this.pending = null;
      if (data.type === 'error') request?.reject(new Error(data.message));
      else request?.resolve(data);
    };
    this.worker.onerror = () =>
      this.close(
        new Error(
          'Could not start the MIDI importer. Reopen the instrument in its own browser tab and try again.',
        ),
      );
    this.worker.onmessageerror = () =>
      this.close(new Error('Could not read the import result. Choose the MIDI file again.'));
  }
  private request(message: SongReaderRequest): Promise<SongReaderResponse> {
    return new Promise((resolve, reject) => {
      if (!this.worker || this.pending) throw Error('The MIDI importer is unavailable or busy.');
      this.pending = { resolve, reject };
      try {
        this.worker.postMessage(message, message.type === 'read' ? [message.bytes] : []);
      } catch (error) {
        this.pending = null;
        reject(error);
      }
    });
  }
  async read(bytes: ArrayBuffer, live?: 'als' | 'alc'): Promise<SongPreviewDetails> {
    const reply = await this.request({ type: 'read', bytes, live });
    if (reply.type !== 'preview') throw Error('Could not prepare a MIDI preview.');
    return reply.value;
  }
  async build(
    choices: SongPartChoice[],
    bpm: number,
    tempoPolicy: 'source' | 'project' = 'source',
  ): Promise<BuiltSong> {
    const reply = await this.request({ type: 'build', choices, bpm, tempoPolicy });
    if (reply.type !== 'studio') throw Error('Could not build the MIDI arrangement.');
    return reply.value;
  }
  close(error: Error = new DOMException('Import cancelled.', 'AbortError')) {
    this.worker?.terminate();
    this.worker = null;
    this.pending?.reject(error);
    this.pending = null;
  }
}
