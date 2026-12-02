import { test, expect, type Page } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { makeProject, FACTORY_PRESETS, defaultControllerSettings } from '../src/model';
import { emptyStudio, newTrack } from '../src/studio/model';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { installSimulatedInput } from './sim-midi-input';
import { dismissWavReceipt } from './wav-receipt';

function fixture() {
  const phrase = emptyPhrase();
  phrase.bars = 1;
  phrase.layers = [
    {
      id: 'hits',
      events: [
        { beat: 0, event: { source: 'hit', type: 'noteOn', id: 'a', note: 64, velocity: 0.85 } },
        { beat: 0.08, event: { source: 'hit', type: 'noteOff', id: 'a', note: 64 } },
      ],
    },
  ];
  const patch = {
    ...FACTORY_PRESETS[0],
    osc1: 'sine' as const,
    mix: 0,
    sub: 0,
    noise: 0,
    drive: 0,
    chorus: 0,
    delay: 0,
    reverb: 0,
    attack: 0.003,
    release: 0.012,
    volume: 0.75,
  };
  const studio = emptyStudio();
  const track = newTrack('synth', 'Pulse', patch);
  studio.scenes[0].bars = 1;
  track.clips['scene-1'] = { kind: 'synth', phrase };
  studio.tracks = [track];
  studio.arrangement = [{ id: 'loop', sceneId: 'scene-1', repeats: 1 }];
  return makeProject(
    'Wet signal',
    patch,
    emptyPhrase(),
    defaultMidiSettings(),
    defaultControllerSettings(),
    studio,
  );
}
async function downloadMaster(page: Page) {
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Render WAV', exact: true }).click(),
  ]);
  const b = await readFile((await file.path())!);
  await dismissWavReceipt(page, file.suggestedFilename());
  expect(b.toString('ascii', 0, 4)).toBe('RIFF');
  const rate = b.readUInt32LE(24);
  return (from: number, to: number) => {
    let peak = 0;
    for (let frame = Math.floor(from * rate); frame < Math.floor(to * rate); frame++) {
      const at = 44 + frame * 4;
      peak = Math.max(peak, Math.abs(b.readInt16LE(at)), Math.abs(b.readInt16LE(at + 2)));
    }
    return peak;
  };
}
test('shared sends produce a timed echo and a room tail, group mute silences the whole routed track', async ({
  page,
}) => {
  await page.addInitScript((p) => {
    localStorage.setItem('chromaforge.last-session', 'sends');
    localStorage.setItem(
      'chromaforge.session.v1.sends',
      JSON.stringify({ time: Date.now(), project: p }),
    );
  }, fixture());
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  await page.getByRole('button', { name: 'Mixer', exact: true }).click();
  await page.locator('.studio-buses > summary').click();
  await page.getByRole('button', { name: 'Add group', exact: true }).click();
  await page.locator('.track-sends summary').click();
  await page.getByLabel('Output group for Pulse').selectOption({ label: 'Group 1' });
  await page.locator('.studio-exports summary').click();
  await page.getByLabel('Effects tail').selectOption('0');
  const dry = await downloadMaster(page);
  expect(dry(0, 0.12)).toBeGreaterThan(350);
  expect(dry(0.36, 0.46)).toBeLessThan(10);
  await page.getByLabel('Crossfader side for Pulse').selectOption('A');
  const center = await downloadMaster(page);
  expect(center(0, 0.12) / dry(0, 0.12)).toBeCloseTo(Math.SQRT1_2, 1);
  await page.getByRole('slider', { name: 'Performance crossfader' }).focus();
  await page.keyboard.press('End');
  expect((await downloadMaster(page))(0, 1.8)).toBe(0);
  await page.getByLabel('Crossfader side for Pulse').selectOption('B');
  expect((await downloadMaster(page))(0, 0.12)).toBe(dry(0, 0.12));
  await page.getByRole('slider', { name: 'Echo send on Pulse' }).focus();
  await page.keyboard.press('End');
  const echo = await downloadMaster(page);
  expect(echo(0.37, 0.46)).toBeGreaterThan(250);
  expect(echo(0.17, 0.24)).toBeLessThan(12);
  await page.getByRole('slider', { name: 'Room send on Pulse' }).focus();
  await page.keyboard.press('End');
  const room = await downloadMaster(page);
  expect(room(0.13, 0.24)).toBeGreaterThan(45);
  await page.getByRole('button', { name: 'Mute group Group 1' }).click();
  const muted = await downloadMaster(page);
  expect(muted(0, 1.8)).toBe(0);
});
interface StartupTestWindow extends Window {
  finishInstrumentDownload?: (fail?: boolean) => void;
}

