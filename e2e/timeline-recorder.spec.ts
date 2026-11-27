import { expect, test } from '@playwright/test';

test('mic take uses explicit input permission, real PCM storage, retriable disk writes, safe audition and device interruption', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const state = {
      calls: 0,
      denied: true,
      tracks: [] as MediaStreamTrack[],
      request: undefined as MediaStreamConstraints | undefined,
      failWrite: false,
    };
    Object.assign(window, { __takeInput: state });
    Object.defineProperty(navigator.mediaDevices, 'enumerateDevices', {
      value: async () => [
        { deviceId: 'test-input', kind: 'audioinput', label: 'Bench interface', groupId: 'bench' },
      ],
    });
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: async (request: MediaStreamConstraints) => {
        state.calls++;
        state.request = request;
        if (state.denied) {
          state.denied = false;
          throw new DOMException('Permission blocked', 'NotAllowedError');
        }
        const ctx = new AudioContext(),
          dst = ctx.createMediaStreamDestination(),
          tone = ctx.createOscillator();
        tone.frequency.value = 311;
        tone.connect(dst);
        tone.start();
        await ctx.resume();
        state.tracks.push(dst.stream.getAudioTracks()[0]);
        return dst.stream;
      },
    });
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = async function () {
      await play.call(this);
      if (this.src.startsWith('blob:')) Object.assign(window, { __takeAudition: true });
    };
    const original = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (...args) {
      if (
        Array.isArray(args[0]) &&
        args[0].includes('parts') &&
        args[1] === 'readwrite' &&
        state.failWrite
      ) {
        state.failWrite = false;
        throw new DOMException('Storage full', 'QuotaExceededError');
      }
      return original.apply(this, args);
    };
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Timeline', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Timeline take recorder' });
  const click = (name: string) => panel.getByRole('button', { name, exact: true }).click();
  await expect(panel.getByLabel('Audio input device')).toContainText('Bench interface');
  expect(await page.evaluate(() => (window as any).__takeInput.calls)).toBe(0);
  await panel.getByLabel('Audio input device').selectOption('test-input');
  await click('Enable input');
  await expect(panel.getByRole('status')).toContainText('Microphone access was denied');
  await click('Enable input');
  await expect
    .poll(() =>
      panel
        .getByLabel('Input level', { exact: true })
        .evaluate((e) => Number(e.getAttribute('value'))),
    )
    .toBeGreaterThan(-12);
  expect(await page.evaluate(() => (window as any).__takeInput.request.audio.deviceId.exact)).toBe(
    'test-input',
  );
  await page.evaluate(() => {
    (window as any).__takeInput.failWrite = true;
  });
  await click('Record take');
  await expect(panel.getByRole('button', { name: 'Retry save' })).toBeVisible();
  await expect(panel.getByRole('status')).toContainText('storage is full');
  expect(await page.evaluate(() => (window as any).__takeInput.tracks[0].readyState)).toBe('ended');
  await click('Retry save');
  await expect(panel.getByRole('status')).toContainText('added at beat');
  await click('Audition take');
  await expect.poll(() => page.evaluate(() => (window as any).__takeAudition)).toBe(true);
  const meta = await page.evaluate(async () => {
    const req = indexedDB.open('chromaforge-timeline');
    const db = await new Promise<IDBDatabase>((res, rej) => {
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(req.error);
    });
    const q = db.transaction('audio').objectStore('audio').getAll();
    const rows = await new Promise<any[]>((res, rej) => {
      q.onsuccess = () => res(q.result);
      q.onerror = () => rej(q.error);
    });
    db.close();
    const view = new DataView(await rows[0].blob.arrayBuffer());
    let peak = 0;
    for (let p = 44; p < view.byteLength; p += 2)
      peak = Math.max(peak, Math.abs(view.getInt16(p, true)));
    return { peak, seconds: rows[0].ref.duration };
  });
  expect(meta.peak).toBeGreaterThan(1000);
  expect(meta.seconds).toBeGreaterThan(0.1);
  await click('Enable input');
  await click('Record take');
  await expect(panel.getByRole('button', { name: 'Finish take' })).toBeVisible();
  await page.waitForTimeout(450);
  await page.evaluate(() =>
    (window as any).__takeInput.tracks.at(-1).dispatchEvent(new Event('ended')),
  );
  await expect(panel.getByRole('status')).toContainText(
    'The input disconnected. Captured audio was retained.',
  );
});

