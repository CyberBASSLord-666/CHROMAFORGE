import type { Patch } from './types';

export const FM4_ALGORITHMS = ['stack', 'pairs', 'fan', 'additive'] as const;
export type Fm4Algorithm = (typeof FM4_ALGORITHMS)[number];
export interface Fm4Operator {
  ratio: number;
  level: number;
  attack: number;
  decay: number;
  sustain: number;
  release: number;
}
export interface Fm4Patch {
  algorithm: Fm4Algorithm;
  feedback: number;
  operators: [Fm4Operator, Fm4Operator, Fm4Operator, Fm4Operator];
}
export const FM4_RANGES = {
  ratio: [0.125, 16],
  level: [0, 1],
  attack: [0.001, 10],
  decay: [0.005, 20],
  sustain: [0, 1],
  release: [0.005, 20],
} as const;
export const FM4_ALGORITHM_NAMES: Record<Fm4Algorithm, string> = {
  stack: 'One stack · 4 → 3 → 2 → 1',
  pairs: 'Two pairs · 2 → 1 + 4 → 3',
  fan: 'Three modulators · 2 + 3 + 4 → 1',
  additive: 'Four carriers · 1 + 2 + 3 + 4',
};
export const FM4_CARRIERS: Record<Fm4Algorithm, readonly number[]> = {
  stack: [1], pairs: [1, 3], fan: [1], additive: [1, 2, 3, 4],
};

/** A fresh config for each patch. Absent FM4 state does not alter legacy FM. */
export function defaultFm4(): Fm4Patch {
  return {
    algorithm: 'pairs', feedback: 0,
    operators: [
      { ratio: 1, level: 1, attack: 0.004, decay: 1.1, sustain: 0.42, release: 0.6 },
      { ratio: 2, level: 0.34, attack: 0.003, decay: 0.45, sustain: 0.06, release: 0.28 },
      { ratio: 1, level: 0.6, attack: 0.004, decay: 0.8, sustain: 0.36, release: 0.5 },
      { ratio: 3, level: 0.2, attack: 0.002, decay: 0.24, sustain: 0.03, release: 0.19 },
    ],
  };
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error(`Invalid ${label}.`);
  return value as Record<string, unknown>;
}
function bounded(value: unknown, min: number, max: number, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max)
    throw Error(`${label} must be between ${min} and ${max}.`);
  return value;
}
export function parseFm4(value: unknown): Fm4Patch {
  const p = object(value, 'four-operator FM settings');
  if (Object.keys(p).some((key) => !['algorithm', 'feedback', 'operators'].includes(key)) ||
      !FM4_ALGORITHMS.includes(p.algorithm as Fm4Algorithm) ||
      !Array.isArray(p.operators) || p.operators.length !== 4)
    throw Error('Four-operator FM needs an available algorithm and exactly four operators.');
  const operators = p.operators.map((item, index) => {
    const op = object(item, `FM operator ${index + 1}`);
    if (Object.keys(op).length !== 6 || Object.keys(op).some((key) => !Object.hasOwn(FM4_RANGES, key)))
      throw Error(`FM operator ${index + 1} needs ratio, level, attack, decay, sustain and release.`);
    return Object.fromEntries(Object.entries(FM4_RANGES).map(([key, [min, max]]) =>
      [key, bounded(op[key], min, max, `FM operator ${index + 1} ${key}`)])) as unknown as Fm4Operator;
  }) as Fm4Patch['operators'];
  return { algorithm: p.algorithm as Fm4Algorithm, feedback: bounded(p.feedback, 0, 0.95, 'Operator 4 feedback'), operators };
}
export function patchUsesFm4(patch: Pick<Patch, 'osc1' | 'osc2' | 'fm4'>): boolean {
  return patch.osc1 === 'fm4' || patch.osc2 === 'fm4' || patch.fm4 !== undefined;
}