// A slow first module request keeps the real synth graph unbuilt until the
// test releases it. The worklet, audio clock and keyboard all remain native.
async function gateInstrumentDownload(page: Page) {
  await page.addInitScript(() => {
    const addModule = Worklet.prototype.addModule;
    Worklet.prototype.addModule = async function (url, options) {
      if (String(url).includes('instrument')) {
        await new Promise<void>((resolve, reject) => {
          const target = window as StartupTestWindow;
          target.finishInstrumentDownload = (fail) => {
            delete target.finishInstrumentDownload;
            if (fail) reject(new Error('Test instrument download interrupted'));
            else resolve();
          };
        });
      }
      return addModule.call(this, url, options);
    };
  });
}
async function beginColdStart(page: Page) {
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await page.waitForFunction(() => !!(window as StartupTestWindow).finishInstrumentDownload);
}
async function finishColdStart(page: Page, fail = false) {
  await page.evaluate(
    (fail) => (window as StartupTestWindow).finishInstrumentDownload!(fail),
    fail,
  );
  await expect(
    page.getByRole('button', { name: fail ? 'Start audio' : 'Audio on', exact: true }),
  ).toBeVisible();
}

interface ColdNoteStamp {
  wallMs: number;
  contextSeconds?: number;
  contextState?: string;
}
interface ColdNoteVoice {
  source: string;
  id: string;
  note: number;
  level: number;
}
interface ColdNoteProbe {
  sent: ({ type: string; id: string; note: number; at: number } & ColdNoteStamp)[];
  soundingAt?: number;
  silentAt?: number;
  lastFrame: number;
  masterPeak: number;
  consumedRelease: boolean;
  sampleRate?: number;
  keys: (ColdNoteStamp & { type: string; key: string; code: string; repeat: boolean; trusted: boolean; target: string })[];
  states: (ColdNoteStamp & { type: string; hidden: boolean; focused: boolean })[];
  messages: (ColdNoteStamp & { type: string; source?: string; id?: string; note?: number; at: number; value?: number; release?: number })[];
  frames: (ColdNoteStamp & { time: number; voices: ColdNoteVoice[] })[];
}
type ColdNoteWindow = Window & { coldNote: ColdNoteProbe; coldNoteClock: () => ColdNoteStamp };

