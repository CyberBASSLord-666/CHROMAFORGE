import { nativeProgramChainId, nativeProgramId, parseNativeProgram, type NativeProgram } from './program';
import { parseNativeAutomation, type NativeAutomationLane } from './automation';

export interface NativePrint {
  id: string;
  name: string;
  kind: 'effect' | 'instrument';
  parameters: Record<string, number>;
  tail: number;
  program?: NativeProgram;
  automation?: NativeAutomationLane[];
}

/** Changes to a vendor program require a fresh stream; editable controls and lanes do not. */
export function nativeMonitorIdentity(effect: NativePrint): string {
  return effect.id + (effect.program ? ':' + nativeProgramId(effect.program) : '');
}

export const hasExtendedNativeSettings = (effect: NativePrint | undefined) =>
  !!effect && (effect.program !== undefined || !!effect.automation?.length);

export function parseNativePrint(value: unknown): NativePrint {
  if (!value || typeof value !== 'object') throw Error('Invalid native plug-in print.');
  const p = value as NativePrint;
  if (
    typeof p.id !== 'string' ||
    !p.id ||
    p.id.length > 256 ||
    typeof p.name !== 'string' ||
    !p.name.trim() ||
    p.name.length > 256 ||
    (p.kind !== 'instrument' && p.kind !== 'effect') ||
    !Number.isFinite(p.tail) ||
    p.tail < 0 ||
    p.tail > 15 ||
    !p.parameters ||
    typeof p.parameters !== 'object' ||
    Array.isArray(p.parameters)
  )
    throw Error('Invalid native plug-in settings.');
  const entries = Object.entries(p.parameters);
  if (
    entries.length > 512 ||
    entries.some(([key, v]) => !key || key.length > 256 || !Number.isFinite(v) || v < 0 || v > 1)
  )
    throw Error('Invalid native plug-in parameter.');
  const program = p.program === undefined ? undefined : parseNativeProgram(p.program);
  if (program && nativeProgramChainId(program) !== p.id)
    throw Error('This embedded program belongs to a different native chain.');
  const automation = p.automation === undefined ? undefined : parseNativeAutomation(p.automation);
  return {
    id: p.id,
    name: p.name,
    kind: p.kind,
    parameters: Object.fromEntries(entries),
    tail: p.tail,
    ...(program ? { program } : {}),
    ...(automation?.length ? { automation } : {}),
  };
}
