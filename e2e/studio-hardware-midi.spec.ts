import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { FACTORY_PRESETS, makeProject } from '../src/model';
import { emptyStudio, newTrack } from '../src/studio/model';
import { emptyPhrase, type TimedEvent } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { dismissWavReceipt } from './wav-receipt';
function project() {
  const s = emptyStudio(),
    p = emptyPhrase(),
    track = newTrack('synth', 'Clockwork', FACTORY_PRESETS[1]),
    source = 'written';
  const notes: TimedEvent[] = [
    { beat: 0, event: { type: 'noteOn', source, id: 'bass', note: 45, velocity: 0.71 } },
    { beat: 0.06, event: { type: 'sustain', source, value: 1 } },
    { beat: 0.07, event: { type: 'bend', source, value: 0.5 } },
    { beat: 0.08, event: { type: 'mod', source, value: 0.4 } },
    { beat: 0.09, event: { type: 'pressure', source, value: 0.6 } },
    { beat: 0.1, event: { type: 'pressure', source, note: 45, value: 0.7 } },
    { beat: 4.6, event: { type: 'noteOff', source, id: 'bass', note: 45 } },
    { beat: 4.7, event: { type: 'sustain', source, value: 0 } },
  ];
  for (let i = 0; i < 32; i++) {
    const beat = 0.1 + i * 0.25,
      id = 'm' + i,
      note = 60 + (i % 5);
    notes.push(
      { beat, event: { type: 'noteOn', source, id, note, velocity: (72 + i) / 127 } },
      { beat: beat + 0.12, event: { type: 'noteOff', source, id, note } },
    );
  }
  notes.sort((a, b) => a.beat - b.beat);
  p.layers = [{ id: 'loop', events: notes }];
  s.tracks = [track];
  track.clips[s.scenes[0].id] = { kind: 'synth', phrase: p };
  s.arrangement = [{ id: 'play', sceneId: s.scenes[0].id, repeats: 2 }];
  return makeProject(
    'Timestamped notes',
    FACTORY_PRESETS[0],
    emptyPhrase(),
    defaultMidiSettings(),
    undefined,
    s,
  );
}
interface Sent {
  m: number[];
  due: number;
  received: number;
  delivered: number;
}
declare global {
  interface Window {
    hardwareProbe: {
      sent: Sent[];
      delivered: Sent[];
      hotplug: (on: boolean) => void;
      echo: (bytes: number[]) => void;
    };
  }
}
async function installOutput(page: Page, native: boolean) {
  await page.addInitScript((native) => {
    const sent: Sent[] = [],
      delivered: Sent[] = [],
      timers = new Set<number>();
    const input = Object.assign(new EventTarget(), {
      type: 'input',
      state: 'connected',
      id: 'in-1',
      name: 'Loopback controller',
      async open() {
        return this;
      },
      async close() {
        return this;
      },
    });
    const port = Object.assign(new EventTarget(), {
      type: 'output',
      state: 'connected',
      id: 'synth-7',
      name: 'Simulated rack output',
      async open() {
        return this;
      },
      async close() {
        return this;
      },
      send(bytes: number[], stamp?: number) {
        if (port.state !== 'connected') throw Error('driver offline');
        const received = performance.now(),
          e = { m: [...bytes], due: stamp ?? received, received, delivered: 0 };
        sent.push(e);
        const deliver = () => {
          e.delivered = performance.now();
          delivered.push(e);
        };
        if (e.due > received + 0.1) {
          const t = window.setTimeout(
            () => {
              timers.delete(t);
              deliver();
            },
            Math.max(0, e.due - received),
          );
          timers.add(t);
        } else deliver();
      },
    });
    if (native)
      Object.assign(port, {
        clear() {
          for (const t of timers) window.clearTimeout(t);
          timers.clear();
        },
      });
    const access = Object.assign(new EventTarget(), {
      inputs: new Map([[input.id, input]]),
      outputs: new Map([[port.id, port]]),
    });
    Object.defineProperty(navigator, 'requestMIDIAccess', {
      configurable: true,
      value: async () => access,
    });
    window.hardwareProbe = {
      sent,
      delivered,
      hotplug(on) {
        port.state = on ? 'connected' : 'disconnected';
        access.dispatchEvent(Object.assign(new Event('statechange'), { port }));
      },
      echo(bytes) {
        input.dispatchEvent(
          Object.assign(new Event('midimessage'), { data: Uint8Array.from(bytes) }),
        );
      },
    };
  }, native);
}
for (const native of [true, false])
  test(
    'Studio hardware route persists, chases and plays expression with ' +
      (native ? 'native scheduled output' : 'cancellable timer output'),
    async ({ page }) => {
      await installOutput(page, native);
      await page.goto('/?workspace=legacy');
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await button('Project').click();
      const desk = page.getByRole('dialog', { name: 'Project desk' });
      const restore = (data: Buffer) =>
        desk
          .getByLabel('Import project JSON')
          .setInputFiles({ name: 'Hardware.json', mimeType: 'application/json', buffer: data });
      await restore(Buffer.from(JSON.stringify(project())));
      await expect(desk).toHaveCount(0);
      await button('Studio').click();
      const panel = page.locator('.track-midi-panel');
      await panel.locator('summary').click();
      await button('Find MIDI outputs').click();
      await panel.getByLabel('Track MIDI destination').selectOption('synth-7');
      await panel.getByLabel('Track MIDI channel').selectOption('11');
      await button('Project').click();
      const saved = page.waitForEvent('download');
      await desk.getByRole('button', { name: 'Export JSON' }).click();
      const savedBytes = await readFile((await (await saved).path())!),
        data = JSON.parse(savedBytes.toString());
      expect(data.version).toBe(8);
      expect(data.studio.tracks[0].midiOut).toEqual({
        portId: 'synth-7',
        portName: 'Simulated rack output',
        channel: 11,
      });
      await desk.getByRole('button', { name: 'Close dialog' }).click();
      await button('Play Studio arrangement').click();
      await page.waitForTimeout(370);
      expect(await page.evaluate(() => window.hardwareProbe.sent.length)).toBe(0);
      await button('Arm external track').click();
      await expect(button('Disarm external track')).toBeVisible();
      const played = () => page.evaluate(() => window.hardwareProbe.delivered);
      await expect
        .poll(async () => (await played()).some((x) => x.m[0] === 0x9a && x.m[1] === 45))
        .toBe(true);
      await expect
        .poll(async () => (await played()).filter((x) => x.m[0] === 0x9a && x.m[1] >= 60).length, {
          timeout: 10000,
        })
        .toBeGreaterThan(46);
      const messages = await played();
      for (const m of [
        [0xba, 64, 127],
        [0xba, 1, 51],
        [0xea, 0, 96],
        [0xda, 76],
        [0xaa, 45, 89],
      ])
        expect(
          messages.some((e) => e.m.join() === m.join()),
          m.join(),
        ).toBe(true);
      const regular = messages.filter((x) => x.m[0] === 0x9a && x.m[1] >= 60).slice(-40);
      const errors = regular
        .slice(1)
        .map((v, i) => Math.abs(v.due - regular[i].due - 125))
        .sort((a, b) => a - b);
      const jitter = regular.map((v) => Math.abs(v.delivered - v.due)).sort((a, b) => a - b);
      const leads = regular.map((v) => v.due - v.received).sort((a, b) => a - b);
      console.info(
        (native ? 'native queue' : 'timer queue') +
          ' timing, ' +
          regular.length +
          ' attacks, requested interval errors p50/p95=' +
          errors[19].toFixed(2) +
          '/' +
          errors[Math.ceil(errors.length * 0.95) - 1].toFixed(2) +
          'ms; simulated delivery jitter p50/p95=' +
          jitter[19].toFixed(2) +
          '/' +
          jitter[37].toFixed(2) +
          'ms, median scheduling lead ' +
          leads[19].toFixed(2) +
          'ms',
      );
      if (errors.at(-1)! > 18)
        console.info(
          'Timing outliers',
          regular
            .slice(1)
            .map((v, i) => ({
              a: regular[i].m,
              b: v.m,
              interval: +(v.due - regular[i].due).toFixed(2),
              lead: +(v.due - v.received).toFixed(2),
              order: Math.round(v.delivered - v.due),
            }))
            .filter((x) => Math.abs(x.interval - 125) > 15),
        );
      expect(errors.at(-1)).toBeLessThan(18);
      if (native) expect(leads[19]).toBeGreaterThan(15);
      await button('Stop Studio playback').click();
      const nOn = () =>
        page.evaluate(() => window.hardwareProbe.delivered.filter((v) => v.m[0] >> 4 === 9).length);
      const before = await nOn();
      await page.evaluate(() => {
        window.hardwareProbe.echo([0x9a, 77, 90]);
        window.hardwareProbe.echo([0x8a, 77, 0]);
      });
      await page.waitForTimeout(140);
      expect(await nOn()).toBe(before);
      await page.evaluate(() => window.hardwareProbe.hotplug(false));
      await expect(button('Arm external track')).toBeDisabled();
      await page.evaluate(() => window.hardwareProbe.hotplug(true));
      await expect(button('Arm external track')).toBeEnabled();
      await button('Play Studio arrangement').click();
      await page.waitForTimeout(220);
      expect(await nOn()).toBe(before);
      await button('Stop Studio playback').click();
      await button('Arm external track').click();
      await expect(button('Disarm external track')).toBeVisible();
      await button('Arrange').click();
      const exports = page.locator('.studio-exports');
      await exports.locator('summary').click();
      await expect(exports.getByText(/record its audio output into Timeline/)).toBeVisible();
      const n = await nOn(),
        wav = page.waitForEvent('download');
      await exports.getByRole('button', { name: 'Render WAV', exact: true }).click();
      const f = await wav;
      await dismissWavReceipt(page, f.suggestedFilename());
      expect(await nOn()).toBe(n);
      await page.reload();
      await button('Project').click();
      await restore(savedBytes);
      await expect(desk).toHaveCount(0);
      await button('Studio').click();
      await panel.locator('summary').click();
      await expect(panel.getByLabel('Track MIDI destination')).toHaveValue('synth-7');
      await expect(panel.getByLabel('Track MIDI channel')).toHaveValue('11');
      await expect(button('Arm external track')).toBeVisible();
    },
  );

