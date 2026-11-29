# Release package checks on Windows, macOS and Android

Each release uses one ZIP pinned to the submitted SHA-256. GitHub compares the commit subject with the project version and verifies the archive digest. Native checks unpack the candidate while the Linux Chrome and Edge jobs build the same source, verify their ZIP bytes against that digest and run the full instrument suite. The harness verifies the transferred bytes, extracts the package in an empty temporary directory and starts its bundled Node launcher. It checks the standalone HTML marker before playing. The extraction has no installed dependencies.

| Execution environment | Music and file checks |
| --- | --- |
| Windows 2025 runner, installed Microsoft Edge | Start audio, play a held pad, record stereo PCM, download the WAV and retrieve identical bytes after reloading. Launch a demo scene, save and reopen the named project, export its portable bundle and import it into a fresh browser profile. A controlled test verifies the Web MIDI unavailable message. |
| macOS 15 runner, Playwright WebKit | Run the same audio, MIDI fallback, demo, save and portable bundle checks through the WebKit build pinned by the installed Playwright package. Branded Safari requires separate testing. |
| macOS 15 runner, branded Chrome and Apple CoreMIDI | Build a named MIDI source with the operating system SDK, select it in the instrument and record its notes, dynamics, sustain and learned controller. Dispose of the endpoint while playing, recreate it, reload the app and record again. The job retains a native transcript and WAVs. A virtual OS endpoint exercises the real MIDI backend. USB, wireless and keybed behavior require physical hardware. |
| Ubuntu 24.04 runner, Android 15 / API 35 emulator | Boot the official x86_64 AOSP system image with KVM. A small Java activity opens the instrument in its installed system WebView. The checker sends native Android touchscreen input for controls and a held pad, measures the resulting WAV, and compares its bytes after reload. It plays a demo, taps the session-name field, enters a name through the WebView text-input protocol, saves with a native tap, and verifies the restored name after reload. The WAV comes from the receipt’s export link. |

On the 1.8 release path, the desktop probes also exercise the recorded guitar and searchable recording history from the extracted package. After publishing, the release job reads the WAV-enabled package back from its tagged GitHub release, checks the digest and size, and compares the bytes.

To prepare a release commit, build with the locked dependencies, run `sha256sum dist/CHROMAFORGE-<version>.zip`, and use the subject `Release CHROMAFORGE <version>`. Include the full digest as a `Distribution-SHA256` Git trailer in the commit body. All three Linux builders check that value before publication.