async function observeColdNote(page: Page, detailed = false) {
  await page.addInitScript((detailed) => {
    const probe: ColdNoteProbe = { sent: [], lastFrame: 0, masterPeak: 0, consumedRelease: false,
      keys: [], states: [], messages: [], frames: [] };
    let context: BaseAudioContext | undefined;
    const stamp = (): ColdNoteStamp => ({ wallMs: performance.now(), contextSeconds: context?.currentTime,
      contextState: context?.state });
    const target = window as ColdNoteWindow;
    target.coldNote = probe;
    target.coldNoteClock = stamp;
    if (detailed) {
      const key = (event: KeyboardEvent) => {
        const element = event.target instanceof Element ? event.target : undefined;
        probe.keys.push({ ...stamp(), type: event.type, key: event.key, code: event.code,
          repeat: event.repeat, trusted: event.isTrusted,
          target: element ? [element.tagName, element.id, element.getAttribute('aria-label') ?? ''].join(' ') : '' });
        if (probe.keys.length > 128) probe.keys.shift();
      };
      // Capture before application handlers so a missing native keyup can be
      // distinguished from an event that reached the page but was not dispatched.
      window.addEventListener('keydown', key, true);
      window.addEventListener('keyup', key, true);
      const state = (event: Event) => {
        probe.states.push({ ...stamp(), type: event.type, hidden: document.hidden, focused: document.hasFocus() });
        if (probe.states.length > 64) probe.states.shift();
      };
      window.addEventListener('blur', state, true);
      window.addEventListener('focus', state, true);
      document.addEventListener('visibilitychange', state);
    }
    window.AudioWorkletNode = new Proxy(AudioWorkletNode, {
      construct(WorkletNode, args) {
        const node = Reflect.construct(WorkletNode, args) as AudioWorkletNode;
        if (args[1] === 'chromaforge-instrument') {
          context = node.context;
          probe.sampleRate = context.sampleRate;
          if (detailed) context.addEventListener('statechange', () => {
            probe.states.push({ ...stamp(), type: 'audio-statechange', hidden: document.hidden, focused: document.hasFocus() });
            if (probe.states.length > 64) probe.states.shift();
          });
          node.port.postMessage = new Proxy(node.port.postMessage, {
            apply(send, port, args) {
              const { event, at } = args[0];
              if (detailed && event) {
                probe.messages.push({ ...stamp(), type: event.type, source: event.source, id: event.id,
                  note: event.note, at, value: event.value, release: event.values?.release });
                if (probe.messages.length > 128) probe.messages.shift();
              }
              if (event?.source === 'keys' && (event.type === 'noteOn' || event.type === 'noteOff')) {
                probe.sent.push({ ...stamp(), type: event.type, id: event.id, note: event.note, at });
              }
              return Reflect.apply(send, port, args);
            },
          });
          node.port.addEventListener('message', ({ data }) => {
            if (!Array.isArray(data.voices)) return;
            probe.lastFrame = data.time;
            if (detailed) {
              probe.frames.push({ ...stamp(), time: data.time, voices: data.voices.map(
                ({ source, id, note, level }: ColdNoteVoice) => ({ source, id, note, level })) });
              if (probe.frames.length > 512) probe.frames.shift();
            }
            if (data.voices.some((v: { source: string }) => v.source === 'keys')) {
              probe.soundingAt ??= data.time;
            } else if (probe.soundingAt !== undefined) {
              probe.silentAt ??= data.time;
            }
          });
          node.port.start();
        } else if (args[1] === 'chromaforge-capture') {
          node.port.addEventListener('message', ({ data }) => {
            if (data.type === 'meter') probe.masterPeak = Math.max(probe.masterPeak, data.peak);
          });
          node.port.start();
        }
        return node;
      },
    });
  }, detailed);
}

