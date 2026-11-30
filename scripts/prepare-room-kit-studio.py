"""Build the full-resolution CC0 Studio Room Kit ZIP for an external SFZ sampler.

Use Python 3.12, NumPy, SciPy, FFmpeg and FFprobe. The compact factory kit's
pinned source manifest verifies each FLAC. An existing source cache works
offline; missing recordings are fetched from the pinned revision with curl.
"""
import argparse
import hashlib
from importlib import import_module
import io
import json
from pathlib import Path
import subprocess
import tempfile
import wave
import zipfile

import numpy as np

compact = import_module("prepare-room-kit")
RATE = 48000
ARCHIVE = "Studio-Room-Kit-Studio-Sources.zip"
EXPECTED_SHA256 = "495ba00c73a3f0943e65467ab95ae241455eb2197d8c867a4f9c27e84b9415d9"
SOURCE_BANK = Path(__file__).resolve().parents[1] / "public/multisamples/studio-room-kit"

README = '''STUDIO ROOM KIT — STUDIO SOURCES

Load Studio Room Kit.sfz in a stereo SFZ sampler for a ready-to-play kit.
Mixed WAVs are 48 kHz / 24-bit stereo. They preserve the complete recorded
decays and the overhead image, including the original room spill.
Soft and accented strikes load on all 13 keys. The main kick, center snare
and closed hat alternate between two performances in each velocity layer.
The three hi-hat articulations share a mute group in the SFZ map.

To build a mix yourself, drag a take from Microphones/overheads into a DAW.
For shell hits, add its identically named file from Microphones/close.
Align the file starts. The raw WAVs preserve every decoded source PCM frame,
the common time reference, original channel count, level and resolution.
The stereo mixes blend the raw perspectives at their captured phase,
trim pre-hit silence for playing, and set percussion-appropriate gain.
The upstream source contains natural ambience through the end of each file.

MIDI: 35 alt kick, 36 kick, 37 cross-stick, 38 snare, 40 rimshot, 42 closed
hat, 43 low tom, 44 pedal hat, 46 open hat, 48 high tom, 49 crash, 51 ride,
53 ride bell. Velocity 1–78 is the softer layer, 79–127 the accented layer.

Recorded performance: Austin McMahon at Virtuosity Musical Instruments,
Boston, for Versilian Studios' Virtuosity Drums. Used under CC0 1.0.
https://versilian-studios.com/virtuosity-drums/
See LICENSE.txt and sources.json for license, recording paths and hashes.
'''


def wav_bytes(pcm, channels):
    stream = io.BytesIO()
    with wave.open(stream, "wb") as wav:
        wav.setparams((channels, 3, RATE, 0, "NONE", "not compressed"))
        wav.writeframes(pcm)
    return stream.getvalue()


def decode_microphone(source):
    stream = json.loads(subprocess.check_output([
        "ffprobe", "-loglevel", "error", "-select_streams", "a:0",
        "-show_entries", "stream=channels,sample_rate,bits_per_raw_sample",
        "-of", "json", str(source),
    ]))["streams"][0]
    channels = int(stream["channels"])
    if (int(stream["sample_rate"]), int(stream["bits_per_raw_sample"])) != (RATE, 24):
        raise ValueError(f"Expected a 48 kHz 24-bit recording: {source}")
    pcm = subprocess.check_output([
        "ffmpeg", "-v", "error", "-i", str(source), "-c:a", "pcm_s24le", "-f", "s24le", "-",
    ])
    octets = np.frombuffer(pcm, np.uint8).reshape(-1, 3).astype(np.int32)
    unsigned = octets[:, 0] | (octets[:, 1] << 8) | (octets[:, 2] << 16)
    signed = (unsigned ^ 0x800000) - 0x800000
    return wav_bytes(pcm, channels), signed.reshape(-1, channels) / 8388608


