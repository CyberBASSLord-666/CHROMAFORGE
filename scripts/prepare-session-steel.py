"""Recreate the shipped guitar WAVs from the Meta Open Sound 1.0.0 master ZIP.

Usage: python3 scripts/prepare-session-steel.py /path/to/meta-open-sound-meta-steel-guitar-wav.zip
Build dependencies: numpy 2.3.5 and scipy 1.17.0. The browser uses the ready-made PCM files.
"""
import hashlib
import io
import json
import sys
import tempfile
import warnings
import zipfile
from pathlib import Path

import numpy as np
from scipy.io import wavfile
from scipy.signal import resample_poly


BANK = Path(__file__).resolve().parents[1] / "public/multisamples/steel-session"


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def prepare(source):
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", wavfile.WavFileWarning)  # Original WAVs include studio metadata.
        rate, stereo = wavfile.read(io.BytesIO(source))
    if rate != 48_000 or stereo.dtype != np.int32 or stereo.ndim != 2 or stereo.shape[1] != 2:
        raise ValueError("Expected a 48 kHz, two-channel 24-bit source")
    if np.any(stereo & 255):
        raise ValueError("Expected left-aligned 24-bit PCM")
    mono = stereo.mean(axis=1) / 2**31
    threshold = max(0.001, 0.025 * np.max(np.abs(mono)))
    crossings = np.flatnonzero(np.abs(mono) > threshold)
    if not crossings.size:
        raise ValueError("Sample has no audible attack")
    # Retain three milliseconds before the pick attack. Preserve the relative levels of every take.
    start = max(0, int(crossings[0]) - 144)
    mono = mono[start:]
    hop = rate // 20
    windows = mono[:len(mono) // hop * hop].reshape(-1, hop)
    audible = np.flatnonzero(np.sqrt(np.mean(windows**2, axis=1)) > 0.001)
    if not audible.size:
        raise ValueError("No 50 ms window above -60 dBFS RMS")
    end = int(np.clip((audible[-1] + 1) * hop + 16_800, 129_600, 336_000))
    output = resample_poly(mono[:end], 1, 2, window=("kaiser", 9.0))
    # Sub-millisecond attack taper avoids a step when the upstream edit begins above zero.
    output[:12] *= 0.5 - 0.5 * np.cos(np.linspace(0.0, np.pi, 12))
    tail = min(8_400, len(output))
    output[-tail:] *= 0.5 + 0.5 * np.cos(np.linspace(0.0, np.pi, tail))
    pcm = np.rint(np.clip(output, -1, 32767 / 32768) * 32768).astype(np.int16)
    stream = io.BytesIO()
    wavfile.write(stream, 24_000, pcm)
    return stream.getvalue()


def main(archive):
    manifest = json.loads((BANK / "source-map.json").read_text())
    with zipfile.ZipFile(archive) as z, tempfile.TemporaryDirectory(dir=BANK) as tmp:
        dest = Path(tmp)
        entries = {Path(name).name: name for name in z.namelist()}
        for item in manifest["takes"]:
            source = z.read(entries[item["upstreamWav"]])
            if sha256(source) != item["upstreamSha256"]:
                raise ValueError(f'Source hash mismatch for {item["upstreamWav"]}')
            wav = prepare(source)
            if sha256(wav) != item["shippedSha256"]:
                raise ValueError(f'Output hash mismatch for {item["file"]}')
            (dest / item["file"]).write_bytes(wav)
        for file in dest.iterdir():
            file.replace(BANK / file.name)
    print(f'Rebuilt {len(manifest["takes"])} verified guitar takes.')


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    main(Path(sys.argv[1]))