test('twelve-minute WAV is imported at its native sample rate and original tail samples remain available after reload', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Timeline', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Timeline take recorder' });
  await panel.getByLabel('Import timeline audio file').evaluate((field: HTMLInputElement) => {
    const rate = 8000,
      seconds = 720,
      bytes = rate * seconds * 2;
    const header = new ArrayBuffer(44),
      v = new DataView(header);
    const ascii = (offset: number, s: string) =>
      [...s].forEach((c, i) => v.setUint8(offset + i, c.charCodeAt(0)));
    ascii(0, 'RIFF');
    v.setUint32(4, 36 + bytes, true);
    ascii(8, 'WAVE');
    ascii(12, 'fmt ');
    v.setUint32(16, 16, true);
    v.setUint16(20, 1, true);
    v.setUint16(22, 1, true);
    v.setUint32(24, rate, true);
    v.setUint32(28, rate * 2, true);
    v.setUint16(32, 2, true);
    v.setUint16(34, 16, true);
    ascii(36, 'data');
    v.setUint32(40, bytes, true);
    const block = new Int16Array(rate);
    block[rate - 1] = 12345;
    const incremental = new Blob([block]);
    const file = new File([header, ...Array(seconds).fill(incremental)], 'Twelve-minute tape.wav', {
      type: 'audio/wav',
    });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    field.files = transfer.files;
    field.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(panel.getByRole('status')).toContainText('Twelve-minute tape.wav added at beat', {
    timeout: 20000,
  });
  await page.reload();
  const info = await page.evaluate(async () => {
    const req = indexedDB.open('chromaforge-timeline');
    const db = await new Promise<IDBDatabase>((ok, no) => {
      req.onsuccess = () => ok(req.result);
      req.onerror = () => no(req.error);
    });
    const q = db.transaction('audio').objectStore('audio').getAll();
    const rows = await new Promise<any[]>((ok, no) => {
      q.onsuccess = () => ok(q.result);
      q.onerror = () => no(q.error);
    });
    db.close();
    const { ref, blob } = rows[0];
    return {
      seconds: ref.duration,
      rate: ref.sampleRate,
      tail: new DataView(await blob.slice(-2).arrayBuffer()).getInt16(0, true),
    };
  });
  expect(info).toEqual({ seconds: 720, rate: 8000, tail: 12345 });
});

