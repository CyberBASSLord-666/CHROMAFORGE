import { nativeMonitorIdentity, type NativePrint } from '../native/print';
import { freezeCurrent, freezeReason } from './freeze';
import type { StudioState, StudioTrack } from './model';

type PrintState = 'live-only' | 'different-print' | 'stale-print' | 'bypassed-print';
interface ExportEffect {
  track: StudioTrack;
  state: PrintState;
  printReason: string;
}

function sameEffect(a: NativePrint, b: NativePrint) {
  const values = Object.entries(a.parameters);
  return nativeMonitorIdentity(a) === nativeMonitorIdentity(b) &&
    a.kind === b.kind && a.tail === b.tail &&
    JSON.stringify(a.automation ?? []) === JSON.stringify(b.automation ?? []) &&
    values.length === Object.keys(b.parameters).length &&
    values.every(([id, value]) => b.parameters[id] === value);
}

export function nativeExportEffects(studio: StudioState, bpm: number, tracks: StudioTrack[]): ExportEffect[] {
  const result: ExportEffect[] = [];
  for (const track of tracks) {
    const monitor = track.nativeMonitor;
    if (!monitor || monitor.bypass || track.midiOut) continue;
    const print = track.frozen?.nativeInsert;
    let state: PrintState = 'live-only';
    if (print) {
      if (!freezeCurrent(studio, track, bpm)) state = 'stale-print';
      else if (print.bypass) state = 'bypassed-print';
      else if (!sameEffect(monitor.effect, print.plugin)) state = 'different-print';
      else continue;
    }
    result.push({track, state, printReason: freezeReason(studio, track, bpm, true)});
  }
  return result;
}
