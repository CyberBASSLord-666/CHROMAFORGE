"""Rebuild the two pitched Recording Room sample packs from pinned VSCO recordings.

Run python3 scripts/prepare-recording-room.py /path/to/VSCO-2-CE
at source commit 440300901dfe9275fd84e0b7763af1f8443ae62e.
The source may also be a directory containing the selected upstream WAV basenames.
Pass --studio-dir DIRECTORY to also export full-resolution, original stereo SFZ packs.
Build dependencies: NumPy 2.3.5, SciPy 1.17.0. Playback needs neither.
"""

import argparse
import hashlib
import io
import json
import warnings
import zipfile
from pathlib import Path

import numpy as np
from scipy.io import wavfile
from scipy.signal import resample_poly

ROOT = Path(__file__).resolve().parents[1]


def digest(data):
    return hashlib.sha256(data).hexdigest()


def shape_recording(data, take, gain_db):
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", wavfile.WavFileWarning)
        rate, source = wavfile.read(io.BytesIO(data))
    if rate != 44100 or source.ndim != 2 or source.shape[1] != 2 or source.dtype.kind != "i":
        raise ValueError("Expected a stereo 44.1 kHz PCM source.")
    mono = source.mean(axis=1) / (2 ** (source.dtype.itemsize * 8 - 1))
    peak = np.max(np.abs(mono))
    crossings = np.flatnonzero(np.abs(mono) >= max(0.00003, peak * 0.016))
    if not crossings.size:
        raise ValueError("Recording has no attack.")
    start = max(0, int(crossings[0]) - round(rate * 0.002))
    end = start + round(rate * take["seconds"])
    signal = resample_poly(mono[start:end], 1, 2, window=("kaiser", 9.0))
    # Retain the microphone attack and original decay; fade the compact edition to zero.
    signal[:6] *= 0.5 - 0.5 * np.cos(np.linspace(0, np.pi, 6))
    tail = min(len(signal) // 3, round(22050 * (0.62 if take["upstreamPath"].startswith("Keys/") else 0.24)))
    signal[-tail:] *= 0.5 + 0.5 * np.cos(np.linspace(0, np.pi, tail))
    signal *= 10 ** ((take["gainDb"] + gain_db) / 20)
    if max(np.abs(signal)) >= 1:
        raise ValueError(f'Clipped output for {take["file"]}.')
    pcm = np.rint(signal * 32767).astype(np.int16)
    output = io.BytesIO()
    wavfile.write(output, 22050, pcm)
    return output.getvalue()


def build_bank(source, bank):
    bank_id = bank["id"]
    folder = ROOT / "public/multisamples" / bank_id
    manifest = json.loads((folder / "source-map.json").read_text())
    files = {}
    for take in manifest["takes"]:
        path = source / take["upstreamPath"]
        if not path.exists():
            path = source / Path(take["upstreamPath"]).name
        upstream = path.read_bytes()
        if digest(upstream) != take["upstreamSha256"]:
            raise ValueError(f"Upstream hash mismatch for {path.name}.")
        audio = shape_recording(upstream, take, manifest["collectionGainDb"])
        if digest(audio) != take["shippedSha256"]:
            raise ValueError(f'Output hash mismatch for {take["file"]}.')
        files["samples/" + take["file"]] = audio
    for name, audio in files.items():
        (folder / Path(name).name).write_bytes(audio)

    regions = [f'// {bank["name"]}', '// C4 = MIDI 60. All velocities are MIDI 1–127.', '']
    for zone in bank["zones"]:
        for position, path in enumerate(zone["files"], 1):
            options = [
                "<region>",
                f'lokey={zone["lowKey"]} hikey={zone["highKey"]} pitch_keycenter={zone["root"]}',
                f'lovel={zone["lowVelocity"]} hivel={zone["highVelocity"]} loop_mode=no_loop',
            ]
            if len(zone["files"]) > 1:
                options.append(f'seq_length={len(zone["files"])} seq_position={position}')
            options.append("sample=samples/" + Path(path).name)
            regions.append(" ".join(options))
    files[bank["name"] + ".sfz"] = ("\n".join(regions) + "\n").encode()
    files["source-map.json"] = (folder / "source-map.json").read_bytes()
    files["LICENSE.txt"] = (ROOT / "public/licenses/vsco-2-cc0.txt").read_bytes()
    files["Read me.txt"] = (
        f'{bank["name"]} | CHROMAFORGE Recording Room\n\n{bank["description"]}\n\n'
        'Open the SFZ in a compatible sampler with the samples folder beside it. In CHROMAFORGE, '
        'choose the preset by name or open Design > Sample instrument to load the pack. '
        'The individual WAVs are mono, 16-bit PCM at 22,050 Hz.\n\n'
        'Source: Versilian Studios Chamber Orchestra 2: Community Edition. Recordings credited by '
        'the collection to Sam Gossner and Simon Dalzell. Sample cutting by Elan Hickler / Soundemote. '
        'https://versilian-studios.com/vsco-community/\n'
        'Released under CC0 1.0 Universal. See LICENSE.txt for the complete dedication. '
        'This compact edition selects, aligns, folds to mono, resamples, levels, tapers and remaps '
        'the recordings. The SFZ map is also released under CC0 1.0. '
        'source-map.json identifies every upstream file, root, revision and digest.\n'
    ).encode()
    # Fixed metadata makes packs verifiable across repeated release builds.
    target = ROOT / "public/sample-packs" / (bank_id + ".zip")
    target.parent.mkdir(exist_ok=True)
    with zipfile.ZipFile(target, "w") as archive:
        for name, data in sorted(files.items()):
            entry = zipfile.ZipInfo(name, (2000, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, data, zipfile.ZIP_DEFLATED, compresslevel=6)
    print(f'{bank["name"]}: {len(manifest["takes"])} verified recordings, {target.stat().st_size:,} ZIP bytes.')



def build_studio_bank(source, bank, destination):
    folder = ROOT / "public/multisamples" / bank["id"]
    manifest = json.loads((folder / "source-map.json").read_text())
    takes = {take["file"]: take for take in manifest["takes"]}
    provenance = {k: manifest[k] for k in (
        "instrument", "collection", "sourceRepository", "sourceCommit", "upstreamPitchMap", "sourceLicense"
    )}
    provenance["format"] = "Original stereo PCM WAV, 44,100 Hz, 16-bit. SHA-256 covers all original bytes."
    provenance["takes"] = []
    sfz = [f'// {bank["name"]} — Studio Source', '<global> loop_mode=no_loop', '']
    destination.mkdir(parents=True, exist_ok=True)
    title = bank["name"].replace(" ", "-") + "-Studio-Source"
    output = destination / (title + ".zip")

    # Store pinned, original WAV bytes. Offsets, balancing and key maps are nondestructive SFZ data.
    def entry(archive, name, data):
        header = zipfile.ZipInfo(name, (2000, 1, 1, 0, 0, 0))
        header.create_system = 3
        header.external_attr = 0o100644 << 16
        archive.writestr(header, data, zipfile.ZIP_DEFLATED, compresslevel=6)

    with zipfile.ZipFile(output, "w") as archive:
        for zone in bank["zones"]:
            for i, file in enumerate(zone["files"], 1):
                name = Path(file).name
                take = takes[name]
                path = source / take["upstreamPath"]
                if not path.exists():
                    path = source / Path(take["upstreamPath"]).name
                data = path.read_bytes()
                if digest(data) != take["upstreamSha256"]:
                    raise ValueError(f'Original WAV digest mismatch for {path.name}.')
                with warnings.catch_warnings():
                    warnings.simplefilter("ignore", wavfile.WavFileWarning)
                    rate, original = wavfile.read(io.BytesIO(data))
                if rate != 44100 or original.ndim != 2 or original.shape[1] != 2 or original.dtype != np.int16:
                    raise ValueError("Unexpected source format.")
                mid = original.mean(axis=1) / 32768
                crossing = np.flatnonzero(np.abs(mid) >= max(0.00003, np.max(np.abs(mid)) * 0.016))[0]
                offset = max(0, int(crossing) - round(rate * 0.002))
                gain = round(manifest["collectionGainDb"] + take["gainDb"], 3)
                options = [
                    "<region>",
                    f'lokey={zone["lowKey"]} hikey={zone["highKey"]} pitch_keycenter={zone["root"]}',
                    f'lovel={zone["lowVelocity"]} hivel={zone["highVelocity"]}',
                    f'offset={offset} volume={gain:.3f}',
                ]
                if len(zone["files"]) > 1:
                    options.append(f'seq_length={len(zone["files"])} seq_position={i}')
                options.append("sample=samples/" + name)
                sfz.append(" ".join(options))
                entry(archive, "samples/" + name, data)
                provenance["takes"].append(dict(
                    file="samples/" + name, upstreamPath=take["upstreamPath"], gitBlob=take["gitBlob"],
                    sha256=take["upstreamSha256"], frames=len(original), midiRoot=zone["root"],
                    lowKey=zone["lowKey"], highKey=zone["highKey"],
                    lowVelocity=zone["lowVelocity"], highVelocity=zone["highVelocity"],
                    roundRobin=i, sfzOffset=offset, sfzGainDb=gain,
                ))
        notes = (
            f'{bank["name"]} | CHROMAFORGE Studio Source\n\n{bank["description"]}\n\n'
            'Extract this folder. Open the SFZ in a desktop SFZ sampler and leave samples/ beside it. '
            'For another sampler, import the WAVs and use the key, velocity and alternate-take values in '
            'source-map.json. C4 is MIDI 60. The SFZ uses small start offsets and gain adjustments so '
            'adjacent notes respond evenly. Raw WAV files retain both original microphone channels, '
            'all their source frames and metadata, and the full release decays.\n\n'
            'For CHROMAFORGE in a browser, select the matching factory preset or compact pack in '
            'the Sample instrument panel. The compact editions fit the portable project limits.\n\n'
            'Source collection: Versilian Studios Chamber Orchestra 2, Community Edition. '
            'Collection recordings credited to Sam Gossner and Simon Dalzell, with sample cutting by '
            'Elan Hickler / Soundemote. The source and this SFZ mapping use CC0 1.0 Universal. '
            'See LICENSE.txt and the file-level provenance in source-map.json.\n'
            'https://versilian-studios.com/vsco-community/\n'
        )
        entry(archive, bank["name"] + ".sfz", ("\n".join(sfz) + "\n").encode())
        entry(archive, "source-map.json", (json.dumps(provenance, indent=2) + "\n").encode())
        entry(archive, "Read me.txt", notes.encode())
        entry(archive, "LICENSE.txt", (ROOT / "public/licenses/vsco-2-cc0.txt").read_bytes())
    print(f'{output.name}: {output.stat().st_size:,} bytes, SHA-256 {digest(output.read_bytes())}')


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("--studio-dir", type=Path, help="also write the stereo Studio Source editions here")
    args = parser.parse_args()
    for bank in json.loads((ROOT / "src/model/pitchedRecordedBanks.json").read_text()):
        build_bank(args.source, bank)
        if args.studio_dir:
            build_studio_bank(args.source, bank, args.studio_dir)
