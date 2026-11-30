"""Integration checks. Use --fetch-fixtures or --fixtures <directory with both VST3s>."""
import argparse
import contextlib
import hashlib
import http.client
import io
import json
import math
import os
import platform
import plistlib
import shutil
import socket
import subprocess
import sys
import time
import struct
import tempfile
import threading
import wave
from pathlib import Path
from unittest.mock import patch

import numpy as np
import pedalboard

from companion import ApiError, Companion, FRAMED_EFFECT, MAX_SETTINGS, run_worker
from render_worker import InvalidInput, performance, read_wave
from test_fixtures import fetch_fixtures
from test_live import live_blocks_test
from test_live_rack import live_rack_test
from test_track_insert import track_insert_test


def check(truth, message):
    if not truth:
        raise AssertionError(message)


def request(host, method, route, body=None, headers=None, auth=True):
    preset = {"Authorization": "Bearer " + host.token} if auth else {}
    conn = http.client.HTTPConnection("127.0.0.1", host.server_port, timeout=175)
    try:
        conn.request(method, route, body, {**preset, **(headers or {})})
        with conn.getresponse() as res:
            raw = res.read()
            return res.status, res.getheader("Content-Type", ""), raw
    finally:
        conn.close()


@contextlib.contextmanager
def session(work, plugin, inserts=()):
    selection = {"path": str(plugin), "inserts": [str(path) for path in inserts]}
    (work / "index.html").write_text("<title>Companion static app</title>", encoding="utf-8")
    with tempfile.TemporaryDirectory() as inspection:
        manifest = run_worker(Path(inspection), selection, "describe")
    with Companion(0, work, selection, manifest) as host:
        thread = threading.Thread(target=host.serve_forever, daemon=True)
        thread.start()
        try:
            yield host
        finally:
            host.shutdown()
            thread.join(timeout=2)


def output(response, folder, filename):
    status, mime, payload = response
    check(status == 200 and mime == "audio/wav", f"Render failed: {status} {payload[:256]!r}")
    wav = folder / filename
    wav.write_bytes(payload)
    with wave.open(str(wav)) as f:
        check(f.getsampwidth() == 3, "Rendered WAV must be 24-bit PCM.")
    samples, rate = read_wave(wav, 0)
    metrics = {"file": filename, "sha256": hashlib.sha256(payload).hexdigest(),
               "sampleRate": rate, "channels": len(samples), "frames": samples.shape[1],
               "peak": float(np.max(np.abs(samples))),
               "rms": float(np.sqrt(np.mean(np.square(samples, dtype=np.float64))))}
    return samples, metrics


def instrument_tests(host, evidence):
    status, _, raw = request(host, "GET", "/native/v1/plugin")
    info = json.loads(raw)
    check(status == 200 and info["kind"] == "instrument" and info["parameters"], "Missing instrument metadata.")
    check(request(host, "GET", "/")[0] == 200, "Studio did not load.")
    check(request(host, "GET", "/native/v1/plugin", auth=False)[0] == 401, "Unauthenticated request passed.")
    check(request(host, "GET", "/native/v1/plugin", headers={"Origin": "https://example.org"})[0] == 403,
          "A different origin read the host.")
    check(request(host, "GET", "/native/v1/plugin", headers={"Host": "example.org"})[0] == 403,
          "A different Host header reached the API.")
    check(request(host, "GET", "/%2e%2e/test_companion.py")[0] == 404, "Path escape was allowed.")
    headers = {"Content-Type": "application/json", "Origin": host.origin}
    events = [{"time": .1, "bytes": [0x90, 60, 110]}, {"time": .46, "bytes": [0x80, 60, 64]}]
    score = {"sampleRate": 44100, "duration": .75, "midi": events, "parameters": {}}
    invalid = {**score, "midi": [{"time": .2, "bytes": [0xF0, 1, 2]}]}
    check(request(host, "POST", "/native/v1/render", json.dumps(invalid), headers)[0] == 422,
          "Invalid MIDI was accepted.")
    samples, metrics = output(request(host, "POST", "/native/v1/render", json.dumps(score), headers),
                              evidence, "native-instrument.wav")
    check(samples.shape == (2, 33075), "Unexpected instrument render duration or channel count.")
    early = np.max(np.abs(samples[:, :2205]))
    played = np.sqrt(np.mean(samples[:, 6500:18000] ** 2))
    check(played > .0001 and early < played * .2, "Timed MIDI note did not produce the expected onset.")
    metrics.update({"instrument": info["name"], "parameters": len(info["parameters"]),
                    "preNotePeak": float(early), "noteRms": float(played)})
    return metrics