test('a held key survives cold audio startup while released taps stay silent', async ({ page }, info) => {
  await observeColdNote(page);
  await gateInstrumentDownload(page);
  await page.goto('./?workspace=legacy');
  await beginColdStart(page);
  await page.getByLabel('Field view').selectOption('pitch-map');
  await page.locator('.cf-field-surface').focus();
  // A retrigger starts exactly one voice. Releasing S before startup starts none.
  await page.keyboard.press('a');
  await page.keyboard.down('a');
  await page.keyboard.press('s');
  await finishColdStart(page);
  await expect(page.locator('.cf-field-notes')).toHaveText('C3');
  await expect(page.getByTestId('synth-voice-count')).toHaveText('1 voice');
  // A widget that owns the new focus can handle keyup. The instrument still owns the key already held.
  await page.getByLabel('Field view').evaluate((select) => {
    (select as HTMLElement).focus();
    select.addEventListener('keyup', (event) => {
      (window as ColdNoteWindow).coldNote.consumedRelease = true;
      event.stopPropagation();
    }, { once: true });
  });
  await page.keyboard.up('a');
  const releaseLimit = FACTORY_PRESETS[0].release + 0.35;
  try {
    // Measure release in actual worklet time. A missed note-off or a stuck voice fails even when the page is busy.
    await page.waitForFunction((limit) => {
      const p = (window as ColdNoteWindow).coldNote;
      if (!p.consumedRelease) return false;
      const off = p.sent.find((e) => e.type === 'noteOff');
      return !off || p.silentAt !== undefined || p.lastFrame > off.at + limit;
    }, releaseLimit, { timeout: 15_000 });
    const p = await page.evaluate(() => (window as ColdNoteWindow).coldNote);
    expect(p.sent.map((e) => [e.type, e.note])).toEqual([['noteOn', 48], ['noteOff', 48]]);
    expect(p.sent[1].id).toBe(p.sent[0].id);
    expect(p.masterPeak).toBeGreaterThan(0.001);
    expect(p.soundingAt).toBeDefined();
    expect(p.silentAt).toBeDefined();
    expect(p.silentAt! - p.sent[1].at).toBeGreaterThan(0);
    expect(p.silentAt! - p.sent[1].at).toBeLessThanOrEqual(releaseLimit);
    await expect(page.getByTestId('synth-voice-count')).toHaveText('0 voices');
  } finally {
    const result = await page.evaluate(() => (window as ColdNoteWindow).coldNote);
    await info.attach('cold-key-audio-clock', { body: JSON.stringify(result), contentType: 'application/json' });
  }
});

test('MIDI and pointer holds survive cold audio startup and release independently', async ({
  page,
}) => {
  await gateInstrumentDownload(page);
  await installSimulatedInput(page);
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Connect MIDI' }).click();
  await expect(page.getByLabel('Input device')).toHaveValue('test:keyboard');
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await beginColdStart(page);
  await page.evaluate(() => {
    const { message } = window.chromaforgeTestMidi;
    message([0x90, 67, 112]);
    message([0x90, 70, 96]);
    message([0x80, 70, 0]);
  });
  const key = page.getByRole('button', { name: 'Play D3', exact: true });
  await key.scrollIntoViewIfNeeded();
  const box = (await key.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.85);
  await page.mouse.down();
  await finishColdStart(page);
  const voices = page.getByTestId('synth-voice-count');
  await expect(voices).toHaveText('2 voices');
  await page.mouse.up();
  await expect(voices).toHaveText('1 voice');
  await page.evaluate(() => window.chromaforgeTestMidi.message([0x80, 67, 0]));
  await expect(voices).toHaveText('0 voices');
});

