"""Run the desktop inference command against three published multitrack excerpts; emit a local JSON receipt.

Usage: python scripts/verify-stem-separation.py MUSDB18-7-STEMS.zip ~/.chromaforge/models/kuielab-mdx-b-6513062 result.json
Requires FFmpeg on PATH and native/requirements-separation.txt. Benchmark recordings stay in a temporary directory.
"""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import zipfile

import numpy as np
import soundfile as sf

ROLES = ("drums", "bass", "other", "vocals")
ARCHIVE_SHA256 = "365f66acffc57282e474a4c24b32afec3678258c50b8d45646ac849b0a287df3"
OFFICIAL_ARCHIVE = "https://github.com/sigsep/sigsep-mus-db/releases/download/v0.4.0/MUSDB18-7-STEMS.zip"
EXCERPTS = ("Cristina Vane - So Easy", "Louis Cressy Band - Good Time", "Secretariat - Borderline")


def sha(path):
    digest = hashlib.sha256()
    with path.open("rb") as source:
        while block := source.read(1024 ** 2):
            digest.update(block)
    return digest.hexdigest()


def si_sdr(reference, estimate):
    """Zero-mean SI-SDR with L/R jointly vectorized, no temporal shift or alignment fitting."""
    s = reference.flatten().astype(np.float64)
    y = estimate.flatten().astype(np.float64)
    s -= s.mean()
    y -= y.mean()
    projected = s * (s @ y) / (s @ s)
    return float(10 * np.log10((projected @ projected) / np.sum((y - projected) ** 2)))


def measure(reference, mix, path):
    audio, rate = sf.read(str(path), dtype="float32", always_2d=True)
    info = sf.info(str(path))
    if rate != 44100 or audio.shape != reference.shape or info.subtype != "FLOAT" or not np.isfinite(audio).all():
        raise ValueError(f"Invalid or misaligned floating-point output: {path}")
    baseline = si_sdr(reference, mix)
    estimate = si_sdr(reference, audio)
    return {
        "frames": len(audio), "sampleRate": rate, "channels": audio.shape[1], "subtype": info.subtype,
        "mixtureSiSdrDb": round(baseline, 3), "estimateSiSdrDb": round(estimate, 3),
        "improvementDb": round(estimate - baseline, 3), "wavSha256": sha(path),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("musdb_zip", type=Path)
    parser.add_argument("model_dir", type=Path)
    parser.add_argument("report", type=Path)
    args = parser.parse_args()
    if sha(args.musdb_zip) != ARCHIVE_SHA256:
        parser.error("Supply the official MUSDB18-7-STEMS.zip archive.")
    separator = Path(__file__).resolve().parents[1] / "native" / "separate_stems.py"
    results = {}
    with tempfile.TemporaryDirectory(prefix="chroma-benchmark-") as td, zipfile.ZipFile(args.musdb_zip) as archive:
        temp = Path(td)
        for name in EXCERPTS:
            encoded = temp / "reference.mp4"
            encoded.write_bytes(archive.read("test/" + name + ".stem.mp4"))
            sources = {}
            for index, role in enumerate(ROLES, 1):
                raw = subprocess.check_output([
                    "ffmpeg", "-loglevel", "error", "-i", str(encoded), "-map", f"0:a:{index}",
                    "-ac", "2", "-ar", "44100", "-f", "f32le", "-",
                ])
                sources[role] = np.frombuffer(raw, "<f4").reshape(-1, 2)
            mix = sum(sources.values())
            mixed = temp / "reference-sum.wav"
            sf.write(str(mixed), mix, 44100, subtype="FLOAT")
            output = temp / (name + " estimates")
            subprocess.run([
                sys.executable, str(separator), "--model-dir", str(args.model_dir), str(mixed), "--output", str(output)
            ], check=True)
            results[name] = {
                role: measure(sources[role], mix, output / f"{index:02} {role.capitalize()}.wav")
                for index, role in enumerate(ROLES, 1)
            }
    args.report.write_text(json.dumps({
        "source": OFFICIAL_ARCHIVE, "archiveSha256": ARCHIVE_SHA256,
        "metric": "Joint stereo zero-mean SI-SDR, no delay fitting, exact sum of independent reference tracks",
        "excerpts": results,
    }, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
