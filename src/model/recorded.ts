import type { UserInstrument, UserZone } from './userInstrument';
import catalog from './recordedCatalog.json' with { type: 'json' };
import studioRoomKit from './studioRoomKit.json' with { type: 'json' };
import pitchedBanks from './pitchedRecordedBanks.json' with { type: 'json' };

export interface RecordedZone extends Pick<UserZone,
  'start' | 'end' | 'gainDb' | 'loop' | 'layer' | 'loopStart' | 'loopEnd' | 'loopMode'
> {
  root: number;
  lowVelocity: number;
  highVelocity: number;
  lowKey?: number;
  highKey?: number;
  files: string[];
}

export interface RecordedBank {
  id: string;
  name: string;
  category: string;
  /** Output trim calibrated for this microphone sample set. */
  trimDb?: number;
  description: string;
  zones: RecordedZone[];
}

export const RECORDED_BANKS: readonly RecordedBank[] = [...catalog, ...pitchedBanks, studioRoomKit];

const customInfo = new WeakMap<UserInstrument, RecordedBank>();
export function recordedBankInfo(id?: string, custom?: UserInstrument): RecordedBank | undefined {
  if (id && custom) {
    const known = customInfo.get(custom);
    if (known?.id === id) return known;
    const info = {
      id,
      name: custom.name,
      category: 'User',
      description: 'A playable instrument built from your own recordings.',
      zones: custom.zones.map(({ sampleIds, ...zone }) => ({ ...zone, files: sampleIds })),
    };
    if (Object.isFrozen(custom)) customInfo.set(custom, info);
    return info;
  }
  return RECORDED_BANKS.find((bank) => bank.id === id);
}
