import { useEffect, useRef, useState } from 'react';
import { AudioLines, Headphones, Plus, RotateCcw } from 'lucide-react';
import { noteName } from '../editor/sequence';
import { reportLearnAction } from '../learn/model';
import type { Patch } from '../model/types';
import {
  applyUserInstrument,
  importUserSample,
  matchedUserZones,
  USER_LAYER_LIMIT,
  USER_INSTRUMENT_BYTES,
  userSampleBytes,
  usesStereoSampler,
  USER_SAMPLE_LIMIT,
  USER_ZONE_LIMIT,
  type UserInstrument,
  type UserSample,
  type UserZone,
} from '../model/userInstrument';
import { SamplePacks } from './SamplePacks';
import { Dialog } from '../ui/Dialog';
import { download, fileStem } from '../ui/Sessions';
import {
  instrumentFile,
  pruneRecordings,
  readInstrumentFile,
  kilnBellsUrl,
  loadKilnBells,
  zoneFromFilename,
} from './instrumentFiles';
import { SampleCollection } from './SampleCollectionBrowser';
import { replaceMappedSample } from './sampleCollection';
import { SfzExchange } from './SfzExchange';
import { ZonePlayback } from './ZonePlayback';
import './sample-instrument.css';

export type AuditionSampleNote = (patch: Patch, key: number, velocity: number) => Promise<void>;
type Props = {
  patch: Patch;
  apply: (value: Patch) => void;
  audition?: AuditionSampleNote;
  stopAudition?: () => void;
};
const layerNumbers = Array.from({ length: USER_LAYER_LIMIT }, (_, i) => i + 1);
const keys = Array.from({ length: 128 }, (_, key) => (
  <option value={key} key={key}>
    {noteName(key)} · {key}
  </option>
));
function Pitch({
  label,
  value,
  change,
}: {
  label: string;
  value: number;
  change: (n: number) => void;
}) {
  return (
    <label>
      {label}
      <select value={value} onChange={(e) => change(Number(e.target.value))}>
        {keys}
      </select>
    </label>
  );
}
function Velocity({
  label,
  value,
  change,
}: {
  label: string;
  value: number;
  change: (n: number) => void;
}) {
  return (
    <label>
      {label}
      <input
        type="number"
        min={1}
        max={127}
        step={1}
        required
        value={Number.isFinite(value) ? value : ''}
        onChange={(e) => change(e.target.valueAsNumber)}
      />
    </label>
  );
}
const empty = (): UserInstrument => ({ name: 'My sample instrument', samples: [], zones: [] });
const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : 'Please try again.';
const rangeName = (z: UserZone) =>
  noteName(z.lowKey) +
  '–' +
  noteName(z.highKey) +
  ' · velocity ' +
  z.lowVelocity +
  '–' +
  z.highVelocity;

