import catalog from './recordedCatalog.json' with { type: 'json' };

export interface RecordedZone {
  root: number;
  lowVelocity: number;
  highVelocity: number;
  files: string[];
}

export interface RecordedBank {
  id: string;
  name: string;
  category: string;
  description: string;
  zones: RecordedZone[];
}

export const RECORDED_BANKS: readonly RecordedBank[] = catalog;

export function recordedBankInfo(id?: string): RecordedBank | undefined {
  return RECORDED_BANKS.find((bank) => bank.id === id);
}
