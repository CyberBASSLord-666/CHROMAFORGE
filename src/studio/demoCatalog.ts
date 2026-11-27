import catalog from './demoCatalog.json' with { type: 'json' };

export interface DemoSong {
  id: string;
  title: string;
  style: string;
  description: string;
  focus: string;
  seconds: number;
  trackCount: number;
  sections: readonly string[];
  sectionBeats: readonly number[];
}
export const demoSongs: readonly DemoSong[] = catalog;
export const demoSongUrl = (song: DemoSong) =>
  (import.meta.env?.BASE_URL ?? './') + 'examples/' + song.id + '.mid';
