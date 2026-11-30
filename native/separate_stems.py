"""Local four-stem CPU separation using the authors' CC BY 4.0 KUIELab-MDX-Net Track B weights."""

from __future__ import annotations

import argparse
import hashlib
import math
import os
from pathlib import Path
import shutil
import sys
import tempfile
import urllib.request
import zipfile
from functools import lru_cache

MODEL_PAGE = "https://zenodo.org/records/6513062"
ARCHIVE_URL = MODEL_PAGE + "/files/onnx_B.zip"
ARCHIVE_HASH = "cfd324e014bee62510a8a6c85bad254158b198a3cbb02d329c55ea835a718a89"
TARGETS = {
    "drums": (4096, 128, "a6fecee758059b33ed99f6dabba297439b3e7cacfac4b1097bd324aff8052208"),
    "bass": (16384, 256, "b4b7080fe501d0bece62076c5d4eda4d6590c5207ed78ec84a57bac0740a061d"),
    "other": (8192, 256, "b0d0b63950ac332333fea2d58f68c92fd3ab0aae071398c2a8beeae1ad15b655"),
    "vocals": (6144, 256, "9b7dcb9d878acb0f3e64ff3fd27750faae96577013f6d50f5996875bf4250713"),
}
MODEL_RATE = 44100
BINS = 2048
HOP = 1024
BLOCK = 65536
GROUP_LIMIT = 1792 * 1024 ** 2
ATTRIBUTION = (
    "KUIELab-MDX-Net Track B ONNX weights by Minseok Kim, Woosung Choi, Jaehwa Chung, "
    "Daewon Lee and Soonyoung Jung. Official weights unchanged. DOI 10.5281/zenodo.6513062.\n"
    + MODEL_PAGE + "\nCC BY 4.0, https://creativecommons.org/licenses/by/4.0/\n"
    "CHROMAFORGE uses the individual time-frequency networks with a local CPU inference implementation.\n"
)


class Cancelled(Exception):
    """Safe interruption at a block or inference boundary."""


def default_cache():
    return Path.home() / ".chromaforge" / "models" / "kuielab-mdx-b-6513062"


def no_cancel():
    pass


def checksum(path, check):
    digest = hashlib.sha256()
    with path.open("rb") as source:
        while block := source.read(1024 * 1024):
            check()
            digest.update(block)
    return digest.hexdigest()


def verify_models(cache, check=no_cancel):
    for target, (_, _, expected) in TARGETS.items():
        path = cache / f"{target}.onnx"
        if not path.is_file() or checksum(path, check) != expected:
            raise ValueError(f"Missing or damaged {target} model. Run Install models to repair the model folder.")


def stream_copy(source, target, check, max_bytes):
    count = 0
    while block := source.read(256 * 1024):
        check()
        count += len(block)
        if count > max_bytes:
            raise ValueError("File exceeds the expected model package size.")
        target.write(block)


def install_models(cache, archive=None, check=no_cancel, report=None):
    report = report or (lambda _: None)
    cache.parent.mkdir(parents=True, exist_ok=True)
    if cache.exists() and not cache.is_dir():
        raise ValueError(f"The model folder is a file: {cache}")
    with tempfile.TemporaryDirectory(prefix=".chroma-install-", dir=cache.parent) as temp:
        staging = Path(temp)
        if archive is None:
            report("Downloading official weights from Zenodo (103 MB)…")
            archive = staging / "onnx_B.zip"
            request = urllib.request.Request(ARCHIVE_URL, headers={"User-Agent": "CHROMAFORGE-local-separator/1"})
            with urllib.request.urlopen(request, timeout=30) as source, archive.open("wb") as target:
                stream_copy(source, target, check, 104_000_000)
        report("Verifying archive and all four model weights…")
        if checksum(archive, check) != ARCHIVE_HASH:
            raise ValueError("The archive checksum differs from the official Track B weights. Download onnx_B.zip again.")
        with zipfile.ZipFile(archive) as pack:
            for name in TARGETS:
                filename = f"{name}.onnx"
                with pack.open("onnx_B/" + filename) as source, (staging / filename).open("wb") as target:
                    stream_copy(source, target, check, 30_000_000)
        verify_models(staging, check)
        check()
        cache.mkdir(exist_ok=True)
        # Only complete, verified files replace their counterparts; rerunning repairs interrupted installations.
        (staging / "ATTRIBUTION.txt").write_text(ATTRIBUTION, encoding="utf-8")
        for name in [*(t + ".onnx" for t in TARGETS), "ATTRIBUTION.txt"]:
            os.replace(staging / name, cache / name)
    report(f"All four models are ready in {cache}")


