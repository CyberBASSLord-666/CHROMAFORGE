"""One isolated trusted native plug-in render. Invoked only by companion.py."""
import base64
import binascii
import hashlib
import json
import math
import platform
import struct
import sys
import wave
from pathlib import Path

import numpy as np
from pedalboard import load_plugin

MAX_SECONDS = 120
MAX_EVENTS = 65536
MAX_PARAMS = 512


class InvalidInput(ValueError):
    pass


def number(value, low, high, label):
    if type(value) not in (float, int) or not math.isfinite(value) or not low <= value <= high:
        raise InvalidInput(f"{label} must be between {low} and {high}.")
    return value


def read_wave(path, tail):
    """Accept regular RIFF/WAVE and the PCM/float WAVE_FORMAT_EXTENSIBLE subtypes."""
    payload = memoryview(path.read_bytes())
    if len(payload) < 44 or payload[:4] != b"RIFF" or payload[8:12] != b"WAVE":
        raise InvalidInput("Choose an uncompressed RIFF/WAVE audio file.")
    end = struct.unpack_from("<I", payload, 4)[0] + 8
    if end > len(payload):
        raise InvalidInput("The WAV file is incomplete.")
    offset, fmt, samples = 12, None, None
    while offset + 8 <= end:
        tag, size = struct.unpack_from("<4sI", payload, offset)
        start = offset + 8
        if size > end - start:
            raise InvalidInput("A WAV chunk is incomplete.")
        if tag == b"fmt " and fmt is None:
            fmt = payload[start:start + size]
        if tag == b"data" and samples is None:
            samples = payload[start:start + size]
        offset = start + size + (size & 1)
    if fmt is None or len(fmt) < 16 or samples is None:
        raise InvalidInput("The WAV file is missing its format or samples.")
    kind, channels, rate, _, stride, bits = struct.unpack_from("<HHIIHH", fmt)
    if kind == 0xFFFE and len(fmt) >= 40:
        if fmt[26:40].tobytes() != bytes.fromhex("000000001000800000aa00389b71"):
            raise InvalidInput("The WAV uses an unsupported sample encoding.")
        kind = struct.unpack_from("<H", fmt, 24)[0]
    if (kind, bits) not in ((1, 16), (1, 24), (1, 32), (3, 32)):
        raise InvalidInput("Use a 16/24/32-bit PCM WAV or a 32-bit float WAV.")
    if channels not in (1, 2) or not 8000 <= rate <= 96000:
        raise InvalidInput("Use a mono or stereo WAV sampled at 8–96 kHz.")
    if stride != channels * (bits // 8) or len(samples) % stride:
        raise InvalidInput("The WAV contains incomplete audio frames.")
    frames = len(samples) // stride
    silence = round(rate * tail)
    if not frames or frames + silence > rate * MAX_SECONDS:
        raise InvalidInput("Choose audio with a total duration of up to 120 seconds including its tail.")
    if bits == 24:
        packed = np.frombuffer(samples, dtype=np.uint8).reshape(-1, 3)
        values = packed[:, 2].astype(np.int8).astype(np.int32) << 16
        values |= packed[:, 1].astype(np.int32) << 8
        values |= packed[:, 0]
        values = values.astype(np.float32) / (1 << 23)
    elif kind == 3:
        values = np.frombuffer(samples, dtype="<f4")
        if not np.isfinite(values).all():
            raise InvalidInput("The WAV contains non-finite samples.")
    else:
        values = np.frombuffer(samples, dtype="<i" + str(bits // 8)).astype(np.float32)
        values /= 1 << (bits - 1)
    planar = np.zeros((channels, frames + silence), dtype=np.float32)
    planar[:, :frames] = values.reshape(-1, channels).T
    return planar, rate


def write_wave(path, data, rate):
    if data.ndim != 2 or data.shape[0] not in (1, 2) or not 0 < data.shape[1] <= rate * MAX_SECONDS:
        raise RuntimeError("The plug-in returned an unexpected audio layout.")
    with wave.open(str(path), "wb") as stream:
        stream.setparams((data.shape[0], 3, rate, data.shape[1], "NONE", "not compressed"))
        for start in range(0, data.shape[1], 65536):
            block = data[:, start:start + 65536].T
            if not np.isfinite(block).all():
                raise RuntimeError("The plug-in returned non-finite samples. Reduce its gain or choose a different preset.")
            integers = np.rint(np.clip(block * 8388608.0, -8388608, 8388607)).astype("<i4")
            stream.writeframesraw(integers.ravel().view("u1").reshape(-1, 4)[:, :3].tobytes())


def controls(plugin):
    params = plugin.parameters
    if len(params) > MAX_PARAMS or any(len(key) > 256 for key in params):
        raise InvalidInput("This plug-in exceeds the 512-control or 256-character parameter ID limit.")
    return params


def plugin_id(plugin, suffix):
    kind = "instrument" if plugin.is_instrument else "effect"
    identity = "\0".join((suffix.lower(), plugin.manufacturer_name, plugin.name, kind)).encode()
    return hashlib.sha256(identity).hexdigest()


def describe(plugin, suffix):
    manufacturer = plugin.manufacturer_name
    kind = "instrument" if plugin.is_instrument else "effect"
    result = []
    for key, control in controls(plugin).items():
        raw = float(control.raw_value)
        if math.isfinite(raw) and 0 <= raw <= 1:
            result.append({"id": key, "name": control.name, "value": raw,
                           "display": str(control.string_value), "unit": control.label or ""})
    return {"id": plugin_id(plugin, suffix), "name": plugin.name,
            "manufacturer": manufacturer, "kind": kind, "parameters": result}


def chain_description(plugins, paths):
    descriptions = [describe(plugin, Path(path).suffix) for plugin, path in zip(plugins, paths)]
    if len(plugins) == 1:
        return descriptions[0]
    identity = "\0".join(item["id"] for item in descriptions).encode()
    result = {"id": hashlib.sha256(identity).hexdigest(), "kind": descriptions[0]["kind"],
              "name": " → ".join(item["name"] for item in descriptions)[:256],
              "manufacturer": " + ".join(dict.fromkeys(item["manufacturer"] for item in descriptions)),
              "parameters": [], "chain": [item["name"] for item in descriptions]}
    for index, item in enumerate(descriptions):
        for control in item["parameters"]:
            result["parameters"].append({**control, "id": f'{index + 1}/{control["id"]}',
                                         "name": f'{index + 1}. {item["name"]} · {control["name"]}'})
    if len(result["parameters"]) > MAX_PARAMS or any(len(control["id"]) > 256 for control in result["parameters"]):
        raise InvalidInput("Choose a native chain with up to 512 exposed controls and shorter parameter IDs.")
    return result


def apply_controls(plugins, values):
    if not isinstance(values, dict) or len(values) > MAX_PARAMS:
        raise InvalidInput("Send an object containing up to 512 parameter overrides.")
    if not values:
        return
    available = {}
    for index, plugin in enumerate(plugins):
        prefix = "" if len(plugins) == 1 else f"{index + 1}/"
        for key, control in controls(plugin).items():
            available[prefix + key] = control
    for key, value in values.items():
        if key not in available:
            raise InvalidInput("A saved parameter is unavailable in the selected plug-in.")
        available[key].raw_value = number(value, 0, 1, "Parameter value")


def performance(request):
    rate = request.get("sampleRate")
    if type(rate) is not int or not 8000 <= rate <= 96000:
        raise InvalidInput("Choose a sample rate between 8,000 and 96,000 Hz.")
    duration = number(request.get("duration"), 1 / rate, MAX_SECONDS, "Duration")
    events = request.get("midi")
    if not isinstance(events, list) or not events or len(events) > MAX_EVENTS:
        raise InvalidInput("Supply between 1 and 65,536 MIDI channel events.")
    messages = []
    for event in events:
        if not isinstance(event, dict):
            raise InvalidInput("Each MIDI event needs a time and bytes.")
        time = number(event.get("time"), 0, duration, "MIDI event time")
        data = event.get("bytes")
        if (not isinstance(data, list) or len(data) not in (2, 3) or
                not all(type(b) is int for b in data) or not 0x80 <= data[0] <= 0xEF or
                len(data) != (2 if 0xC0 <= data[0] <= 0xDF else 3) or
                any(not 0 <= value <= 127 for value in data[1:])):
            raise InvalidInput("Use standard MIDI channel voice messages.")
        messages.append((bytes(data), time))
    messages.sort(key=lambda message: message[1])
    return messages, duration, rate


PROGRAM_LIMIT = 32 * 1024 * 1024


def restore_program(plugins, paths, program_path):
    if program_path.stat().st_size > PROGRAM_LIMIT:
        raise InvalidInput("A native program must fit into 32 MiB.")
    try:
        saved = json.loads(program_path.read_text(encoding="utf-8"))
    except (UnicodeError, json.JSONDecodeError) as exc:
        raise InvalidInput("The native program file contains invalid data.") from exc
    restore_program_data(plugins, paths, saved)


def restore_program_data(plugins, paths, saved):
    try:
        expected = [plugin_id(plugin, Path(path).suffix) for plugin, path in zip(plugins, paths)]
        slots = saved["slots"]
        if (saved["format"] != "chromaforge-native-program" or saved["version"] != 1 or
                not isinstance(slots, list) or [slot["id"] for slot in slots] != expected):
            raise InvalidInput("This native program belongs to a different plug-in or insert order.")
        states = [base64.b64decode(slot["state"], validate=True) for slot in slots]
    except (KeyError, TypeError, UnicodeError, binascii.Error, json.JSONDecodeError) as exc:
        raise InvalidInput("The native program file contains invalid data.") from exc
    for plugin, slot, state in zip(plugins, slots, states):
        plugin.raw_state = state
        # Some VST3 processors serialize component state independently of the controller.
        apply_controls([plugin], slot.get("parameters", {}))


def save_program(plugins, paths, target):
    slots = []
    for plugin, path in zip(plugins, paths):
        state = plugin.raw_state
        if len(state) >= PROGRAM_LIMIT:
            raise InvalidInput("This native program exceeds the 32 MiB limit.")
        slots.append({"id": plugin_id(plugin, Path(path).suffix),
                      "state": base64.b64encode(state).decode("ascii"),
                      "parameters": {key: float(control.raw_value) for key, control in controls(plugin).items()
                                     if math.isfinite(control.raw_value) and 0 <= control.raw_value <= 1}})
    program = json.dumps({"format": "chromaforge-native-program", "version": 1,
                          "slots": slots}, separators=(",", ":")).encode()
    if len(program) > PROGRAM_LIMIT:
        raise InvalidInput("This native program exceeds the 32 MiB limit.")
    target.write_bytes(program)


def edit_plugins(plugins, close_event=None):
    for plugin in plugins:
        plugin.show_editor(close_event)


def open_plugin(path, name=None):
    try:
        return load_plugin(path, plugin_name=name)
    except ImportError as initial:
        # Some Windows host/plug-in combinations scan only the module inside a VST3 bundle.
        bundle = Path(path)
        if sys.platform != "win32" or not bundle.is_dir() or bundle.suffix.lower() != ".vst3":
            raise
        architecture = "arm64-win" if platform.machine().lower() in ("arm64", "aarch64") else "x86_64-win"
        folder = bundle / "Contents" / architecture
        modules = list(folder.glob("*.vst3"))
        module = folder / bundle.name
        if not module.is_file() and len(modules) == 1:
            module = modules[0]
        if not module.is_file():
            raise InvalidInput(f"The selected VST3 bundle has no module for {architecture}.") from initial
        try:
            return load_plugin(str(module), plugin_name=name)
        except ImportError as fallback:
            print(f"Native bundle scan: {initial}", file=sys.stderr)
            raise fallback


def load_chain(task):
    plugin = open_plugin(task["path"], task.get("name"))
    if task.get("preset"):
        plugin.load_preset(task["preset"])
    paths = [task["path"], *task.get("inserts", [])]
    inserts = [open_plugin(path) for path in paths[1:]]
    if any(not insert.is_effect for insert in inserts):
        raise InvalidInput("Every --insert after the first plug-in must be an effect.")
    plugins = [plugin, *inserts]
    if task.get("programData") is not None:
        from program import validate_program
        try:
            saved = validate_program(task["programData"])
        except ValueError as exc:
            raise InvalidInput(str(exc)) from exc
        restore_program_data(plugins, paths, saved)
    elif task.get("program"):
        restore_program(plugins, paths, Path(task["program"]))
    return plugins, paths


def job(directory):
    task = json.loads((directory / "task.json").read_text(encoding="utf-8"))
    plugins, paths = load_chain(task)
    plugin, *inserts = plugins
    if task["operation"] == "prepare":
        if task.get("edit"):
            edit_plugins(plugins)
        manifest = chain_description(plugins, paths)
        try:
            save_program(plugins, paths, directory / "session.cfprogram")
        except (ValueError, RuntimeError, AttributeError, TypeError):
            if not task.get("optionalSnapshot"):
                raise
            # A default launch can still monitor/print a device that cannot
            # serialize a complete program. Explicit edits/saves must fail
            # instead of silently losing the user's configured vendor state.
            manifest["programError"] = "This device cannot provide a complete program within the local 32 MiB allowance. Its desktop default remains available; print audio to preserve the sound."
        return manifest
    if task["operation"] == "describe":
        return chain_description(plugins, paths)
    if task["operation"] == "instrument":
        if not plugin.is_instrument:
            raise InvalidInput("This plug-in processes WAV audio. Select a WAV source.")
        request = task["input"]
        if not isinstance(request, dict):
            raise InvalidInput("The MIDI performance must be a JSON object.")
        messages, duration, rate = performance(request)
        apply_controls(plugins, request.get("parameters", {}))
        audio = plugin.process(messages, duration=duration, sample_rate=rate, num_channels=2)
    else:
        if not plugin.is_effect:
            raise InvalidInput("This plug-in plays MIDI. Choose a MIDI performance.")
        audio, rate = read_wave(directory / "input.wav", number(task["tail"], 0, 15, "Tail"))
        if task["operation"] == "track-insert":
            from track_insert import print_track
            return print_track(plugins, audio, rate, task["parameters"], directory / "output.wav", task.get("automation"))
        apply_controls(plugins, task["parameters"])
        audio = plugin.process(audio, sample_rate=rate)
    for insert in inserts:
        audio = insert.process(audio, sample_rate=rate)
    write_wave(directory / "output.wav", audio, rate)
    return {"frames": audio.shape[1]}


if __name__ == "__main__":
    folder = Path(sys.argv[1])
    try:
        response = {"ok": True, "result": job(folder)}
    except InvalidInput as exc:
        response = {"ok": False, "status": 422, "error": str(exc)}
    except Exception as exc:
        # The launcher's terminal has local error details. Never return local paths to the page.
        print(f'Native worker: {exc}', file=sys.stderr)
        response = {"ok": False, "status": 502,
                    "error": "The plug-in could not complete this operation. Check the companion terminal for details."}
    (folder / "result.json").write_text(json.dumps(response, allow_nan=False), encoding="utf-8")
