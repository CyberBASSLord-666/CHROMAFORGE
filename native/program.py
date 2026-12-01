"""Bounded, data-only vendor state; never accepts paths or executable serializers."""

import base64
import binascii
import hashlib
import json
import math
import re

PROGRAM_BINARY_LIMIT = 2 * 1024 * 1024
PROGRAM_JSON_LIMIT = 3 * 1024 * 1024


def host_capabilities():
    return {"version": 2, "embeddedPrograms": True, "parameterScheduling": True,
            "mainInputChannels": 2, "mainOutputChannels": 2,
            "sidechainInputs": False, "auxiliaryOutputs": False,
            "rampQuantumFrames": 128, "programBinaryLimit": PROGRAM_BINARY_LIMIT,
            "maxRackChannels": 4}


def validate_program(value):
    if (not isinstance(value, dict)
            or set(value) != {"format", "version", "slots"}
            or value.get("format") != "chromaforge-native-program"
            or type(value.get("version")) is not int or value["version"] != 1
            or not isinstance(value.get("slots"), list)
            or not 1 <= len(value["slots"]) <= 5):
        raise ValueError("Choose a version 1 native program with one to five slots.")
    slots, total = [], 0
    for slot in value["slots"]:
        if (not isinstance(slot, dict) or set(slot) != {"id", "state", "parameters"}
                or not isinstance(slot.get("id"), str)
                or not re.fullmatch(r"[a-f0-9]{64}", slot["id"])
                or not isinstance(slot.get("state"), str)
                or len(slot["state"]) > 4 * ((PROGRAM_BINARY_LIMIT + 2) // 3)):
            raise ValueError("The native program contains an invalid slot.")
        try:
            state = base64.b64decode(slot["state"], validate=True)
        except (ValueError, binascii.Error) as exc:
            raise ValueError("The native program contains invalid vendor state.") from exc
        # Reject non-canonical padding and trailing data, not just invalid characters.
        if base64.b64encode(state).decode("ascii") != slot["state"]:
            raise ValueError("The native program contains invalid vendor state.")
        total += len(state)
        if total > PROGRAM_BINARY_LIMIT:
            raise ValueError("Embedded native programs support up to 2 MiB of vendor state. Keep a local program and a printed fallback for this device.")
        parameters = slot.get("parameters")
        if (not isinstance(parameters, dict) or len(parameters) > 512 or any(
                not isinstance(k, str) or not k or len(k) > 256
                or type(v) not in (int, float) or not math.isfinite(v) or not 0 <= v <= 1
                for k, v in parameters.items())):
            raise ValueError("The native program contains invalid parameter values.")
        slots.append({"id": slot["id"], "state": slot["state"], "parameters": dict(parameters)})
    result = {"format": "chromaforge-native-program", "version": 1, "slots": slots}
    if len(json.dumps(result, separators=(",", ":")).encode()) > PROGRAM_JSON_LIMIT:
        raise ValueError("The embedded native program exceeds its metadata allowance.")
    return result


def program_chain_id(value):
    ids = [slot["id"] for slot in value["slots"]]
    return ids[0] if len(ids) == 1 else hashlib.sha256("\0".join(ids).encode()).hexdigest()


class NativeCatalog:
    """Only launch-time desktop selections can authorize a native library path."""

    def __init__(self, selection, manifest, additional=()):
        self.entries = {}
        for chosen, info in [(selection, manifest), *additional]:
            key = info.get("id")
            if not isinstance(key, str) or not key or key in self.entries:
                raise ValueError("Choose each effect chain once in the desktop launcher.")
            self.entries[key] = (dict(chosen), {**info, "hostCapabilities": host_capabilities()})

    def describe(self):
        # Manifests contain names, parameter metadata and opaque vendor state only.
        # Native filesystem paths remain exclusively in the desktop selection.
        return [dict(info) for _, info in self.entries.values()]

    def resolve(self, key, program=None):
        if not isinstance(key, str) or key not in self.entries:
            raise ValueError("This chain is not authorized in the desktop launcher. Select its installed plug-ins there and reopen the studio.")
        selection, manifest = self.entries[key]
        selected = dict(selection)
        if program is not None:
            saved = validate_program(program)
            if program_chain_id(saved) != key:
                raise ValueError("This native program belongs to a different plug-in or insert order.")
            selected.pop("program", None)
            selected.pop("preset", None)
            selected["programData"] = saved
        return selected, manifest