test('seeking an armed arrangement cuts the previous external notes; Panic retracts pending attacks', async ({
  page,
}) => {
  await installOutput(page, true);
  const p = project(),
    track = p.studio.tracks[0];
  track.midiOut = { portId: 'synth-7', portName: 'Simulated rack output', channel: 4 };
  p.studio.scenes.push({ id: 'final', name: 'Closing phrase', bars: 2 });
  p.studio.arrangement = [
    { id: 'a', sceneId: p.studio.scenes[0].id, repeats: 1 },
    { id: 'b', sceneId: 'final', repeats: 1 },
  ];
  const phrase = emptyPhrase();
  phrase.layers = [
    {
      id: 'last',
      events: [
        { beat: 0, event: { type: 'noteOn', source: 'high', id: 'top', note: 84, velocity: 0.8 } },
        { beat: 7, event: { type: 'noteOff', source: 'high', id: 'top', note: 84 } },
      ],
    },
  ];
  track.clips.final = { kind: 'synth', phrase };
  await page.goto('/?workspace=legacy');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Project').click();
  const desk = page.getByRole('dialog', { name: 'Project desk' });
  await desk
    .getByLabel('Import project JSON')
    .setInputFiles({
      name: 'Seek.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(p)),
    });
  await expect(desk).toHaveCount(0);
  await button('Studio').click();
  const panel = page.locator('.track-midi-panel');
  await panel.locator('summary').click();
  await button('Find MIDI outputs').click();
  await button('Arm external track').click();
  await expect(button('Disarm external track')).toBeVisible();
  await button('Play Studio arrangement').click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.hardwareProbe.delivered.some((x) => x.m[0] === 0x93 && x.m[1] === 45),
      ),
    )
    .toBe(true);
  await button('Arrange').click();
  await button('Play from section 2').click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.hardwareProbe.delivered.some((x) => x.m[0] === 0x93 && x.m[1] === 84),
      ),
    )
    .toBe(true);
  const messages = await page.evaluate(() => window.hardwareProbe.delivered.map((x) => x.m));
  const high = messages.findIndex((m) => m[0] === 0x93 && m[1] === 84);
  const low = messages.findIndex((m) => m[0] === 0x93 && m[1] === 45);
  expect(messages.slice(low + 1, high).some((m) => m.join() === '179,120,0')).toBe(true);
  await button('Panic').click();
  await expect
    .poll(() =>
      page.evaluate(
        () => window.hardwareProbe.delivered.filter((x) => x.m.join() === '179,120,0').length,
      ),
    )
    .toBeGreaterThan(1);
  await page.waitForTimeout(240);
  const after = await page.evaluate(() => window.hardwareProbe.delivered.map((x) => x.m));
  expect(after.slice(high + 1).some((m) => m[0] === 0x93)).toBe(false);
});