def consecutive_render_test(host):
    # Hold back the cleanup of a fully transmitted response while the client submits its next job.
    # Without a separate worker/response lifetime the second request reliably returns HTTP 409.
    handler = host.RequestHandlerClass
    send_file = handler.send_file
    first_sent = threading.Event()
    release = threading.Event()
    def hold_first_response(self, path, content_type):
        send_file(self, path, content_type)
        if not first_sent.is_set():
            first_sent.set()
            release.wait(30)
    score = json.dumps({"sampleRate": 8000, "duration": .125,
                        "midi": [{"time": 0, "bytes": [0x90, 64, 100]}]})
    def print_note():
        return request(host, "POST", "/native/v1/render", score, {"Content-Type": "application/json"})
    with patch.object(handler, "send_file", hold_first_response):
        try:
            first = print_note()
            check(first[0] == 200 and first[2][:4] == b"RIFF", "First sequential render failed.")
            check(first_sent.wait(5), "First response did not reach the cleanup barrier.")
            second = print_note()
            check(second[0] == 200 and second[2][:4] == b"RIFF",
                  f"A completed download kept the worker occupied (HTTP {second[0]}).")
        finally:
            release.set()


def output_gain_key(controls, prefix=""):
    # The older Windows build labels this engineering control "Output Gain [dB]".
    for p in controls:
        if p["id"] in (prefix + "output_gain", prefix + "output_gain_db"):
            return p["id"]
        if p["id"].startswith(prefix) and p["name"].split(" · ")[-1].lower().startswith("output gain"):
            return p["id"]
    raise AssertionError(f"Missing output gain. Plug-in controls: {[(p['id'], p['name']) for p in controls]}")


def effect_tests(host, evidence, label="native-effect"):
    status, _, raw = request(host, "GET", "/native/v1/plugin")
    info = json.loads(raw)
    check(status == 200 and info["kind"] == "effect", "Expected a real effect.")
    keys = [p["id"] for p in info["parameters"]]
    gain_id = output_gain_key(info["parameters"])
    t = np.arange(22050) / 44100
    left = (np.sin(2 * math.pi * 330 * t) * .16 * np.minimum(t * 80, 1.0)).astype(np.float32)
    dry = np.stack((left, left * .7))
    data = io.BytesIO()
    with wave.open(data, "wb") as stream:
        stream.setparams((2, 2, 44100, len(t), "NONE", "not compressed"))
        stream.writeframes(np.rint(dry.T * 32767).astype("<i2").tobytes())
    source = data.getvalue()
    def render(gain, name):
        return output(request(host, "POST", "/native/v1/render", source, {
            "Content-Type": "audio/wav", "X-Chromaforge-Parameters": json.dumps({gain_id: gain}),
            "X-Chromaforge-Tail": ".1"}), evidence, name)
    framed_headers = {"Content-Type": FRAMED_EFFECT}
    check(request(host, "POST", "/native/v1/render", b"\0", framed_headers)[0] == 400,
          "Truncated framed settings length was accepted.")
    check(request(host, "POST", "/native/v1/render", struct.pack(">I", MAX_SETTINGS + 1) + b"{}", framed_headers)[0] == 413,
          "Oversized framed settings were accepted.")
    raw_settings = json.dumps({"parameters": {gain_id: .63}, "tail": .1}).encode() + b" " * 20000
    body = struct.pack(">I", len(raw_settings)) + raw_settings + source
    _, packed_metrics = output(request(host, "POST", "/native/v1/render", body, framed_headers),
                               evidence, label + "-framed.wav")
    wrong_headers = {"Content-Type": "audio/wav", "X-Chromaforge-Parameters": '{"unknown_control":0.5}'}
    check(request(host, "POST", "/native/v1/render", source, wrong_headers)[0] == 422, "Accepted unknown control.")
    soft, soft_metrics = render(.37, label + "-quiet.wav")
    loud, loud_metrics = render(.63, label + ".wav")
    check(abs(loud_metrics["rms"] - packed_metrics["rms"]) < max(.005, loud_metrics["rms"] * .1)
          and packed_metrics["frames"] == loud_metrics["frames"], "Body-carried effect settings changed the print.")
    check(soft.shape == loud.shape == (2, 26460), "Unexpected effect frame count including tail.")
    check(loud_metrics["rms"] > soft_metrics["rms"] * 1.35, "Native parameter did not change output level.")
    delta = float(np.sqrt(np.mean((loud[:, :dry.shape[1]] - dry) ** 2)))
    check(delta > .01, "Effect render is indistinguishable from source.")
    loud_metrics.update({"effect": info["name"], "parameters": len(keys), "dryDifferenceRms": delta,
                         "control": gain_id, "quiet": soft_metrics, "framedEffect": packed_metrics,
                         "loudToQuietRms": loud_metrics["rms"] / soft_metrics["rms"]})
    return loud_metrics


