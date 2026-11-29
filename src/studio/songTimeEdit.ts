export interface SongTimeEdit {
  kind: 'insert' | 'delete' | 'duplicate';
  /** Zero-based beats on the shared song ruler. The end is exclusive. */
  start: number;
  end: number;
}
