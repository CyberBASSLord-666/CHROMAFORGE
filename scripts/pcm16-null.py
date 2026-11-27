#!/usr/bin/env python3
"""Independently decode the WAVs emitted by tests/pcm16-writers.test.ts."""
import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
from scipy.io import wavfile

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("directory", type=Path)
parser.add_argument("--check", action="store_true")
args = parser.parse_args()
codes = np.arange(-32768, 32768, dtype=np.int32)
both = np.stack((codes, codes[::-1]), axis=1)
guards = np.array([1, -1, 1.25, -1.25, .5/32768, -.5/32768, 1.5/32768, -1.5/32768, 0])
integers = np.array([32767, -32768, 32767, -32768, 1, 0, 2, -1, 0])
report = {}
for name in ("master-capture", "studio-pcm-mix", "studio-float-stem", "timeline-take", "studio-mic-sample"):
    rate, data = wavfile.read(args.directory / (name + ".wav"))
    channels = 1 if name == "studio-mic-sample" else 2
    floating = name == "studio-float-stem"
    raw = data.reshape(-1, channels)
    if rate != 48000 or raw.shape != (65545, channels) or raw.dtype != (np.float32 if floating else np.int16):
        raise ValueError("Wrong WAV format in " + name)
    normalized = raw[:65536].astype(np.float64) * (32768 if floating else 1)
    error = normalized - both[:, :channels]
    g = guards if floating else integers
    wanted = np.stack((g, g[::-1]), axis=1)[:, :channels]
    report[name] = {"frames": len(raw), "channels": channels,
                    "wrong_lattice_samples": np.count_nonzero(error, axis=0).tolist(),
                    "peak_error_lsb": np.max(abs(error), axis=0).tolist(),
                    "mean_error_lsb": np.mean(error, axis=0).tolist(),
                    "wrong_guard_samples": np.count_nonzero(raw[65536:] != wanted, axis=0).tolist(),
                    "pcm_sha256": hashlib.sha256(raw.tobytes()).hexdigest()}
print(json.dumps(report, indent=2))
if args.check and any(any(item["wrong_lattice_samples"]) or any(item["wrong_guard_samples"]) for item in report.values()):
    raise SystemExit(1)