test('failed startup, Panic and blur discard pending attacks before a fresh key plays', async ({ page }, info) => {
  await observeColdNote(page, true);
  await gateInstrumentDownload(page);
  await page.goto('./?workspace=legacy');
  const releaseLimit = FACTORY_PRESETS[0].release + 0.35;
  try {
    await beginColdStart(page);
    await page.keyboard.down('a');
    await finishColdStart(page, true);
    await beginColdStart(page);
    await page.keyboard.down('s');
    await page.keyboard.press('Escape');
    await page.keyboard.down('d');
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await finishColdStart(page);
    await page.keyboard.down('f');
    const voices = page.getByTestId('synth-voice-count');
    await expect(voices).toHaveText('1 voice');
    await page.keyboard.up('f');
    // The discarded attacks must never reach the rebuilt synth. A dispatched
    // release must identify the fresh F3 voice, not merely silence some source.
    await expect.poll(() => page.evaluate(() => (window as ColdNoteWindow).coldNote.sent.map(
      event => [event.type, event.note])), { message: 'Fresh F3 must dispatch exactly one matching attack and release' })
      .toEqual([['noteOn', 53], ['noteOff', 53]]);
    const events = await page.evaluate(() => (window as ColdNoteWindow).coldNote);
    expect(events.keys.filter(event => event.code === 'KeyF' && !event.repeat).map(event => event.type))
      .toEqual(['keydown', 'keyup']);
    expect(events.sent[1].id).toBe(events.sent[0].id);
    // A busy host can advance its audio thread slower than wall time. Require
    // silence within the patch's release in actual worklet time, and fail as
    // soon as that clock passes the deadline with a voice still present.
    await page.waitForFunction((limit) => {
      const probe = (window as ColdNoteWindow).coldNote;
      const off = probe.sent.find(event => event.type === 'noteOff');
      return !!off && (probe.silentAt !== undefined || probe.lastFrame > off.at + limit);
    }, releaseLimit, { timeout: 15000 });
    const result = await page.evaluate(() => (window as ColdNoteWindow).coldNote);
    expect(result.masterPeak).toBeGreaterThan(0.001);
    expect(result.soundingAt).toBeDefined();
    expect(result.silentAt).toBeDefined();
    expect(result.silentAt! - result.sent[1].at).toBeGreaterThan(0);
    expect(result.silentAt! - result.sent[1].at).toBeLessThanOrEqual(releaseLimit);
    await expect(voices).toHaveText('0 voices');
  } finally {
    const result = await page.evaluate(() => {
      const target = window as ColdNoteWindow;
      return { ...target.coldNote, finalClock: target.coldNoteClock(),
        uiVoiceCount: document.querySelector('[data-testid="synth-voice-count"]')?.textContent };
    });
    await info.attach('startup-recovery-key-audio-clock', {
      body: JSON.stringify({ releaseLimit, ...result }), contentType: 'application/json',
    });
    // Capture the failure before cleanup; held keys must not leak into another
    // native browser test when an assertion stops this sequence early.
    for (const key of ['a', 's', 'd', 'f']) await page.keyboard.up(key);
  }
});

test('field view follows the active preset and survives a project export', async ({ page }) => {
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await page.getByLabel('Field view').selectOption('pitch-map');
  await page.getByText('PITCH CLASS / REGISTER', { exact: true }).waitFor();
  await page.locator('.cf-field-surface').focus();
  await page.keyboard.down('a');
  await expect(page.locator('.cf-field-notes')).toContainText('C3');
  await page.keyboard.up('a');
  await page.getByLabel('Field view').selectOption('oscilloscope');
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export JSON', exact: true }).click(),
  ]);
  const p = JSON.parse(await readFile((await file.path())!, 'utf8'));
  expect(p.version).toBe(7);
  expect(p.patch.visual.stageView).toBe('oscilloscope');
});

test('selected beats retain a ringing note and omit a later attack from the effects tail', async ({
  page,
}) => {
  const p = fixture(),
    studio = p.studio;
  const clip = studio.tracks[0].clips['scene-1'];
  if (clip.kind !== 'synth') throw Error('Missing synth fixture');
  const mk = (beat: number, note: number, type: 'noteOn' | 'noteOff') => ({
    beat,
    event: { source: 'take', type, id: 'k' + note, note, velocity: 0.85 },
  });
  clip.phrase.layers[0].events = [
    mk(0, 57, 'noteOn'),
    mk(2, 57, 'noteOff'),
    mk(2, 81, 'noteOn'),
    mk(3.75, 81, 'noteOff'),
  ];
  studio.conductor = {
    tempo: [
      { beat: 0, bpm: 120 },
      { beat: 1, bpm: 60 },
    ],
    meter: [],
    endBeat: 4,
  };
  await page.addInitScript((project) => {
    localStorage.setItem('chromaforge.last-session', 'r');
    localStorage.setItem('chromaforge.session.v1.r', JSON.stringify({ time: Date.now(), project }));
  }, p);
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  await page.locator('.studio-exports summary').click();
  await page.getByLabel('Render range').selectOption('selection');
  await page.getByLabel('Render start beat').fill('1');
  await page.getByLabel('Render end beat').fill('2');
  await page.getByLabel('Effects tail').selectOption('2');
  const [dl] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Render WAV', exact: true }).click(),
  ]);
  const bytes = await readFile((await dl.path())!);
  expect(bytes.length).toBe(44 + 44100 * 3 * 4);
  const peak = (a: number, b: number) => {
    let result = 0;
    for (let f = a; f < b; f += 4)
      result = Math.max(result, Math.abs(bytes.readInt16LE(44 + f * 4)));
    return result;
  };
  expect(peak(100, 2100)).toBeGreaterThan(1000);
  expect(peak(30000, 40000)).toBeGreaterThan(1000);
  expect(peak(65000, 85000)).toBeLessThan(10);
  await dismissWavReceipt(page, dl.suggestedFilename());
  await page.getByLabel('Render end beat').fill('0.5');
  await expect(page.getByRole('button', { name: 'Render WAV', exact: true })).toBeDisabled();
  await expect(page.getByText('Choose a start before the end, within the song.')).toBeVisible();
});

