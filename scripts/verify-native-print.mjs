// Run against an installed instrument: node scripts/verify-native-print.mjs <python> <plugin.vst3>
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { chromium } from '@playwright/test';
import { legacyURL } from '../e2e/legacy-url.mjs';

const [python, plugin] = process.argv.slice(2);
if (!python || !plugin)
  throw Error(
    'Pass a Python interpreter with native/requirements.txt and an installed VST3 instrument.',
  );
const host = spawn(
  python,
  ['native/companion.py', '--plugin', plugin, '--port', '0', '--no-browser'],
  { stdio: ['ignore', 'pipe', 'inherit'] },
);
let browser;
try {
  const link = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Companion startup timed out.')), 45000);
    const reader = createInterface({ input: host.stdout });
    const fail = () => {
      clearTimeout(timer);
      reject(Error('Companion closed before opening.'));
    };
    host.once('exit', fail);
    host.once('error', fail);
    reader.on('line', (line) => {
      let candidate;
      try { candidate = new URL(line); } catch { return; }
      if (candidate.protocol === 'http:' && candidate.hostname === '127.0.0.1' && candidate.port
        && candidate.pathname === '/' && candidate.hash.startsWith('#native=')) {
        clearTimeout(timer);
        host.off('exit', fail);
        reader.close();
        resolve(line);
      }
    });
  });
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMAFORGE_BROWSER || undefined,
  });
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    acceptDownloads: true,
  });
  await page.goto(legacyURL(link));
  await page.getByRole('button', { name: 'Timeline', exact: true }).click();
  if (new URL(page.url()).hash) throw Error('Launcher credential still appears in the URL.');
  const panel = page.locator('details.native-print');
  await panel.locator(':scope > summary').click();
  await panel.getByLabel('Print source').selectOption('file');
  // Three simultaneous notes in A minor, one second long at 120 BPM; one second release.
  const events = [
    0, 0x90, 57, 102, 0, 0x90, 60, 90, 0, 0x90, 64, 86, 0x81, 0x40, 0x80, 57, 0, 0, 0x80, 60, 0, 0,
    0x80, 64, 0, 0, 255, 47, 0,
  ];
  const midi = Buffer.from([
    ...Buffer.from('MThd'),
    0,
    0,
    0,
    6,
    0,
    0,
    0,
    1,
    0,
    96,
    ...Buffer.from('MTrk'),
    0,
    0,
    0,
    events.length,
    ...events,
  ]);
  await panel
    .getByLabel('Input MIDI')
    .setInputFiles({ name: 'A minor.mid', mimeType: 'audio/midi', buffer: midi });
  await panel.getByRole('button', { name: 'Render plug-in WAV' }).click();
  await panel.getByText(/Print ready/).waitFor({ timeout: 120000 });
  await panel.getByRole('button', { name: 'Place print at cursor' }).click();
  await panel.getByRole('button', { name: 'Added to timeline' }).waitFor();
  const pluginName = await panel.locator('h3').innerText();
  await panel.getByRole('button', { name: 'Open printed WAV' }).click();
  const receipt = page.getByRole('dialog', { name: 'Your WAV recording' }),
    downloading = page.waitForEvent('download');
  await receipt.getByRole('link', { name: 'Download WAV', exact: true }).click();
  const download = await downloading;
  const wav = await readFile(await download.path());
  if (wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE')
    throw Error('Invalid WAV.');
  let waveType, channels, rate, bits, data;
  for (let at = 12; at + 8 <= wav.length; ) {
    const size = wav.readUInt32LE(at + 4),
      type = wav.toString('ascii', at, at + 4),
      start = at + 8;
    if (type === 'fmt ') {
      waveType = wav.readUInt16LE(start);
      channels = wav.readUInt16LE(start + 2);
      rate = wav.readUInt32LE(start + 4);
      bits = wav.readUInt16LE(start + 14);
    }
    if (type === 'data') data = wav.subarray(start, start + size);
    at = start + size + (size % 2);
  }
  if (waveType !== 1 || channels !== 2 || rate !== 44100 || bits !== 24 || !data)
    throw Error('Unexpected native WAV format.');
  const frames = data.length / 6;
  let power = 0,
    peak = 0;
  for (let i = 0; i < frames; i++) {
    const sample = data.readIntLE(6 * i, 3) / 8388608;
    power += sample * sample;
    peak = Math.max(peak, Math.abs(sample));
  }
  const rms = Math.sqrt(power / frames);
  if (frames !== 88200 || rms < 0.0001)
    throw Error('Missing music or incorrect native file duration.');
  console.log(
    JSON.stringify({
      plugin: pluginName,
      source: 'MIDI file through installed native instrument',
      frames,
      sampleRate: rate,
      bits,
      channels,
      rms,
      peak,
      placedOnTimeline: true,
      verifiedDownload: true,
    }),
  );
} finally {
  await browser?.close();
  host.kill('SIGTERM');
}