def libraries(inference=False):
    global np, fft, ort, sf, soxr
    try:
        import numpy as np
        if inference:
            from scipy import fft
            import onnxruntime as ort
        import soundfile as sf
        import soxr
    except (ImportError, OSError) as exc:
        raise ValueError(
            "Install the optional CPU separator with this Python interpreter:\n"
            "python -m pip install -r native/requirements-separation.txt\n" + str(exc)
        ) from exc


@lru_cache(maxsize=4)
def windows(n_fft, frames):
    # Periodic Hann analysis/synthesis and the overlap normalization used by centered torch.stft/istft.
    window = (np.sin(np.pi * np.arange(n_fft) / n_fft) ** 2).astype(np.float32)
    norm = np.zeros((frames - 1) * HOP + n_fft, np.float32)
    for frame in range(frames):
        norm[frame * HOP:frame * HOP + n_fft] += window ** 2
    return window, np.maximum(norm, 1e-12)


def spectrum(audio, n_fft, window):
    centered = np.pad(audio, ((n_fft // 2, n_fft // 2), (0, 0)), mode="reflect")
    frames = np.lib.stride_tricks.sliding_window_view(centered, n_fft, axis=0)[::HOP]
    spec = fft.rfft(frames * window, axis=-1).transpose(1, 2, 0)
    # Model channels are left real, left imaginary, right real and right imaginary.
    parts = np.stack((spec.real, spec.imag), axis=1).reshape(1, 4, n_fft // 2 + 1, -1)
    return np.ascontiguousarray(parts[:, :, :BINS, :])


def waveform(data, n_fft, window, norm):
    spec = (data[0, ::2] + 1j * data[0, 1::2]).transpose(2, 0, 1)
    decoded = fft.irfft(spec, n=n_fft, axis=-1) * window
    combined = np.zeros((len(norm), 2), np.float32)
    for index, frame in enumerate(decoded):
        combined[index * HOP:index * HOP + n_fft] += frame.T
    return (combined / norm[:, None])[n_fft // 2:-n_fft // 2]


def convert_blocks(source, output, frames, check):
    """Resample into exact frame alignment, allowing the SRC's final rounding of one sample."""
    converter = None if source.samplerate == output.samplerate else soxr.ResampleStream(
        source.samplerate, output.samplerate, 2, dtype="float32", quality="HQ"
    )
    while source.tell() < len(source):
        check()
        block = source.read(BLOCK, dtype="float32", always_2d=True)
        if not len(block):
            raise ValueError("The audio file ended before the declared number of frames.")
        if not np.isfinite(block).all():
            raise ValueError("Audio contains a non-finite sample. Export a clean PCM WAV and retry.")
        if source.channels == 1:
            block = np.repeat(block, 2, axis=1)
        if converter:
            block = converter.resample_chunk(block, last=source.tell() == len(source))
        output.write(block[:max(0, frames - output.tell())])
    if frames - output.tell() > max(1, math.ceil(output.samplerate / source.samplerate)):
        raise ValueError("Audio length changed unexpectedly during conversion.")
    if output.tell() < frames:
        output.write(np.zeros((frames - output.tell(), 2), np.float32))


def infer_target(source, output, model, target, check, report):
    n_fft, frames, _ = TARGETS[target]
    options = ort.SessionOptions()
    options.intra_op_num_threads = 1
    options.inter_op_num_threads = 1
    options.enable_cpu_mem_arena = False
    options.enable_mem_pattern = False
    options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_BASIC
    session = ort.InferenceSession(str(model), sess_options=options, providers=["CPUExecutionProvider"])
    input_spec = session.get_inputs()[0]
    if input_spec.shape[1:] != [4, BINS, frames]:
        raise ValueError(f"Unexpected {target} model shape.")
    window, norm = windows(n_fft, frames)
    chunk = (frames - 1) * HOP
    trim = n_fft // 2
    step = chunk - 2 * trim
    for start in range(0, len(source), step):
        check()
        block = np.zeros((chunk, 2), dtype=np.float32)
        first = max(0, start - trim)
        left = max(0, trim - start)
        source.seek(first)
        real = source.read(chunk - left, dtype="float32", always_2d=True)
        block[left:left + len(real)] = real
        data = spectrum(block, n_fft, window)
        estimate = session.run(None, {input_spec.name: data})[0]
        check()
        audio = waveform(estimate, n_fft, window, norm)[trim:trim + min(step, len(source) - start)]
        if not np.isfinite(audio).all():
            raise ValueError("The model produced an invalid sample.")
        output.write(audio)
        report(f"{target.capitalize()} · {min(start + step, len(source)) / len(source):.0%}")



def model_worker(source, output, model, target, channel):
    try:
        libraries(inference=True)
        with sf.SoundFile(str(source)) as reader, sf.SoundFile(
            str(output), "w", samplerate=MODEL_RATE, channels=2, subtype="FLOAT"
        ) as writer:
            infer_target(reader, writer, model, target, no_cancel, lambda msg: channel.send(("progress", msg)))
        channel.send(("done", None))
    except Exception as exc:
        channel.send(("error", str(exc)))
    finally:
        channel.close()


def run_model(source, output, model, target, check, report):
    # Each network gets one fresh CPU worker; its entire inference allocation is released before the next stem.
    # The parent can cancel even while a native convolution is running and clean up its partial WAV.
    import multiprocessing
    ctx = multiprocessing.get_context("spawn")
    receive, send = ctx.Pipe(duplex=False)
    worker = ctx.Process(target=model_worker, args=(source, output, model, target, send))
    worker.start()
    send.close()
    try:
        while True:
            check()
            if receive.poll(.15):
                try:
                    kind, message = receive.recv()
                except EOFError:
                    break
                if kind == "progress":
                    report(message)
                elif kind == "error":
                    raise ValueError(message)
                elif kind == "done":
                    worker.join()
                    if worker.exitcode == 0:
                        return
                    break
            elif not worker.is_alive():
                break
        raise ValueError(f"The {target} model stopped. Close other memory-intensive apps and retry.")
    finally:
        receive.close()
        if worker.is_alive():
            worker.terminate()
        worker.join(4)
        if worker.is_alive():
            worker.kill()
            worker.join()
        worker.close()


def separate_file(recording, destination, cache, check=no_cancel, report=None):
    libraries()
    report = report or (lambda _: None)
    if destination.exists():
        raise ValueError("Choose a new output folder. The selected path already exists.")
    if not destination.parent.is_dir():
        raise ValueError("Select an existing parent directory for the new output folder.")
    report("Verifying locally installed models…")
    verify_models(cache, check)
    with sf.SoundFile(str(recording)) as source:
        rate, frames = source.samplerate, len(source)
        if source.channels not in (1, 2) or not 8000 <= rate <= 192000 or frames <= 0:
            raise ValueError("Select a nonempty mono or stereo recording at 8–192 kHz.")
        if 4 * (frames * 8 + 128) > GROUP_LIMIT:
            raise ValueError("These four float WAVs exceed the 1.75 GiB Timeline project limit. Trim the recording first.")
        native_frames = max(1, round(frames * MODEL_RATE / rate))
        if shutil.disk_usage(destination.parent).free < 2 * native_frames * 8 + 4 * frames * 8 + 10 * 1024**2:
            raise ValueError("There is insufficient free space in the chosen output directory.")
        with tempfile.TemporaryDirectory(prefix=".chroma-stems-", dir=destination.parent) as temp:
            stage = Path(temp)
            result = stage / "finished"
            result.mkdir()
            normalized = stage / "input.wav"
            report("Preparing local audio…")
            with sf.SoundFile(str(normalized), "w", samplerate=MODEL_RATE, channels=2, subtype="FLOAT") as writer:
                convert_blocks(source, writer, native_frames, check)
            for index, target in enumerate(TARGETS, 1):
                check()
                report(f"Estimating {target} · {index} of 4")
                intermediate = stage / "estimate.wav"
                final = result / f"{index:02} {target.capitalize()}.wav"
                native_output = final if rate == MODEL_RATE else intermediate
                run_model(normalized, native_output, cache / (target + ".onnx"), target, check, report)
                if rate != MODEL_RATE:
                    with sf.SoundFile(str(intermediate)) as reader, sf.SoundFile(
                        str(final), "w", samplerate=rate, channels=2, subtype="FLOAT"
                    ) as writer:
                        convert_blocks(reader, writer, frames, check)
                    intermediate.unlink()
            check()
            # Cooperating processes serialize the final publish. Existing output is never merged.
            lock = destination.parent / ("." + destination.name + ".chroma-publish")
            lock.touch(exist_ok=False)
            try:
                if destination.exists():
                    raise FileExistsError(f"Output folder is already present: {destination}")
                result.rename(destination)
            finally:
                lock.unlink(missing_ok=True)
    report(f"Finished. Four aligned 32-bit float WAVs are in {destination}")


def desktop(cache):
    import queue
    import threading
    import tkinter as tk
    from tkinter import filedialog, messagebox, ttk

    window = tk.Tk()
    window.title("CHROMAFORGE · Separate a recording")
    layout = ttk.Frame(window, padding=18)
    layout.pack(fill="both", expand=True)
    ttk.Label(layout, text="Separate a recording", font=("TkDefaultFont", 15, "bold")).grid(row=0, column=0, sticky="w")
    ttk.Label(layout, wraplength=480, justify="left", text=(
        "Estimate drums, bass, other instruments and vocals on this computer. Install models once, then choose "
        "a mono or stereo recording. Outputs can contain bleed. In Timeline, choose Import aligned WAV stems."
    )).grid(row=1, column=0, sticky="w", pady=(6, 12))
    controls = ttk.Frame(layout)
    controls.grid(row=2, column=0, sticky="w")
    status = tk.StringVar(value="Ready")
    ttk.Label(layout, textvariable=status, wraplength=485, justify="left").grid(row=3, column=0, sticky="w", pady=(12, 0))
    events = queue.Queue()
    cancel = threading.Event()
    active, closing = False, False

    def check():
        if cancel.is_set():
            raise Cancelled()

    def stop():
        cancel.set()
        status.set("Cancelling after the current operation…")
        cancel_button.configure(state="disabled")

    def launch(operation):
        nonlocal active
        if active:
            return
        cancel.clear()
        active = True
        for button in start_buttons:
            button.configure(state="disabled")
        cancel_button.configure(state="normal")

        def work():
            try:
                operation(check, lambda msg: events.put(("progress", msg)))
                events.put(("done", None))
            except Cancelled:
                events.put(("cancelled", None))
            except Exception as error:
                events.put(("error", str(error)))

        threading.Thread(target=work, daemon=False).start()

    def install():
        if messagebox.askokcancel("Install official weights", "Download the 103 MB Track B model ZIP from Zenodo?"):
            launch(lambda check, report: install_models(cache, check=check, report=report))

    def local_install():
        archive = filedialog.askopenfilename(title="Choose the official onnx_B.zip", filetypes=[("Model ZIP", "*.zip")])
        if archive:
            launch(lambda check, report: install_models(cache, Path(archive), check, report))

    def run():
        name = filedialog.askopenfilename(title="Choose a recording", filetypes=[
            ("Recordings", "*.wav *.wave *.flac *.aif *.aiff *.ogg"), ("All files", "*")
        ])
        if not name:
            return
        folder = filedialog.askdirectory(title="Choose the parent directory for a new stems folder")
        if not folder:
            return
        source = Path(name)
        destination = Path(folder) / (source.stem + " Stems")
        number = 2
        while destination.exists():
            destination = Path(folder) / f"{source.stem} Stems {number}"
            number += 1
        launch(lambda check, report: separate_file(source, destination, cache, check, report))

    start_buttons = []
    for label, command in [("Install models", install), ("Install from ZIP…", local_install), ("Choose recording…", run)]:
        button = ttk.Button(controls, text=label, command=command)
        button.pack(side="left", padx=(0, 6))
        start_buttons.append(button)
    cancel_button = ttk.Button(controls, text="Cancel", command=stop, state="disabled")
    cancel_button.pack(side="left")

    def close():
        nonlocal closing
        if active:
            closing = True
            stop()
        else:
            window.destroy()

    def poll():
        nonlocal active
        while not events.empty():
            kind, msg = events.get_nowait()
            if kind == "progress":
                if not cancel.is_set():
                    status.set(msg)
            else:
                active = False
                for button in start_buttons:
                    button.configure(state="normal")
                cancel_button.configure(state="disabled")
                if kind == "cancelled":
                    status.set("Cancelled. You can choose another recording or retry.")
                elif kind == "error":
                    status.set(msg)
                    if not closing:
                        messagebox.showerror("Could not finish", msg)
        if closing and not active:
            window.destroy()
        else:
            window.after(100, poll)

    window.protocol("WM_DELETE_WINDOW", close)
    window.after(100, poll)
    window.mainloop()


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("recording", type=Path, nargs="?", help="Mono/stereo audio such as WAV, AIFF or FLAC")
    parser.add_argument("--output", type=Path, help="New output folder. Default: INPUT Stems beside the recording")
    parser.add_argument("--model-dir", type=Path, default=default_cache(), help="Directory containing verified official weights")
    parser.add_argument("--install-models", action="store_true", help="Explicit one-time installation from Zenodo or --archive")
    parser.add_argument("--archive", type=Path, help="Local official onnx_B.zip for an offline installation")
    args = parser.parse_args(argv)
    if args.archive and not args.install_models:
        parser.error("--archive requires --install-models")
    if args.output and not args.recording:
        parser.error("--output requires a recording")
    if args.install_models and args.recording:
        parser.error("Install models and separate a recording in two commands.")
    report = lambda message: print(message, flush=True)
    try:
        if args.install_models:
            install_models(args.model_dir, args.archive, report=report)
        elif args.recording:
            output = args.output or args.recording.with_name(args.recording.stem + " Stems")
            separate_file(args.recording, output, args.model_dir, report=report)
        else:
            desktop(args.model_dir)
        return 0
    except (KeyboardInterrupt, Cancelled):
        print("Cancelled. Temporary audio has been removed.", file=sys.stderr)
        return 130
    except Exception as error:
        print(f"Could not finish: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