The native jobs run only for a release candidate. They have separate time limits and publish their evidence independently. The release job waits for all of them to pass. Run status, exact browser and OS versions, the ZIP digest, PCM duration, sample rate, peak and RMS live in each job’s `evidence.json`. The uploaded artifacts include the captured `performance.wav`. Desktop artifacts also contain the exported portable project. An Android run records the image fingerprint and the installed system WebView provider. Only completed jobs provide platform evidence. [Release workflow runs](https://github.com/CyberBASSLord-666/CHROMAFORGE/actions/workflows/check.yml)

The AOSP emulator can batch touch notifications when its renderer is busy. In one run, Android event timestamps put the two pad edges 728 ms apart, while the WebView delivered both handlers within 7.4 ms and the recording missed the signal threshold. The recording check therefore sends distinct native press and release commands, observes active synth voices and a positive output meter between them, and verifies the exported audio. The passing Android 15 run kept the system animation defaults and verified the instrument’s High visual setting with both reduced-motion flags off. Its 12.536-second 48 kHz stereo recording had a peak of 0.35635 and an RMS of 0.03914. The recovered WAV matched its SHA-256 digest after reload. Physical touch latency requires a separate device measurement. [Passing device run](https://github.com/CyberBASSLord-666/CHROMAFORGE/actions/runs/46017446308) · [Timing evidence](https://github.com/CyberBASSLord-666/CHROMAFORGE/actions/runs/46015533176)

## Run the desktop check on your own computer

Keep the downloaded release ZIP beside its extracted folder. Copy the 64-character SHA-256 from the private GitHub release information. Open a terminal in the extracted folder containing `package.json`. Node.js 22.12 or later and an installed copy of Microsoft Edge are needed on Windows. Use npm's command-line launcher from PowerShell.

```powershell
npm.cmd ci
$zip = Read-Host "Full path to the downloaded CHROMAFORGE ZIP"
$sha = Read-Host "SHA-256 shown on the release"
node scripts/check-release.mjs "$zip" "$sha"
```

On macOS, run `npm ci` followed by `npx --no-install playwright install webkit`. Then run `node scripts/check-release.mjs "/path/to/downloaded.zip" "published-sha256"` with the real path and digest. Append `mac-coremidi` to exercise the separately installed Google Chrome, Apple SDK and an operating-system virtual MIDI source. Linux desktop owners with Microsoft Edge can run the default command. Each result names the host, browser and package digest.

The check opens a fresh browser profile, plays a pad, saves a real stereo WAV, retrieves its identical bytes after reload, and exercises the portable project in another profile. The CoreMIDI mode runs a dedicated MIDI performance. Look for the results path printed by the command under `.platform-evidence`, including `evidence.json`. Every run gets its own folder. An unsuccessful check returns an error and keeps its available diagnostics. The desktop scripts use local compute and leave publication to the release workflow.

### Check a physical MIDI controller

1. Connect your keyboard and open **Connect MIDI** in standalone Chrome or Edge. Choose the named input. Expand **Controller check**, identify your source, and choose **Start controller check**.
2. Play the same key twice at different strengths, then play and release a chord. Note attacks and paired releases should increase. The velocity range shows the softest and strongest attacks. Press and release the sustain pedal and try any pitch wheel, modulation or pressure controls available on the controller.
3. For a MIDI Learn check, pick a sound control under **MIDI Learn**, choose **Learn** and turn a knob. Move through the existing value to engage pickup. **Learned controls** records the new assignment and **Mapped controls moved** records a real change.
4. Release the keys, unplug and reconnect the same device, then play again. Check the disconnect, reconnect and post-reconnection message counts. Choosing another input finishes the original check.
5. Select **Finish controller check → Download controller report** to save the local JSON. The report contains aggregate counts and the browser's port name. It excludes raw note sequences and the system's internal port ID. The musician declares the source type because Web MIDI can expose both physical and virtual ports. Pair this report with a recorded WAV when you want an audible example.

### Check native plug-in audio on a desktop

Use 64-bit Python 3.12 matching the machine architecture. In the same Windows PowerShell terminal as the desktop example, run the following. The checker installs its pinned audio dependencies into the test environment and retrieves verified Dexed and CHOW Tape Model fixtures. The result includes rendered audio and `packaged-companion.json`.

```powershell
$env:DISTRIBUTION_DIR = Split-Path (Resolve-Path $zip)
$env:EXPECTED_ARCHIVE_SHA256 = $sha.Trim().ToLowerInvariant()
$env:EVIDENCE_DIR = Join-Path $PWD (".platform-evidence/native-windows-" + [guid]::NewGuid())
py -3.12 -m venv .platform-evidence/native-tools
& ./.platform-evidence/native-tools/Scripts/python.exe e2e/platform/native-release.py
```

On macOS or Linux, set the same three variables using the actual download folder, digest and a new evidence directory. Create the environment with `python3.12 -m venv .platform-evidence/native-tools`, then run `.platform-evidence/native-tools/bin/python e2e/platform/native-release.py`. A previously fetched copy of the platform's test plug-ins can be supplied with `--fixtures "/path/to/test/fixtures"`.

### Reproduce the Android system WebView check

The Android harness runs on a disposable Ubuntu 24.04 x86-64 host with writable KVM, Java 17, Node.js 22.12 or later, and the official Android SDK command-line tools installed in `$ANDROID_HOME`. It downloads the API 35 image and host packages, uses sudo for Linux prerequisites, and boots its own AVD on emulator port 5554. Start from a clean host with that port free. A phone-sized desktop browser uses a different input and audio stack.

From the extracted release folder, enter the location of the original ZIP and its published SHA-256 when prompted.

```bash
npm ci
read -r -p "Full path to the downloaded ZIP: " release_zip
read -r -p "Published SHA-256: " release_digest
export DISTRIBUTION_DIR="$(dirname "$(realpath "$release_zip")")"
export EXPECTED_ARCHIVE_SHA256="$release_digest"
export EVIDENCE_DIR="$(mktemp -d "$PWD/.android-evidence.XXXXXXXX")"
export RUNNER_TEMP="$(mktemp -d)" CHROMAFORGE_ANDROID_VARIANT=lean EXPECT_NATIVE_WORKFLOW=1
bash e2e/platform/android/run.sh
```

Open `evidence.json` in the printed or chosen result folder. The harness records the WebView provider and image fingerprint, native touch activity, restored project and measured WAV. `android-run-status.txt` identifies the stage reached if setup or playback failed.

These checks exercise a real audio graph and decoded sample data. Speakers, microphones, a physical phone, a hardware MIDI controller, Bluetooth paths and driver latency require separate measurements. [Playwright browser builds](https://playwright.dev/docs/browsers) · [Android WebView debugging](https://developer.chrome.com/docs/devtools/remote-debugging/webviews) · [Android emulator command line](https://developer.android.com/studio/run/emulator-commandline) · [GitHub-hosted runner specifications](https://docs.github.com/en/actions/reference/runners/github-hosted-runners)

## CHROMAFORGE 1.7.2

The frozen release commit is `1df84e1a0747ddda22633098a7a017441b0a11f5`. Its 480-member ZIP is 1,794,733 bytes and its SHA-256 is `7f84fbc81923ac4a34693143d0e50a97c6403fd8d20fda192a90d974c9ca9d5f`. The Linux Chrome and Edge jobs each passed 255 unit checks and 169 production-browser tests. [Release matrix](https://github.com/CyberBASSLord-666/CHROMAFORGE/actions/runs/46012567343)

| System | Observed results |
| --- | --- |
| Windows Server 2025, Edge 158.0.4370.33 | Recorded and recovered 48,384 stereo frames at 44.1 kHz. RMS was 0.081954. A clean profile imported and played a three-track, four-section project. [Windows job](https://github.com/CyberBASSLord-666/CHROMAFORGE/actions/runs/46012567343/job/140559016208) |
| macOS 15 ARM64, Playwright WebKit 27.2 | Recorded and recovered 39,296 stereo frames at 48 kHz. RMS was 0.091631. A clean profile imported and played the project. [WebKit job](https://github.com/CyberBASSLord-666/CHROMAFORGE/actions/runs/46012567343/job/140559016166) |
| macOS 15 ARM64, Chrome 158.0.8127.37 and Apple CoreMIDI | A native virtual source delivered channel 3 notes, velocity, pedal and CC74. Channel 1 was filtered. Disconnecting cleared sustained voices, and reconnecting and reloading retained the learned control. The two 48 kHz captures contained 161,536 and 102,912 stereo frames. Physical MIDI hardware was unavailable. [CoreMIDI job](https://github.com/CyberBASSLord-666/CHROMAFORGE/actions/runs/46012567343/job/140559016115) |
| Android 15 API 35, AOSP system WebView 124.0.6367.219 | The full-motion run completed the held-pad WAV, identical recovery, demo and named-project checks in one fresh guest. A second guest exercised the same workflow with the OS reduced-motion preference enabled and captured 671,360 stereo frames at 48 kHz with RMS 0.039592. Both runs used the precise frozen ZIP. [Full motion](https://github.com/CyberBASSLord-666/CHROMAFORGE/actions/runs/46017446308) · [System reduced motion](https://github.com/CyberBASSLord-666/CHROMAFORGE/actions/runs/46017672536) |

The original Android harness timed out waiting five seconds for its Audio on button and its release job skipped publication. The separate promotion check verified each original job status, the native records, the corrected Android run on identical bytes and the recorded waveform. It then tagged the original commit and downloaded the published ZIP for a byte comparison. The GitHub Releases API supplied the same SHA-256 and size for asset `800859200`. This source follow-up keeps the validated device checker for future releases. [Original Android job](https://github.com/CyberBASSLord-666/CHROMAFORGE/actions/runs/46012567343/job/140559016083) · [Readback](https://github.com/CyberBASSLord-666/CHROMAFORGE/actions/runs/46018441729) · [Release](https://github.com/CyberBASSLord-666/CHROMAFORGE/releases/tag/v1.7.2)