test('repeated stereo masters keep identical PCM and retire completed offline worklets', async ({
  page,
  browserName,
}, info) => {
  await page.addInitScript((project) => {
    localStorage.setItem('chromaforge.last-session', 'render-lifetime');
    localStorage.setItem(
      'chromaforge.session.v1.render-lifetime',
      JSON.stringify({ time: Date.now(), project }),
    );
  }, fixture());
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  await page.locator('.studio-exports summary').click();
  await page.getByLabel('Effects tail').selectOption('2');
  const hashes: string[] = [];
  for (let i = 0; i < 4; i++) {
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Render WAV', exact: true }).click(),
    ]);
    const wav = await readFile((await download.path())!);
    expect(wav.toString('ascii', 8, 12)).toBe('WAVE');
    expect(wav.readUInt32LE(40)).toBe(wav.length - 44);
    hashes.push(createHash('sha256').update(wav).digest('hex'));
    await dismissWavReceipt(page, download.suggestedFilename());
    await expect(page.locator('iframe[title="Offline audio renderer"]')).toHaveCount(0);
  }
  expect(new Set(hashes).size).toBe(1);
  // Include detached document heaps. Checking just the main window's prototypes
  // would omit child-realm contexts and could incorrectly report zero.
  let counts: Record<string, number> | null = null;
  if (browserName === 'chromium') {
    const cdp = await page.context().newCDPSession(page);
    const chunks: string[] = [];
    try {
      await cdp.send('HeapProfiler.collectGarbage');
      cdp.on('HeapProfiler.addHeapSnapshotChunk', ({ chunk }) => chunks.push(chunk));
      await cdp.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false });
      const heap = JSON.parse(chunks.join(''));
      const meta = heap.snapshot.meta;
      const stride = meta.node_fields.length;
      const type = meta.node_fields.indexOf('type'),
        name = meta.node_fields.indexOf('name');
      const native = meta.node_types[type].indexOf('native');
      expect(native).toBeGreaterThanOrEqual(0);
      counts = {
        OfflineAudioContext: 0,
        AudioWorkletNode: 0,
        'blink::AudioWorkletMessagingProxy': 0,
      };
      for (let i = 0; i < heap.nodes.length; i += stride) {
        if (heap.nodes[i + type] !== native) continue;
        const label = heap.strings[heap.nodes[i + name]];
        if (Object.hasOwn(counts, label)) counts[label]++;
      }
    } finally {
      await cdp.detach();
    }
    expect(Object.values(counts!)).toEqual([0, 0, 0]);
  }
  const output = info.outputPath('offline-master-lifetime.json');
  await writeFile(
    output,
    JSON.stringify(
      { exports: hashes.length, sha256: hashes[0], retainedNativeObjects: counts },
      null,
      2,
    ),
  );
  await info.attach('offline-master-lifetime', { path: output, contentType: 'application/json' });
});
