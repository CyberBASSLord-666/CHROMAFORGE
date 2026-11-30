# Separate a recording into four editable tracks

CHROMAFORGE's optional desktop separator estimates drums, bass, vocals, and the remaining instruments from one mixed recording. It writes four stereo, 32-bit floating-point WAVs. Each begins at the recording's sample zero and has its original sample rate and frame count. You can drag the files into another DAW or import all four onto the CHROMAFORGE Timeline.

## First-time setup

1. Download and extract the full CHROMAFORGE desktop release. Install 64-bit Python 3.11 or 3.12. Close memory-intensive applications before a long separation.
2. Open a terminal in the extracted project folder. Create an isolated environment and install the optional CPU audio tools. On Windows, use PowerShell:

   ```powershell
   py -3.12 -m venv .chroma-separate
   .\.chroma-separate\Scripts\python.exe -m pip install -r native/requirements-separation.txt
   .\.chroma-separate\Scripts\python.exe native/separate_stems.py
   ```

   On macOS or Linux:

   ```sh
   python3 -m venv .chroma-separate
   .chroma-separate/bin/python -m pip install -r native/requirements-separation.txt
   .chroma-separate/bin/python native/separate_stems.py
   ```

3. In **Separate a recording**, choose **Install models**. The one-time 103 MB download comes from the model authors' Zenodo record. The installer verifies the ZIP and the SHA-256 of each network. For a computer disconnected from the internet, download **onnx_B.zip** onto another device and choose **Install from ZIP…**. Python and its dependencies must already be installed. [Official model download](https://zenodo.org/records/6513062)
4. The verified models stay under `~/.chromaforge/models/kuielab-mdx-b-6513062` in your user directory. Subsequent separation runs read local files. Audio is never uploaded.

## Your first separation

1. Choose **Choose recording…** and select a mono or stereo WAV, AIFF or FLAC. Choose the directory for the results. A recording named `My Song.wav` produces a new folder named `My Song Stems`.
2. The status shows the current instrument and percentage. CPU processing can take several times the recording's duration. You may choose **Cancel** or close the window. After an ordinary cancellation, the partially written WAVs are removed and you can start again.
3. When processing finishes, open CHROMAFORGE and choose **Timeline**. Place the cursor where the recording should start. Choose **Import aligned WAV stems** and select all four WAVs together. If the original recording is already on a track, mute it before auditioning the estimates.
4. Solo each lane, trim a clip, draw a volume envelope, or use the mixer. Save a portable project with audio when moving the arrangement to another computer.

| Output | Content |
| --- | --- |
| 01 Drums.wav | Estimated kit and percussion |
| 02 Bass.wav | Estimated bass instruments |
| 03 Other.wav | Remaining instruments such as guitar and piano |
| 04 Vocals.wav | Estimated singing and voice |

Listen for bleed, softened transients, missing high frequencies and artifacts, especially in quiet or unusual material. The four independent predictions may sum differently from the input mix. Use the original microphone recordings or DAW stems when exact isolation or reconstruction matters.

## Command line

Use the Python executable from the environment you created above in place of `python`.

```sh
python native/separate_stems.py --install-models
python native/separate_stems.py "My Song.wav" --output "My Song Stems"
```

For an offline model installation:

```sh
python native/separate_stems.py --install-models --archive "onnx_B.zip"
```

Use `--model-dir "/path/to/models"` on both commands for a custom cache. Press **Ctrl+C** to cancel a terminal run. The command refuses an existing destination. Pick a fresh folder or a different name for a second pass.

## Troubleshooting

- **A Python module is missing.** Use the same environment's Python for both installation and processing. The separator requires NumPy, SciPy, ONNX Runtime, soundfile and soxr. On systems without the Tk window toolkit, use the command line.
- **Model install failed or was interrupted.** Retry **Install models** or use the official Track B archive. A fresh install repairs any missing or damaged weight file. Track A weights and unrelated ZIPs have different hashes and are rejected.
- **The model stopped.** Close other memory-intensive apps, free disk space and try again. Each instrument is processed in a separate CPU worker. Splitting long source files into musically useful sections also shortens the wait.
- **The chosen file cannot be read.** Export a mono or stereo PCM or floating-point WAV at 8–192 kHz. Downmix surround sources explicitly before separating.
- **There is insufficient space.** Four stereo float WAVs together use about 85 MB per minute at 44.1 kHz or 92 MB per minute at 48 kHz. The temporary workspace also needs two stereo 44.1 kHz files. The desktop tool enforces the empty Timeline project's 1.75 GiB media limit. An existing project may have less space remaining.
- **The computer lost power.** Completed output appears as one folder. After confirming no job is active, incomplete hidden folders beginning with `.chroma-stems-` in your chosen parent directory can be removed. If a publish lock remains, remove the hidden `.<output-name>.chroma-publish` file before retrying.

## Model credits and measured results

The unchanged KUIELab-MDX-Net Track B ONNX weights are by Minseok Kim, Woosung Choi, Jaehwa Chung, Daewon Lee and Soonyoung Jung, licensed under CC BY 4.0. CHROMAFORGE runs the authors' four time-frequency networks with a new local CPU implementation. The original challenge submission also used a separate waveform model and blend stage. [Weights, authors and license](https://zenodo.org/records/6513062) · [Attribution 4.0 terms](https://creativecommons.org/licenses/by/4.0/) · [Authors' inference implementation](https://github.com/kuielab/mdx-net-submission/tree/leaderboard_B)

We measured improvement in scale-invariant signal-to-distortion ratio (SI-SDR), in decibels, against the original sum of independent reference tracks. Higher values mean closer agreement with that instrument's actual recording. The three sung excerpts are the first three test entries in the official MUSDB18 seven-second archive. The acoustic trio uses independent recorded room drums, upright piano and pizzicato bass played through the CHROMAFORGE Studio Source SFZ packs. No benchmark recordings are included in the release. [MUSDB excerpt documentation](https://sigsep.github.io/sigsep-mus-db/)

| Evaluation excerpt | Drums | Bass | Other | Vocals |
| --- | ---: | ---: | ---: | ---: |
| Cristina Vane · So Easy | +12.1 | +10.6 | +11.3 | +21.2 |
| Louis Cressy Band · Good Time | +12.6 | +16.0 | +10.5 | +16.1 |
| Secretariat · Borderline | +12.8 | +13.3 | +7.5 | +11.7 |
| Original acoustic trio | +3.3 | −1.6 | +16.1 | No vocal source |

On the acoustic trio, the bass estimate scored below the unseparated mixture. Use solo listening and the original performance to judge each result. CPU timing, available memory and separation quality vary by recording and machine.

The machine-readable results with per-stem hashes are in `docs/evidence/offline-stem-separation.json`. To repeat the three published excerpt tests, install FFmpeg, obtain `MUSDB18-7-STEMS.zip` from the official musdb v0.4.0 release, and use the same Python environment:

```sh
python scripts/verify-stem-separation.py MUSDB18-7-STEMS.zip "/path/to/verified/models" qualification.json
```