def render_mix(microphones, blend, peak):
    signal = microphones[0].copy()
    if signal.shape[1] != 2:
        raise ValueError("Expected stereo overheads.")
    if len(microphones) == 2:
        close = microphones[1]
        if len(close) != len(signal) or close.shape[1] not in (1, 2):
            raise ValueError("The close microphone and overheads have incompatible layouts.")
        signal = signal * (1 - blend) + close * blend
    onset = np.flatnonzero(np.max(abs(signal), axis=1) > max(.00002, abs(signal).max() * .006))[0]
    signal = signal[max(0, onset - 44):]
    signal *= peak / np.max(abs(signal))
    signal[:8] *= np.linspace(0, 1, 8)[:, None]
    signal[-240:] *= np.linspace(1, 0, 240)[:, None]
    values = np.rint(np.clip(signal, -1, 1 - 2**-23) * 8388608).astype(np.int32).reshape(-1)
    pcm = np.stack([values, values >> 8, values >> 16], axis=1).astype(np.uint8).tobytes()
    return wav_bytes(pcm, 2), len(signal)


def member(archive, path, data):
    info = zipfile.ZipInfo(path, (2026, 1, 1, 0, 0, 0))
    info.create_system = 3
    info.external_attr = 0o100644 << 16
    archive.writestr(info, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=4)


def build_archive(path, cache):
    source = json.loads((SOURCE_BANK / "sources.json").read_text(encoding="utf-8"))
    if source["revision"] != compact.REV:
        raise ValueError("The compact source manifest and kit recipe reference different revisions.")
    blobs = {r["path"]: r["gitBlob"] for take in source["takes"] for r in take["sources"]}
    rows = []
    sfz = ["<global> ampeg_attack=0.0001 ampeg_sustain=100 loop_mode=one_shot"]
    with zipfile.ZipFile(path, "w") as archive:
        for key, name, stem, mic, blend, _, peak, soft, loud in compact.PADS:
            for layer, low, high, takes in [(1, 1, 78, soft), (2, 79, 127, loud)]:
                for alternate, take in enumerate(takes, 1):
                    filename = f"{key}-{name}-{layer}-{alternate}.wav"
                    audio, recordings = [], []
                    for index, upstream in enumerate(compact.paths_for(stem, take, mic)):
                        wav, signal = decode_microphone(compact.get_file(upstream, blobs, cache))
                        audio.append(signal)
                        perspective = "close" if index else "overheads"
                        output = f"Microphones/{perspective}/{filename}"
                        member(archive, output, wav)
                        recordings.append(dict(
                            wav=output, upstream=upstream, gitBlob=blobs[upstream],
                            sha256=compact.digest(wav), frames=len(signal), channels=signal.shape[1],
                        ))
                    mixed, frames = render_mix(audio, blend, peak * (.77 if layer == 1 else 1))
                    output = "Mixed/" + filename
                    member(archive, output, mixed)
                    rows.append(dict(
                        note=key, layer=layer, alternate=alternate, mix=output,
                        sha256=compact.digest(mixed), frames=frames, closeBlend=blend, recordings=recordings,
                    ))
                    region = f"<region> sample={output} key={key} lovel={low} hivel={high}"
                    if len(takes) > 1:
                        region += f" seq_length={len(takes)} seq_position={alternate}"
                    if key in (42, 44, 46):
                        region += " group=1 off_by=1 off_mode=fast"
                    sfz.append(region)
        member(archive, "Studio Room Kit.sfz", ("\n".join(sfz) + "\n").encode())
        member(archive, "README.txt", README.encode())
        member(archive, "LICENSE.txt", (SOURCE_BANK / "LICENSE.txt").read_bytes())
        provenance = dict(revision=compact.REV, upstream=source["upstream"], license="CC0-1.0", takes=rows)
        member(archive, "sources.json", (json.dumps(provenance, indent=2) + "\n").encode())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cache", type=Path, help="Working cache of original Virtuosity Drums FLACs")
    parser.add_argument("output", type=Path, help="Directory for the standalone Studio edition ZIP")
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    destination = args.output / ARCHIVE
    with tempfile.TemporaryDirectory(dir=args.output) as staging:
        archive = Path(staging) / ARCHIVE
        build_archive(archive, args.cache)
        with archive.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        if digest != EXPECTED_SHA256:
            raise SystemExit(f"Unexpected archive SHA-256 {digest}; expected {EXPECTED_SHA256}.")
        archive.replace(destination)
    print(f"{digest}  {destination} ({destination.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
