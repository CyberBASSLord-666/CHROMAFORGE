#!/usr/bin/env python3
"""Measure WAVs downloaded by the production UI. Usage: python scripts/timeline-null.py DIRECTORY"""
import argparse
import hashlib
import json
import math
from pathlib import Path

import numpy as np
import scipy
from scipy.io import wavfile
from scipy.signal import correlate, correlation_lags

CASES = {"stereo": (2, 0), "mono-center": (1, 0), "mono-left": (1, -1), "mono-right": (1, 1), "stereo-silent-edges": (2, 0)}

def pcm(path):
    rate, data = wavfile.read(path)
    if data.dtype == np.int16:
        values = data.astype(np.float64) / 32768
    elif data.dtype == np.float32:
        values = data.astype(np.float64)
    else:
        raise ValueError(f"Unexpected encoding {data.dtype} in {path}")
    return rate, values.reshape(len(data), -1), str(data.dtype)

def residual(actual, expected):
    diff = actual - expected
    rms = np.sqrt(np.mean(diff * diff, axis=0))
    peak = np.max(np.abs(diff), axis=0)
    as_db = lambda a: [round(20 * math.log10(x), 5) if x else "-inf" for x in a]
    return {"different": np.count_nonzero(diff, axis=0).tolist(), "peak_dBFS": as_db(peak), "rms_dBFS": as_db(rms)}

def analyze(root):
    report = {"numpy": np.__version__, "scipy": scipy.__version__, "cases": {}}
    for name, (channels, pan) in CASES.items():
        path = root / f"{name}-source.wav"
        rate, one, source_type = pcm(path)
        if rate != 44100 or len(one) != 88200 or one.shape[1] != channels or source_type != "int16":
            raise ValueError(f"Unexpected source format for {name}")
        # Equal-power mono center attenuation is explicitly accounted for. Stereo center is identity.
        direct = np.repeat(one, 2, axis=1) if channels == 1 else one
        if channels == 2:
            gain = np.ones(2)
        else:
            a = (pan + 1) * np.pi / 4
            gain = {1: np.array([0., 1.]), -1: np.array([1., 0.])}.get(pan, np.array([np.cos(a), np.sin(a)]))
        frames = len(one)
        fade_frames = round(rate * .006)
        x = np.arange(frames, dtype=np.float64)
        shape = np.minimum(1, np.minimum(x, frames - 1 - x) / fade_frames)
        fade = .5 - .5 * np.cos(np.pi * shape)
        plain = (direct * gain).astype(np.float32).astype(np.float64)
        model = (direct * gain * fade[:, None]).astype(np.float32).astype(np.float64)
        inner = slice(fade_frames, frames - fade_frames)
        case = {"source_sha256": hashlib.sha256(path.read_bytes()).hexdigest(), "frames": frames,
                "rate_hz": rate, "outer_fade_frames_per_end": fade_frames, "expected_gain": gain.tolist()}
        for kind in ["stem", "mix"]:
            sample_rate, actual, encoding = pcm(root / f"{name}-{kind}.wav")
            if actual.shape != (frames, 2) or sample_rate != rate or encoding != ("float32" if kind == "stem" else "int16"):
                raise ValueError(f"Wrong output grid or encoding: {name} {kind}")
            expected = model
            panned = plain
            if kind == "mix":
                quantize = lambda v: np.clip(np.floor(v * 32768 + .5), -32768, 32767) / 32768
                expected, panned = quantize(model), quantize(plain)
            lags = []
            for ch in range(2):
                if np.any(actual[:, ch]) and np.any(direct[:, ch]):
                    corr = correlate(actual[:, ch], direct[:, ch], method="fft")
                    lags.append(int(correlation_lags(frames, frames)[np.argmax(corr)]))
                else:
                    lags.append(None)
            case[kind] = {"encoding": encoding, "best_lag_samples": lags,
                          "direct_source_whole": residual(actual, direct),
                          "direct_source_interior": residual(actual[inner], direct[inner]),
                          "panned_unfaded_whole": residual(actual, panned),
                          "panned_unfaded_interior": residual(actual[inner], panned[inner]),
                          "pan_and_fade_model_whole": residual(actual, expected)}
        report["cases"][name] = case
    return report

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, help="Playwright output directory, or its neutrality subdirectory")
    parser.add_argument("--check", action="store_true", help="Exit unsuccessfully on any residual against the complete pan, fade and encoding model, or any observed channel lag")
    args = parser.parse_args()
    root = args.directory
    if not (root / "stereo-source.wav").is_file():
        found = list(root.glob("**/neutrality/stereo-source.wav"))
        if len(found) != 1:
            parser.error("Expected a single exported set of source and output files")
        root = found[0].parent
    result = analyze(root)
    print(json.dumps(result, indent=2, allow_nan=False))
    if args.check:
        for case in result["cases"].values():
            for kind in ("stem", "mix"):
                output = case[kind]
                if any(output["pan_and_fade_model_whole"]["different"]) or any(
                    value not in (None, 0) for value in output["best_lag_samples"]
                ):
                    raise SystemExit(1)