def chain_test(host, evidence):
    info = host.manifest
    check(info["chain"] == ["Dexed", "CHOWTapeModel"], "Native inserts changed order.")
    gain_id = output_gain_key(info["parameters"], "2/")
    headers = {"Content-Type": "application/json"}
    score = {"sampleRate": 44100, "duration": .75,
             "midi": [{"time": .1, "bytes": [0x90, 60, 110]}, {"time": .46, "bytes": [0x80, 60, 64]}]}
    metrics = {}
    for name, gain in (("quiet", .37), ("loud", .63)):
        data = json.dumps({**score, "parameters": {gain_id: gain}})
        _, metrics[name] = output(request(host, "POST", "/native/v1/render", data, headers), evidence,
                                  f"native-insert-{name}.wav")
    ratio = metrics["loud"]["rms"] / metrics["quiet"]["rms"]
    check(ratio > 1.35, "The native instrument-to-effect chain ignored its insert gain.")
    return {"plugins": info["chain"], "loudToQuietRms": ratio, **metrics}


def interrupted_requests(host):
    status, mime, raw = request(host, "PATCH", "/native/v1/render")
    check(status == 501 and mime.startswith("application/json") and json.loads(raw)["error"],
          "Unsupported API method did not return a JSON error.")
    sock = socket.create_connection(("127.0.0.1", host.server_port), timeout=2)
    sock.sendall((f"POST /native/v1/render HTTP/1.1\r\nHost: {host.expected_host}\r\n"
                  f"Authorization: Bearer {host.token}\r\nContent-Type: audio/wav\r\n"
                  "Content-Length: 10000\r\n\r\npartial").encode())
    deadline = time.monotonic() + 3
    while not host.render_lock.locked() and time.monotonic() < deadline:
        time.sleep(.01)
    check(host.render_lock.locked(), "Interrupted request did not reach the real handler.")
    competing = request(host, "POST", "/native/v1/render", "{}", {"Content-Type": "application/json"})
    check(competing[0] == 409 and json.loads(competing[2])["error"], "A second simultaneous render was allowed.")
    sock.close()
    deadline = time.monotonic() + 3
    while host.render_lock.locked() and time.monotonic() < deadline:
        time.sleep(.01)
    check(not host.render_lock.locked(), "Interrupted upload left the renderer occupied.")
    # Disconnect after the complete upload as well. The handler must reap its in-flight worker.
    score = json.dumps({"sampleRate": 44100, "duration": 10,
                        "midi": [{"time": 0, "bytes": [0x90, 60, 100]}]}).encode()
    sock = socket.create_connection(("127.0.0.1", host.server_port), timeout=2)
    sock.sendall((f"POST /native/v1/render HTTP/1.1\r\nHost: {host.expected_host}\r\n"
                  f"Authorization: Bearer {host.token}\r\nContent-Type: application/json\r\n"
                  f"Content-Length: {len(score)}\r\n\r\n").encode() + score)
    deadline = time.monotonic() + 3
    while not host.render_lock.locked() and time.monotonic() < deadline:
        time.sleep(.01)
    check(host.render_lock.locked(), "Render did not start before cancellation.")
    sock.close()
    deadline = time.monotonic() + 3
    while host.render_lock.locked() and time.monotonic() < deadline:
        time.sleep(.01)
    check(not host.render_lock.locked(), "Canceled render did not release the native worker.")
    with tempfile.TemporaryDirectory() as work:
        try:
            run_worker(Path(work), host.selection, "describe", timeout=0)
        except ApiError as exc:
            check(exc.status == 504, "Worker timeout returned an unexpected status.")
        else:
            raise AssertionError("Worker timeout did not stop the child process.")