test('printing the instrument over an audible timeline records only the live synth and preserves its attack', async ({
  page,
}) => {
  const rate = 8000,
    frames = rate * 12,
    audio = Buffer.alloc(44 + frames * 2);
  audio.write('RIFF', 0);
  audio.writeUInt32LE(audio.length - 8, 4);
  audio.write('WAVE', 8);
  audio.write('fmt ', 12);
  audio.writeUInt32LE(16, 16);
  audio.writeUInt16LE(1, 20);
  audio.writeUInt16LE(1, 22);
  audio.writeUInt32LE(rate, 24);
  audio.writeUInt32LE(rate * 2, 28);
  audio.writeUInt16LE(2, 32);
  audio.writeUInt16LE(16, 34);
  audio.write('data', 36);
  audio.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++)
    audio.writeInt16LE(Math.round(12000 * Math.sin((2 * Math.PI * 220 * i) / rate)), 44 + i * 2);
  await page.goto('/');
  await page.getByRole('button', { name: 'Timeline', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Timeline take recorder' }),
    button = (name: string) => panel.getByRole('button', { name, exact: true });
  await panel
    .getByLabel('Import timeline audio file')
    .setInputFiles({ name: 'Backing reference.wav', mimeType: 'audio/wav', buffer: audio });
  await expect(panel.getByRole('status')).toContainText('added at beat');
  await panel.getByLabel('Recording source').selectOption('print');
  await button('Enable input').click();
  await expect(button('Record take')).toBeVisible();
  await page.getByText('Play along on the virtual keyboard', { exact: true }).click();
  await page.getByRole('button', { name: 'Play timeline', exact: true }).click();
  await expect(page.getByLabel('Timeline position')).toContainText('0:01');
  await button('Record take').click();
  await expect(panel.getByText('RECORDING 0:01', { exact: true })).toBeVisible();
  await page.keyboard.down('a');
  await expect
    .poll(() =>
      panel
        .getByLabel('Input level', { exact: true })
        .evaluate((e) => Number(e.getAttribute('value'))),
    )
    .toBeGreaterThan(-30);
  await page.keyboard.up('a');
  await button('Finish take').click();
  await expect(panel.getByRole('status')).toContainText('Instrument take');
  await expect(panel.getByRole('status')).toContainText('added at beat');
  const peaks = await page.evaluate(async () => {
    const req = indexedDB.open('chromaforge-timeline');
    const db = await new Promise<IDBDatabase>((ok, no) => {
      req.onsuccess = () => ok(req.result);
      req.onerror = () => no(req.error);
    });
    const q = db.transaction('audio').objectStore('audio').getAll();
    const vals = await new Promise<any[]>((ok, no) => {
      q.onsuccess = () => ok(q.result);
      q.onerror = () => no(q.error);
    });
    db.close();
    const { ref, blob } = vals.find(({ ref }) => ref.name.startsWith('Instrument take'));
    const pcm = new DataView(await blob.arrayBuffer());
    let quiet = 0,
      live = 0;
    for (let f = 0; f < ref.frames; f++) {
      const magnitude = Math.abs(pcm.getInt16(44 + f * ref.channels * 2, true));
      if (f < ref.sampleRate * 0.55) quiet = Math.max(quiet, magnitude);
      else live = Math.max(live, magnitude);
    }
    return { quiet, live };
  });
  expect(peaks.quiet).toBeLessThan(28);
  expect(peaks.live).toBeGreaterThan(300);
});

test('closing an active take preserves committed PCM for placement in the next tab and Panic stops its audition', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Timeline', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Timeline take recorder' }),
    button = (name: string) => panel.getByRole('button', { name, exact: true });
  await panel.getByLabel('Recording source').selectOption('print');
  await button('Enable input').click();
  await button('Record take').click();
  await page.keyboard.down('a');
  await expect(panel.getByText('RECORDING 0:01', { exact: true })).toBeVisible();
  await expect
    .poll(() =>
      panel
        .getByLabel('Input level', { exact: true })
        .evaluate((e) => Number(e.getAttribute('value'))),
    )
    .toBeGreaterThan(-40);
  await page.close();
  const next = await context.newPage();
  await next.goto('/');
  await next.getByRole('button', { name: 'Timeline', exact: true }).click();
  const recorder = next.getByRole('region', { name: 'Timeline take recorder' });
  await recorder.getByRole('button', { name: 'Recover interrupted takes' }).click();
  await recorder.getByRole('button', { name: 'Place at cursor' }).click();
  await expect(recorder.getByRole('status')).toContainText('Instrument take');
  await expect(recorder.getByRole('status')).toContainText('added at beat');
  await recorder.getByRole('button', { name: 'Audition take' }).click();
  await expect(recorder.getByRole('button', { name: 'Stop audition' })).toBeVisible();
  await next.getByRole('button', { name: 'Panic', exact: true }).click();
  await expect(recorder.getByRole('button', { name: 'Audition take' })).toBeVisible();
});