function InstrumentDialog({
  patch,
  apply,
  audition,
  stopAudition,
  close,
}: Props & { close: () => void }) {
  const [bank, setBank] = useState(() => patch.userInstrument ?? empty());
  const applied = useRef(bank),
    history = useRef<UserInstrument[]>([]);
  const [index, select] = useState(0),
    [key, setKey] = useState(60),
    [velocity, setVelocity] = useState(90);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const [discard, setDiscard] = useState(false);
  const [preserveStereo, setPreserveStereo] = useState(true);
  const add = useRef<HTMLInputElement>(null),
    alternate = useRef<HTMLInputElement>(null),
    stack = useRef<HTMLInputElement>(null),
    opener = useRef<HTMLInputElement>(null);
  const alive = useRef(true),
    locked = useRef(false),
    stopper = useRef(stopAudition);
  stopper.current = stopAudition;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      stopper.current?.();
    };
  }, []);
  const dirty = bank !== applied.current;
  const active = Math.min(index, Math.max(0, bank.zones.length - 1)),
    zone = bank.zones[active];
  const matches =
    Number.isInteger(velocity) && velocity >= 1 && velocity <= 127
      ? matchedUserZones(bank, key, velocity)
      : [];
  const freeLayer = layerNumbers.find((n) => !bank.zones.some((z) => (z.layer ?? 1) === n));
  const shadow = zone
    ? bank.zones.findIndex(
        (other, i) =>
          i < active &&
          (other.layer ?? 1) === (zone.layer ?? 1) &&
          other.root === zone.root &&
          other.lowKey <= zone.lowKey &&
          other.highKey >= zone.highKey &&
          other.lowVelocity <= zone.lowVelocity &&
          other.highVelocity >= zone.highVelocity,
      )
    : -1;
  const sourceSamples = new Map(bank.samples.map((sample) => [sample.id, sample]));
  function update(next: UserInstrument) {
    history.current = [...history.current.slice(-11), bank];
    setBank(next);
    setNotice('');
    setError('');
    setDiscard(false);
  }
  function editZone(change: Partial<UserZone>) {
    update({ ...bank, zones: bank.zones.map((z, i) => (i === active ? { ...z, ...change } : z)) });
  }
  function adjustTest(z: UserZone) {
    setKey(Math.max(z.lowKey, Math.min(z.highKey, z.root)));
    setVelocity(Math.round((z.lowVelocity + z.highVelocity) / 2));
  }
  function pickZone(selected: number) {
    select(selected);
    adjustTest(bank.zones[selected]);
  }
  function requestClose() {
    if (dirty) setDiscard(true);
    else close();
  }
  async function run(action: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
    } catch (e) {
      if (alive.current) setError(errorMessage(e));
    } finally {
      locked.current = false;
      if (alive.current) setBusy(false);
    }
  }
  function readWavs(files: File[], asAlternates: boolean, layer = 1) {
    if (!files.length) return;
    void run(async () => {
      if (files.length + bank.samples.length > USER_SAMPLE_LIMIT)
        throw Error('An instrument holds up to ' + USER_SAMPLE_LIMIT + ' recordings.');
      if (!asAlternates && files.length + bank.zones.length > USER_ZONE_LIMIT)
        throw Error('An instrument holds up to ' + USER_ZONE_LIMIT + ' zones.');
      const incoming: UserSample[] = [];
      let bytes = bank.samples.reduce((total, s) => total + userSampleBytes(s), 0);
      for (const file of files) {
        if (!alive.current) return;
        const sample = await importUserSample(file, preserveStereo ? 'preserve' : 'mono');
        bytes += userSampleBytes(sample);
        if (bytes > USER_INSTRUMENT_BYTES)
          throw Error(
            'The recordings exceed 4 MiB of PCM across all channels. Shorten a take or remove a zone.',
          );
        incoming.push(sample);
      }
      if (!alive.current) return;
      let zones;
      if (asAlternates && zone) {
        zones = bank.zones.map((z, i) =>
          i === active ? { ...z, sampleIds: [...z.sampleIds, ...incoming.map((s) => s.id)] } : z,
        );
      } else {
        zones = [...bank.zones, ...incoming.map((sample) => ({ ...zoneFromFilename(sample), ...(layer > 1 ? { layer } : {}) }))];
        select(bank.zones.length);
        adjustTest(zones[bank.zones.length]);
      }
      update({ ...bank, samples: [...bank.samples, ...incoming], zones });
      setNotice(
        asAlternates
          ? 'Alternate takes added. Repeated notes cycle through these recordings.'
          : layer > 1
            ? 'Added layer ' + layer + '. Play a key covered by both layers to hear them together.'
            : 'Recordings added. Check each root key and velocity range, then choose Use instrument.',
      );
      reportLearnAction('user-samples-added');
      if (incoming.some(sample => sample.channels === 2)) reportLearnAction('user-stereo-samples-added');
    });
  }
  function replaceSample(file: File, id: string) {
    void run(async () => {
      const sample = await importUserSample(file, preserveStereo ? 'preserve' : 'mono');
      if (!alive.current) return;
      update(replaceMappedSample(bank, id, sample));
      if (sample.channels === 2) reportLearnAction('user-stereo-samples-added');
      setNotice('Replaced the mapped recording with ' + sample.name + '. Choose Use instrument to apply.');
    });
  }
  function restore(file: File) {
    void run(async () => {
      const restored = await readInstrumentFile(file);
      if (!alive.current) return;
      update(restored);
      select(0);
      adjustTest(restored.zones[0]);
      if (usesStereoSampler(restored)) reportLearnAction('user-stereo-samples-added');
      setNotice('Opened ' + restored.name + '. Choose Use instrument to play it on the keyboard.');
    });
  }
  function openMappedBank(restored: UserInstrument) {
    update(restored);
    const center = restored.zones.reduce(
      (best, z, i) =>
        Math.abs(z.root - 60) < Math.abs(restored.zones[best].root - 60) ? i : best,
      0,
    );
    select(center);
    adjustTest(restored.zones[center]);
    reportLearnAction('user-samples-added');
    if (usesStereoSampler(restored)) reportLearnAction('user-stereo-samples-added');
  }
  function openExample() {
    void run(async () => {
      const restored = await loadKilnBells();
      if (!alive.current) return;
      openMappedBank(restored);
      setNotice('Opened Kiln Bells. Play near middle C softly and firmly to compare the layers.');
    });
  }
  function useInstrument() {
    try {
      const next = applyUserInstrument(patch, bank);
      apply(next);
      applied.current = bank;
      setError('');
      setDiscard(false);
      setNotice(
        'Instrument applied. Close the editor to play it. Save the project to keep this sound.',
      );
      reportLearnAction('user-instrument-applied');
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  function exportInstrument() {
    try {
      download(instrumentFile(bank), fileStem(bank.name) + '.chromainstrument.json');
      setNotice('Instrument download requested. The file includes every recording and zone.');
      setError('');
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  function listen() {
    if (!audition || !matches.length || !Number.isInteger(velocity) || velocity < 1 || velocity > 127)
      return;
    void run(async () => {
      await audition(applyUserInstrument(patch, bank), key, velocity);
      if (alive.current) {
        setNotice('Auditioned ' + noteName(key) + ' at velocity ' + velocity + '.');
        reportLearnAction('user-zone-auditioned');
        // The callback confirms playback began. A layer whose every alternate
        // is stereo guarantees this strike actually selected a stereo source.
        if (matches.some(zone => zone.sampleIds.every(id => sourceSamples.get(id)?.channels === 2)))
          reportLearnAction('user-stereo-zone-auditioned');
      }
    });
  }
  return (
    <Dialog title="Sample instrument editor" onClose={requestClose}>
      <div className="sample-instrument">
        <p>
          Build a playable sound from short recordings. A zone sets which keys and playing
          velocities trigger a recording.
        </p>
        <fieldset disabled={busy} className="si-controls">
          <label>
            Instrument name
            <input
              type="text"
              maxLength={96}
              value={bank.name}
              onChange={(e) => update({ ...bank, name: e.target.value })}
            />
          </label>
          <div className="si-actions">
            <button type="button" onClick={() => add.current?.click()}>
              <Plus size={15} />
              Add WAVs as zones
            </button>
            {zone && (
              <button type="button" onClick={() => stack.current?.click()} disabled={!freeLayer || bank.zones.length >= USER_ZONE_LIMIT}>
                Add WAVs as new layer
              </button>
            )}
            <button type="button" onClick={() => opener.current?.click()}>
              Open instrument file
            </button>
          </div>
          <label className="si-channel-import"><input type="checkbox" checked={preserveStereo}
            onChange={(e) => setPreserveStereo(e.target.checked)} /> Preserve stereo WAV channels on import</label>
          <p>{preserveStereo ? 'Stereo recordings retain their left and right channels. Both channels count toward the audio budget.' : 'New WAV imports and replacements are explicitly mixed to mono. Existing recordings keep their current channel layout.'}</p>
          <input
            hidden
            type="file"
            multiple
            accept=".wav,audio/wav,audio/x-wav"
            aria-label="Zone WAV files"
            ref={add}
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = '';
              readWavs(files, false);
            }}
          />
          <input
            hidden type="file" multiple accept=".wav,audio/wav,audio/x-wav"
            aria-label="Layer WAV files" ref={stack}
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = '';
              if (freeLayer) readWavs(files, false, freeLayer);
            }}
          />
          <input
            hidden
            type="file"
            multiple
            accept=".wav,audio/wav,audio/x-wav"
            aria-label="Alternate take WAV files"
            ref={alternate}
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = '';
              readWavs(files, true);
            }}
          />
          <input
            hidden
            type="file"
            accept=".json,application/json"
            aria-label="Open sample instrument file"
            ref={opener}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) restore(file);
            }}
          />
          <SamplePacks run={run} opened={(restored) => {
            if (!alive.current) return;
            openMappedBank(restored);
            setNotice('Opened ' + restored.name + '. Choose Listen to mapped note to hear it, then Use instrument to play it on the keyboard.');
          }} />
          <div className="si-example">
            <button type="button" onClick={openExample}>
              Open Kiln Bells example
            </button>
            <a href={kilnBellsUrl} download="kiln-bells.chromainstrument.json">
              Download example instrument
            </a>
          </div>
          <SampleCollection bank={bank} zone={zone} add={readWavs} replace={replaceSample} />
          <SfzExchange
            instrument={bank}
            run={run}
            notify={setNotice}
            opened={(restored) => {
              if (!alive.current) return;
              update(restored);
              if (usesStereoSampler(restored)) reportLearnAction('user-stereo-samples-added');
              select(0);
              adjustTest(restored.zones[0]);
              setNotice(
                'Imported ' + restored.name + '. Choose Use instrument to play the SFZ mapping.',
              );
            }}
          />
          <details className="si-guide">
            <summary>How to map your recordings</summary>
            <ol>
              <li>
                Record individual notes. Include a pitch in each filename, such as{' '}
                <b>Bell_C4.wav</b>. C4 is MIDI note 60. An unlabelled recording starts at C4.
              </li>
              <li>
                Use <b>Root key</b> for the pitch you recorded. Set the lowest and highest keys
                where it should play. Within one layer the nearest recorded pitch wins.
              </li>
              <li>
                For dynamics, add a gentle and a firm take as separate zones. Give them velocity
                ranges 1–63 and 64–127. Filenames such as <b>Bell_C4_v1-63.wav</b> set those bounds
                automatically.
              </li>
              <li>
                To hear two recordings at once, choose <b>Add WAVs as new layer</b>. Try a short
                bell on layer 1 and a sustained string on layer 2. Each layer has its own
                key and velocity map. Lower either zone's level to balance them.
              </li>
              <li>
                For variation on repeated notes, select a zone and choose <b>Add alternate takes</b>
                . Use <b>Test key</b> and <b>Listen to mapped note</b> to hear the result.
              </li>
              <li>
                Choose <b>Use instrument</b>, close the editor, and play. Save your project to keep
                the instrument with your song or choose <b>Download instrument</b> to reuse its
                source in another project.
              </li>
            </ol>
            <p>
              Import up to 32 recordings and 64 zones. Stereo WAVs retain their left and right
              channels at the original sample rate. Each recording can use up to 2 MiB of PCM,
              with 4 MiB across the instrument. Stereo uses twice the bytes per frame. Disable
              Preserve stereo WAV channels on import only when you want a mono mix.
            </p>
          </details>
          {zone && (
            <>
              <label>
                Editing zone
                <select value={active} onChange={(e) => pickZone(Number(e.target.value))}>
                  {bank.zones.map((z, i) => (
                    <option key={i} value={i}>
                      {i + 1}. {sourceSamples.get(z.sampleIds[0])?.name} · {rangeName(z)}
                    </option>
                  ))}
                </select>
              </label>
              <div className="si-grid">
                <label>
                  Playback layer
                  <select value={zone.layer ?? 1} onChange={(e) => editZone({ layer: Number(e.target.value) })}>
                    {layerNumbers.map((n) => <option key={n} value={n}>Layer {n}</option>)}
                  </select>
                </label>
                <Pitch label="Root key" value={zone.root} change={(root) => editZone({ root })} />
                <Pitch
                  label="Lowest key"
                  value={zone.lowKey}
                  change={(lowKey) => editZone({ lowKey })}
                />
                <Pitch
                  label="Highest key"
                  value={zone.highKey}
                  change={(highKey) => editZone({ highKey })}
                />
                <Velocity
                  label="Lowest velocity"
                  value={zone.lowVelocity}
                  change={(lowVelocity) => editZone({ lowVelocity })}
                />
                <Velocity
                  label="Highest velocity"
                  value={zone.highVelocity}
                  change={(highVelocity) => editZone({ highVelocity })}
                />
              </div>
              <ZonePlayback
                zone={zone}
                sample={sourceSamples.get(zone.sampleIds[0])!}
                shortestFrames={Math.min(...zone.sampleIds.map((id) => sourceSamples.get(id)!.frames))}
                change={editZone}
              />
              {shadow >= 0 && (
                <p role="status">
                  Zone {shadow + 1} plays first throughout this zone. Give this zone a different key
                  or velocity range, or choose another playback layer to hear both.
                </p>
              )}
              <ul className="si-takes" aria-label="Recordings in this zone">
                {zone.sampleIds.map((id, i) => {
                  const s = sourceSamples.get(id)!;
                  return (
                    <li key={id}>
                      <span>
                        {i + 1}. {s.name} · {(s.frames / s.rate).toFixed(2)} s · {s.channels === 2 ? 'Stereo' : 'Mono'}
                      </span>
                      {zone.sampleIds.length > 1 && (
                        <button
                          type="button"
                          aria-label={'Remove take ' + s.name}
                          onClick={() => {
                            const zones = bank.zones.map((z, n) =>
                              n === active
                                ? { ...z, sampleIds: z.sampleIds.filter((sample) => sample !== id) }
                                : z,
                            );
                            update(pruneRecordings(bank, zones));
                          }}
                        >
                          Remove take
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
              <div className="si-actions">
                <button type="button" onClick={() => alternate.current?.click()}>
                  Add alternate takes
                </button>
                <button
                  type="button"
                  disabled={bank.zones.length >= USER_ZONE_LIMIT}
                  onClick={() => {
                    update({
                      ...bank,
                      zones: [...bank.zones, { ...zone, sampleIds: [...zone.sampleIds] }],
                    });
                    select(bank.zones.length);
                    setNotice(
                      'Copied the zone using the same recordings. Set its new key or velocity range.',
                    );
                  }}
                >
                  Duplicate zone
                </button>
                <button
                  type="button"
                  onClick={() =>
                    update(
                      pruneRecordings(
                        bank,
                        bank.zones.filter((_, i) => i !== active),
                      ),
                    )
                  }
                >
                  Remove zone
                </button>
              </div>
              <fieldset className="si-test">
                <legend>Try the mapping</legend>
                <div className="si-grid">
                  <Pitch label="Test key" value={key} change={setKey} />
                  <Velocity label="Test velocity" value={velocity} change={setVelocity} />
                </div>
                <p aria-live="polite">
                  {matches.length ? matches.map((z) =>
                    'Zone ' + (bank.zones.indexOf(z) + 1) + ' · ' + sourceSamples.get(z.sampleIds[0])?.name +
                    ' · layer ' + (z.layer ?? 1) +
                    (z.sampleIds.length > 1 ? ' · ' + z.sampleIds.length + ' alternating takes' : '')
                  ).join(' + ') : 'No zone plays this key and velocity.'}
                </p>
                {audition && (
                  <button
                    type="button"
                    onClick={listen}
                    disabled={
                      !matches.length || !Number.isInteger(velocity) || velocity < 1 || velocity > 127
                    }
                  >
                    <Headphones size={15} />
                    Listen to mapped note
                  </button>
                )}
              </fieldset>
            </>
          )}
          <div className="si-actions">
            <button type="button" className="si-primary" onClick={useInstrument} disabled={!zone}>
              <AudioLines size={15} />
              Use instrument
            </button>
            <button type="button" onClick={exportInstrument} disabled={!zone}>
              Download instrument
            </button>
            <button
              type="button"
              disabled={!history.current.length}
              onClick={() => {
                setBank(history.current.pop()!);
                setError('');
                setDiscard(false);
                setNotice('Undid the last instrument edit.');
              }}
            >
              <RotateCcw size={14} />
              Undo edit
            </button>
          </div>
        </fieldset>
        {busy && <p role="status">Preparing audio…</p>}
        {error && <p role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        {discard && (
          <div className="si-discard" role="group" aria-label="Unapplied changes">
            <p>Close without applying these instrument edits?</p>
            <div className="si-actions">
              <button type="button" onClick={() => setDiscard(false)}>
                Keep editing
              </button>
              <button type="button" onClick={close}>
                Discard edits and close
              </button>
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
}
export function SampleInstrumentEditor(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="cd-actions si-launch">
        <button type="button" onClick={() => setOpen(true)}>
          <AudioLines size={15} />
          {props.patch.userInstrument ? 'Edit sample instrument' : 'Build a sample instrument'}
        </button>
      </div>
      {open && <InstrumentDialog {...props} close={() => setOpen(false)} />}
    </>
  );
}
