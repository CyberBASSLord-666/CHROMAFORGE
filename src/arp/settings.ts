export const ARP_ORDERS = ['up', 'down', 'up-down', 'played'] as const;
export type ArpSettings = {
  order: (typeof ARP_ORDERS)[number];
  division: '1/8' | '1/16';
  octaves: 1 | 2 | 3;
  gate: number;
};
export const defaultArpSettings = (): ArpSettings => ({
  order: 'up',
  division: '1/16',
  octaves: 1,
  gate: 0.68,
});
export function parseArpSettings(value: unknown): ArpSettings {
  if (typeof value !== 'object' || !value) throw Error('Invalid arpeggiator settings.');
  const a = value as ArpSettings;
  if (
    !ARP_ORDERS.includes(a.order) ||
    !['1/8', '1/16'].includes(a.division) ||
    ![1, 2, 3].includes(a.octaves) ||
    !Number.isFinite(a.gate) ||
    a.gate < 0.1 ||
    a.gate > 0.95
  )
    throw Error('Invalid arpeggiator settings.');
  return { order: a.order, division: a.division, octaves: a.octaves, gate: a.gate };
}
