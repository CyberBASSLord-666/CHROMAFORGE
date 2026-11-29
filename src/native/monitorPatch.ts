import { parseNativePrint, type NativePrint } from './print';
export interface MonitorPatch {
  effect: NativePrint;
  bypass?: true;
}
export function parseMonitorPatch(value: unknown): MonitorPatch {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw Error('Invalid native monitoring setup.');
  const p = value as Partial<MonitorPatch>;
  const effect = parseNativePrint(p.effect);
  if (effect.kind !== 'effect' || (p.bypass !== undefined && p.bypass !== true))
    throw Error('Choose an effect for track monitoring.');
  return { effect, ...(p.bypass ? { bypass: true as const } : {}) };
}