@contextlib.contextmanager
def installed_audio_unit(bundle):
    # macOS resolves AudioComponent IDs through the user's registrar. Keep a pre-existing installation intact.
    root = Path.home() / "Library/Audio/Plug-Ins/Components"
    root.mkdir(parents=True, exist_ok=True)
    dest = root / bundle.name
    installed_here = not dest.exists()
    if installed_here:
        shutil.copytree(bundle, dest)
    try:
        with (dest / "Contents/Info.plist").open("rb") as stream:
            description = plistlib.load(stream)["AudioComponents"][0]
        ident = [description["type"], description["subtype"], description["manufacturer"]]
        for delay in (0, 1, 2, 3, 4):
            time.sleep(delay)
            probe = subprocess.run(["/usr/bin/auval", "-v", *ident], capture_output=True, timeout=60)
            if probe.returncode == 0:
                break
        if probe.returncode:
            print(probe.stdout.decode(errors="replace")[-2000:], file=sys.stderr)
            raise RuntimeError("The macOS AudioComponent registrar could not validate the installed test component.")
        yield dest
    finally:
        if installed_here and dest.exists():
            shutil.rmtree(dest)


def program_test(work, effect, instrument):
    file = work / "native-restore.cfprogram"
    with tempfile.TemporaryDirectory() as scratch:
        metadata = run_worker(Path(scratch), {"path": str(effect)}, "describe")
    gain_id = output_gain_key(metadata["parameters"])
    # A host loader may keep the native library mapped until process exit, particularly on Windows.
    subprocess.run([sys.executable, "-c", """
import sys
from pathlib import Path
from unittest.mock import patch
from render_worker import open_plugin, save_program
path, control, destination = sys.argv[1:]
processor = open_plugin(path)
processor.parameters[control].raw_value = .37
save_program([processor], [path], Path(destination))
""", str(effect), gain_id, str(file)], cwd=Path(__file__).resolve().parent, check=True)
    selection = {"path": str(effect), "program": str(file)}
    with tempfile.TemporaryDirectory() as folder:
        restored = run_worker(Path(folder), selection, "prepare")
        captured = Path(folder) / "session.cfprogram"
        controls = {p["id"]: p for p in restored["parameters"]}
        check(abs(controls[gain_id]["value"] - .37) < .0001,
              "A vendor program did not restore its actual processor value.")
        check(captured.is_file() and json.loads(captured.read_text())["slots"], "Configured state was not captured.")
    with tempfile.TemporaryDirectory() as folder:
        try:
            run_worker(Path(folder), {"path": str(instrument), "program": str(file)}, "describe")
        except ApiError as error:
            check(error.status == 422, "Mismatched native state returned the wrong error.")
        else:
            raise AssertionError("A native program was applied to a different plug-in.")
    return {"effect": restored["name"], "outputGain": controls[gain_id]["value"],
            "programBytes": file.stat().st_size, "mismatchedInstrumentRejected": True}


