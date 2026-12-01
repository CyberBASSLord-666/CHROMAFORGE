import { Sha256 } from '../timeline/digest';

export const NATIVE_PROGRAM_BYTES = 2 * 1024 * 1024;
export const NATIVE_PROJECT_PROGRAM_BYTES = 8 * 1024 * 1024;
export interface NativeProgram {
  format: 'chromaforge-native-program';
  version: 1;
  slots: { id: string; state: string; parameters: Record<string, number> }[];
}

/** Count decoded bytes after parseNativeProgram has validated canonical base64. */
export function nativeProgramBytes(program: NativeProgram): number {
  return program.slots.reduce((bytes, slot) => bytes + slot.state.length / 4 * 3 -
    (slot.state.endsWith('==') ? 2 : slot.state.endsWith('=') ? 1 : 0), 0);
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw Error('Invalid embedded native program.');
  return value as Record<string, unknown>;
}
const hasOnly = (value: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));

export function parseNativeProgram(value: unknown): NativeProgram {
  const p = object(value);
  if (!hasOnly(p, ['format', 'version', 'slots']) || p.format !== 'chromaforge-native-program' ||
      p.version !== 1 || !Array.isArray(p.slots) || p.slots.length < 1 || p.slots.length > 5)
    throw Error('Choose a version 1 native program with one to five slots.');
  let bytes = 0;
  const slots = p.slots.map((raw) => {
    const slot = object(raw);
    if (!hasOnly(slot, ['id', 'state', 'parameters']) || typeof slot.id !== 'string' ||
        !/^[0-9a-f]{64}$/.test(slot.id) || typeof slot.state !== 'string' ||
        slot.state.length > 4 * Math.ceil(NATIVE_PROGRAM_BYTES / 3) ||
        slot.state.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(slot.state))
      throw Error('The native program contains an invalid slot.');
    // Decode only bounded data; no native code is loaded by opening a project.
    const state = atob(slot.state);
    if (btoa(state) !== slot.state) throw Error('Invalid vendor state encoding.');
    bytes += state.length;
    if (bytes > NATIVE_PROGRAM_BYTES)
      throw Error('Embedded native programs support up to 2 MiB of vendor state. Keep a local program and a printed fallback for this device.');
    const parameters = Object.entries(object(slot.parameters));
    if (parameters.length > 512 || parameters.some(([id, v]) => !id || id.length > 256 ||
        typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1))
      throw Error('The native program contains invalid parameter values.');
    return { id: slot.id, state: slot.state, parameters: Object.fromEntries(parameters) as Record<string, number> };
  });
  const result: NativeProgram = { format: 'chromaforge-native-program', version: 1, slots };
  if (new TextEncoder().encode(JSON.stringify(result)).length > 3 * 1024 * 1024)
    throw Error('The embedded native program exceeds its metadata allowance.');
  return result;
}

const fingerprints = new WeakMap<NativeProgram, string>();
export function nativeProgramId(program: NativeProgram): string {
  let value = fingerprints.get(program);
  if (!value) {
    const hash = new Sha256();
    hash.update(new TextEncoder().encode(JSON.stringify(program.slots.map((slot) =>
      [slot.id, slot.state, Object.entries(slot.parameters).sort(([a], [b]) => a.localeCompare(b))]))));
    value = hash.finish();
    fingerprints.set(program, value);
  }
  return value;
}

export function nativeProgramChainId(program: NativeProgram): string {
  if (program.slots.length === 1) return program.slots[0].id;
  const hash = new Sha256();
  hash.update(new TextEncoder().encode(program.slots.map((slot) => slot.id).join('\0')));
  return hash.finish();
}
