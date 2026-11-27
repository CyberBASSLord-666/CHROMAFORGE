import { choice, CONTROL_TARGETS, record, type ControlTarget } from './types';

import { parseComputerKeymap, type ComputerKeymap } from './keymap';

export interface KeyboardSettings {
  keymap?: ComputerKeymap;
  velocity: number;
  velocityMode: 'expressive' | 'fixed';
  octave: number;
  padRoot: number;
  padScale: 'major' | 'minor';
  layout: 'keys' | 'pads';
  faders: ControlTarget[];
}

export function defaultControllerSettings(): KeyboardSettings {
  return {
    velocity: 104,
    velocityMode: 'expressive',
    octave: 0,
    padRoot: 0,
    padScale: 'major',
    layout: 'keys',
    faders: ['cutoff', 'resonance', 'mix', 'sub', 'drive', 'chorus', 'delay', 'reverb'],
  };
}

function integer(value: unknown, min: number, max: number, label: string) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new Error('Invalid controller ' + label);
  }
  return value;
}

/** Restore configuration only. A saved project always opens with its virtual controls released. */
export function parseControllerSettings(input: unknown): KeyboardSettings {
  const p = record(input);
  if (!Array.isArray(p.faders) || p.faders.length !== 8) {
    throw new Error('Expected eight controller fader assignments');
  }
  return {
    ...(p.keymap === undefined ? {} : { keymap: parseComputerKeymap(p.keymap) }),
    velocity: integer(p.velocity, 1, 127, 'velocity'),
    velocityMode: choice(p.velocityMode, ['expressive', 'fixed'], 'velocity mode'),
    octave: integer(p.octave, -3, 3, 'octave'),
    padRoot: integer(p.padRoot, 0, 11, 'pad root'),
    padScale: choice(p.padScale, ['major', 'minor'], 'pad scale'),
    layout: choice(p.layout, ['keys', 'pads'], 'controller layout'),
    faders: Array.from(p.faders, (target) => choice(target, CONTROL_TARGETS, 'fader target')),
  };
}