def format_tests(folder):
    for kind, bits in ((1, 16), (1, 24), (1, 32), (3, 32)):
        for extended in (False, True):
            fmt = struct.pack("<HHIIHH", 0xFFFE if extended else kind, 1, 8000,
                              8000 * bits // 8, bits // 8, bits)
            if extended:
                fmt += struct.pack("<HHIH", 22, bits, 4, kind) + bytes.fromhex("000000001000800000aa00389b71")
            if kind == 3:
                samples = struct.pack("<ff", -.5, .25)
            else:
                samples = b"".join(n.to_bytes(bits // 8, "little", signed=True)
                                   for n in (-(1 << (bits - 2)), 1 << (bits - 3)))
            chunks = b"fmt " + struct.pack("<I", len(fmt)) + fmt + b"data" + struct.pack("<I", len(samples)) + samples
            file = folder / "format-test.wav"
            file.write_bytes(b"RIFF" + struct.pack("<I", len(chunks) + 4) + b"WAVE" + chunks)
            audio, rate = read_wave(file, 0)
            check(rate == 8000 and np.allclose(audio[0], [-.5, .25]), "Wrong PCM normalization or sign.")
    try:
        performance({"duration": 1, "sampleRate": 44100, "midi": [{"time": 0, "bytes": [0x90, 128, 1]}]})
    except InvalidInput:
        return
    raise AssertionError("Out-of-range MIDI data was accepted.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    options = parser.add_mutually_exclusive_group(required=True)
    options.add_argument("--fixtures", type=Path)
    options.add_argument("--fetch-fixtures", action="store_true")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="chromaforge-native-test-") as temporary:
        work = Path(temporary)
        fixtures = fetch_fixtures(work / "plugins") if args.fetch_fixtures else args.fixtures.resolve()
        evidence = Path(os.environ.get("CHROMAFORGE_NATIVE_EVIDENCE", work / "evidence"))
        evidence.mkdir(parents=True, exist_ok=True)
        format_tests(work)
        with session(work, fixtures / "Dexed.vst3") as host:
            interrupted_requests(host)
            instrument = instrument_tests(host, evidence)
            consecutive_render_test(host)
            live_instrument = live_blocks_test(host, evidence, request)
            rack_config = {"sampleRate": 48000, "frames": 512, "pluginId": host.manifest["id"],
                           "channels": [{"trackId": "input"}]}
            check(request(host, "POST", "/native/v1/live/rack/start", json.dumps(rack_config))[0] == 422,
                  "The native instrument selection should request an effect for a track rack.")
        with session(work, fixtures / "CHOWTapeModel.vst3") as host:
            effect = effect_tests(host, evidence)
            track_insert = track_insert_test(host, evidence)
            live_effect = live_blocks_test(host, evidence, request, output_gain_key)
            live_rack = live_rack_test(host, evidence, request, output_gain_key)
        with session(work, fixtures / "Dexed.vst3", [fixtures / "CHOWTapeModel.vst3"]) as host:
            chain = chain_test(host, evidence)
        program = program_test(work, fixtures / "CHOWTapeModel.vst3", fixtures / "Dexed.vst3")
        report = {"independentLiveRack":live_rack, "alignedStudioTrack":track_insert, "liveInstrument":live_instrument, "liveEffect":live_effect, "nativeInsertChain": chain, "vendorStateRestore": program, "platform": platform.platform(), "python": platform.python_version(),
                  "pedalboard": pedalboard.__version__, "instrument": instrument, "effect": effect}
        if platform.system() == "Darwin":
            with installed_audio_unit(fixtures / "CHOWTapeModel.component") as component:
                with session(work, component) as host:
                    report["audioUnit"] = effect_tests(host, evidence, "native-au")
        if os.environ.get("CHROMAFORGE_LIVE_BROWSER_TEST"):
            native = Path(__file__).resolve().parent
            subprocess.run([sys.executable, str(native / "test_live_browser.py"), "--dist",
                            str(native.parent / "dist"), "--fixtures", str(fixtures),
                            "--evidence", str(evidence), "--script",
                            os.environ["CHROMAFORGE_LIVE_BROWSER_TEST"]], check=True)
            rack_evidence = evidence / "live-track-rack"
            subprocess.run([sys.executable, str(native / "test_rack_browser.py"),
                            "--dist", str(native.parent / "dist"),
                            "--effect", str(fixtures / "CHOWTapeModel.vst3"),
                            "--evidence", str(rack_evidence)], check=True)
            stats = json.loads((rack_evidence / "browser-results.json").read_text(encoding="utf-8"))["stats"]
            check(stats["expected"] == 1 and all(stats[k] == 0 for k in ("unexpected", "skipped", "flaky")),
                  "The real two-track browser scenario must run and pass on its first attempt.")
            report["liveTrackRackBrowser"] = {
                "casesPassed": stats["expected"],
                "evidenceDirectory": "live-track-rack",
                "shutdown": json.loads((rack_evidence / "desktop-shutdown.json").read_text(encoding="utf-8")),
            }
        report_text = json.dumps(report, indent=2, allow_nan=False)
        (evidence / "native-plugin-verification.json").write_text(report_text + "\n", encoding="utf-8")
        print(report_text)


if __name__ == "__main__":
    main()
