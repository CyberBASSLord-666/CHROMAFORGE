// Run the packaged desktop checks on an owner's computer without a CI account.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const help = `Usage: node scripts/check-release.mjs "<release ZIP>" <published SHA-256> [browser]

Run from the extracted release folder after npm ci. Copy the SHA-256 from the
download's release information. Windows and Linux use installed Microsoft Edge.
macOS uses Playwright WebKit by default, or pass mac-coremidi for Chrome with
the Apple MIDI SDK. The report, WAVs and portable project stay on this computer.
`;

async function run(args) {
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) {
    console.log(help);
    return;
  }
  const [filename, suppliedDigest, browser] = args;
  if (args.length < 2 || args.length > 3 || !/^[0-9a-f]{64}$/i.test(suppliedDigest)) {
    throw Error(help);
  }
  const mode = browser || (process.platform === 'darwin' ? 'webkit' : 'msedge');
  const allowed = { win32: ['msedge'], linux: ['msedge'], darwin: ['webkit', 'mac-coremidi'] };
  if (!allowed[process.platform]?.includes(mode)) {
    throw Error(`The ${mode} release check does not support this host (${process.platform}).`);
  }
  const archive = path.resolve(filename);
  const { version } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  const name = `CHROMAFORGE-${version}.zip`;
  if (path.basename(archive) !== name) {
    throw Error(`These checks belong to ${name}. Use its original ZIP and extracted folder.`);
  }
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(archive)) hash.update(chunk);
  const digest = hash.digest('hex');
  if (digest !== suppliedDigest.toLowerCase()) {
    throw Error(`SHA-256 mismatch. The supplied ZIP produced ${digest}.`);
  }
  const require = createRequire(import.meta.url);
  try {
    for (const name of ['@playwright/test', 'playwright', 'fflate']) require.resolve(name);
  } catch {
    throw Error('Install the test tools by running npm ci in the extracted release folder.');
  }
  const { unzipSync } = require('fflate');
  const prefix = `CHROMAFORGE-${version}/`;
  const source = unzipSync(await readFile(archive), {
    filter: (entry) => {
      const relative = entry.name.slice(prefix.length);
      return (
        entry.name.startsWith(prefix) &&
        !entry.name.endsWith('/') &&
        (/^(src|scripts|e2e|tests)\//.test(relative) ||
          ['package.json', 'package-lock.json', 'playwright.config.ts', 'tsconfig.json'].includes(
            relative,
          ))
      );
    },
  });
  for (const [member, bytes] of Object.entries(source)) {
    const parts = member.slice(prefix.length).split('/');
    if (parts.some((part) => !part || ['.', '..'].includes(part) || /[:\\]/.test(part))) {
      throw Error('Invalid source path in the supplied release archive.');
    }
    if (!(await readFile(path.join(root, ...parts))).equals(bytes)) {
      throw Error(
        `Local check files differ from the release (${parts.join('/')}). Extract a fresh copy.`,
      );
    }
  }
  if (!source[prefix + 'e2e/platform/release-smoke.mjs']) {
    throw Error('The release archive does not contain the matching desktop checks.');
  }
  const folder = process.env.EVIDENCE_DIR
    ? path.resolve(process.env.EVIDENCE_DIR)
    : path.join(root, '.platform-evidence');
  await mkdir(folder, { recursive: true });
  const evidence = await mkdtemp(path.join(folder, `${version}-${process.platform}-${mode}-`));
  console.log(`Checking ${name} on ${process.platform} with ${mode}.\nEvidence: ${evidence}`);
  const result = spawnSync(process.execPath, ['e2e/platform/release-smoke.mjs'], {
    cwd: root,
    stdio: 'inherit',
    env: {
      ...process.env,
      PLATFORM_BROWSER: mode,
      DISTRIBUTION_DIR: path.dirname(archive),
      EXPECTED_ARCHIVE_SHA256: digest,
      EXPECT_NATIVE_WORKFLOW: '1',
      EVIDENCE_DIR: evidence,
    },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw Error(`The ${mode} check did not finish successfully. See ${evidence}.`);
  }
  const report = JSON.parse(await readFile(path.join(evidence, 'evidence.json'), 'utf8'));
  if (
    report.status !== 'passed' ||
    report.archive?.sha256 !== digest ||
    report.host?.platform !== process.platform ||
    report.browserName !== mode
  ) {
    throw Error(`The report does not confirm this archive and platform. See ${evidence}.`);
  }
  console.log(`Passed on ${process.platform} (${report.browserVersion}).\nResults: ${evidence}`);
}

run(process.argv.slice(2)).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
