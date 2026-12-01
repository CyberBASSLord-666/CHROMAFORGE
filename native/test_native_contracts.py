"""Deterministic host/protocol checks; the DSP fixture is not a real vendor plug-in."""

import base64
import importlib.util
import json
import struct
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np

# These contract tests run without downloading or installing a third-party host.
# Actual VST3/AU qualification remains in test_companion.py and the platform gates.
if importlib.util.find_spec("pedalboard") is None:
    module = types.ModuleType("pedalboard")
    def unavailable(*args, **kwargs):
        raise RuntimeError("A real vendor plug-in host is not installed for this contract test.")
    module.load_plugin = unavailable
    sys.modules["pedalboard"] = module

from program import NativeCatalog, PROGRAM_BINARY_LIMIT, validate_program, program_chain_id
from automation import block_events, validate_automation
from live_host import LiveError
from live_rack import NativeMonitoring
from live_worker import LiveProcessor
from render_worker import InvalidInput, job, plugin_id, restore_program_data, save_program
from track_insert import print_track


class Control:
    def __init__(self, value):
        self.raw_value = value
        self.name, self.string_value, self.label = "Gain", str(value), ""


class GainFixture:
    """A stateful delay/gain test double with a hidden binary vendor-state field."""
    is_instrument = False
    is_effect = True
    manufacturer_name = "Contract fixture"

    def __init__(self, name="Gain", delay=7):
        self.name = name
        self.parameters = {"gain": Control(0.5)}
        self.reported_latency_samples = delay
        self.carry = np.zeros((2, delay), np.float32)
        self.raw_state = b"\x00\x01\xfe\xffHidden vendor program\x00"

    def process(self, pcm, **kwargs):
        combined = np.concatenate((self.carry, pcm * self.parameters["gain"].raw_value), axis=1)
        self.carry = combined[:, pcm.shape[1]:]
        return combined[:, :pcm.shape[1]]


def saved(plugin, state=None):
    return {"format": "chromaforge-native-program", "version": 1, "slots": [{
        "id": plugin_id(plugin, ".vst3"),
        "state": base64.b64encode(plugin.raw_state if state is None else state).decode(),
        "parameters": {"gain": 0.37},
    }]}


class NativeContracts(unittest.TestCase):
    def test_full_binary_state_and_exposed_controls_survive_data_only_restore(self):
        plugin = GainFixture()
        with tempfile.TemporaryDirectory() as tmp:
            destination = Path(tmp) / "snapshot.cfprogram"
            save_program([plugin], ["chosen.vst3"], destination)
            snapshot = validate_program(json.loads(destination.read_text()))
        original = plugin.raw_state
        plugin.raw_state = b"changed"
        plugin.parameters["gain"].raw_value = 0.9
        restore_program_data([plugin], ["chosen.vst3"], snapshot)
        self.assertEqual(plugin.raw_state, original)
        self.assertEqual(plugin.parameters["gain"].raw_value, 0.5)
        self.assertEqual(program_chain_id(snapshot), plugin_id(plugin, ".vst3"))
        self.assertNotIn("path", snapshot)

    def test_state_envelope_rejects_paths_mismatches_and_unbounded_or_noncanonical_data(self):
        plugin = GainFixture()
        for candidate in [{**saved(plugin), "path": "/unauthorized.vst3"},
                          {**saved(plugin), "pickle": "execute"},
                          saved(plugin, bytes(PROGRAM_BINARY_LIMIT + 1))]:
            with self.assertRaises(ValueError):
                validate_program(candidate)
        candidate = saved(plugin)
        candidate["slots"][0]["state"] = "AB=="
        with self.assertRaisesRegex(ValueError, "invalid vendor state"):
            validate_program(candidate)
        with self.assertRaises(InvalidInput):
            restore_program_data([GainFixture("Different")], ["chosen.vst3"], saved(plugin))

    def test_catalog_resolves_only_authorized_chains_and_keeps_paths_on_the_desktop(self):
        one, two = GainFixture("One"), GainFixture("Two")
        ids = [plugin_id(item, ".vst3") for item in (one, two)]
        manifests = [{"id": key, "name": name, "kind": "effect", "parameters": [{"id": "gain"}]} for key, name in zip(ids, ("One", "Two"))]
        catalog = NativeCatalog({"path": "/local/one.vst3"}, manifests[0], [({"path": "/local/two.vst3"}, manifests[1])])
        selected, _ = catalog.resolve(ids[1], saved(two))
        self.assertEqual(selected["path"], "/local/two.vst3")
        self.assertEqual(selected["programData"]["slots"][0]["state"], saved(two)["slots"][0]["state"])
        self.assertNotIn("/local/", json.dumps(catalog.describe()))
        capability = catalog.describe()[0]["hostCapabilities"]
        self.assertEqual((capability["mainInputChannels"], capability["mainOutputChannels"]), (2, 2))
        self.assertFalse(capability["sidechainInputs"])
        self.assertFalse(capability["auxiliaryOutputs"])
        with self.assertRaisesRegex(ValueError, "not authorized"):
            catalog.resolve("/tmp/attacker.vst3")
        with self.assertRaisesRegex(ValueError, "different"):
            catalog.resolve(ids[0], saved(two))

    def test_rack_opens_independent_chain_selections_and_closes_every_partial_worker(self):
        one, two = GainFixture("One"), GainFixture("Two")
        ids = [plugin_id(item, ".vst3") for item in (one, two)]
        manifests = [{"id": key, "kind": "effect", "parameters": [{"id": "gain"}]} for key in ids]
        catalog = NativeCatalog({"path": "one.vst3"}, manifests[0], [({"path": "two.vst3"}, manifests[1])])
        opened = []
        class Host:
            def __init__(self, selection, expire=True):
                self.selection, self.child, self.closed = selection, None, False
                self.key = ""
            def start(self, config, cancelled):
                opened.append(self)
                self.key = "worker-" + str(len(opened))
                return {"id": self.key, "latencyFrames": 4 if self.selection["path"] == "one.vst3" else 19}
            def close(self):
                self.closed = True
        config = {"sampleRate": 48000, "frames": 512, "channels": [
            {"trackId": "one", "pluginId": ids[0], "parameters": {"gain": 0.2}, "program": saved(one)},
            {"trackId": "two", "pluginId": ids[1], "parameters": {"gain": 0.8}, "program": saved(two)},
        ]}
        with patch("live_rack.LiveHost", Host):
            monitor = NativeMonitoring({"path": "one.vst3"}, manifests[0], catalog=catalog)
            reply = monitor.start_rack(config)
            self.assertEqual(reply["maxLatencyFrames"], 19)
            self.assertEqual([row["pluginId"] for row in reply["channels"]], ids)
            self.assertEqual([host.selection["path"] for host in opened], ["one.vst3", "two.vst3"])
            self.assertEqual([host.selection["programData"]["slots"][0]["id"] for host in opened], ids)
            monitor.stop_rack(reply["id"])
            self.assertTrue(all(host.closed for host in opened))
            monitor.close()
            opened.clear()
            original = Host.start
            def fail_second(instance, cfg, cancelled):
                if opened:
                    raise LiveError(422, "Fixture second worker could not open.")
                return original(instance, cfg, cancelled)
            partial = NativeMonitoring({"path": "one.vst3"}, manifests[0], catalog=catalog)
            with patch.object(Host, "start", fail_second):
                with self.assertRaisesRegex(LiveError, "second worker"):
                    partial.start_rack(config)
            self.assertTrue(opened and all(host.closed for host in opened))
            self.assertIsNone(partial.rack)
            self.assertIsNone(partial.pending)
            partial.close()

    def test_single_monitor_restores_only_an_authorized_program_and_releases_its_instance(self):
        plugin = GainFixture("Selected")
        key = plugin_id(plugin, ".vst3")
        manifest = {"id": key, "kind": "effect", "parameters": [{"id": "gain"}]}
        opened = []
        class Host:
            def __init__(self, selection, expire=True):
                self.selection, self.child, self.key = selection, None, ""
                self.closed = False
            def start(self, config, cancelled):
                self.child, self.key = object(), "single-fixture"
                opened.append(self)
                return {"id": self.key}
            def close(self):
                self.closed, self.child = True, None
        with patch("live_rack.LiveHost", Host):
            monitor = NativeMonitoring({"path": "selected.vst3"}, manifest)
            config = {"sampleRate": 48000, "frames": 256, "pluginId": key, "program": saved(plugin)}
            with self.assertRaisesRegex(LiveError, "not authorized"):
                monitor.start({**config, "pluginId": "unselected.vst3"})
            self.assertFalse(opened)
            monitor.start(config)
            self.assertEqual(opened[0].selection["programData"], saved(plugin))
            with self.assertRaisesRegex(LiveError, "Stop the current"):
                monitor.start(config)
            with self.assertRaisesRegex(LiveError, "stereo main bus"):
                monitor._channels({"sampleRate": 48000, "frames": 256, "channels": [
                    {"trackId": "one", "pluginId": key, "sidechain": "two"}]})
            monitor.close()
            self.assertTrue(opened[0].closed)

    def test_default_monitor_remains_available_when_vendor_cannot_serialize_but_explicit_saving_fails(self):
        class NoSnapshot(GainFixture):
            @property
            def raw_state(self):
                raise RuntimeError("Fixture vendor cannot serialize this program.")
            @raw_state.setter
            def raw_state(self, value):
                pass
        with tempfile.TemporaryDirectory() as tmp, patch("render_worker.load_chain", return_value=([NoSnapshot()], ["selected.vst3"])):
            folder = Path(tmp)
            (folder / "task.json").write_text(json.dumps({"operation": "prepare", "optionalSnapshot": True}))
            manifest = job(folder)
            self.assertIn("cannot provide", manifest["programError"])
            self.assertFalse((folder / "session.cfprogram").exists())
            (folder / "task.json").write_text(json.dumps({"operation": "prepare"}))
            with self.assertRaisesRegex(RuntimeError, "cannot serialize"):
                job(folder)

    def test_sample_offset_native_automation_matches_a_print_across_different_block_sizes(self):
        frames, rate, length = 512, 44100, 4096
        automation = validate_automation({"origin": 0, "lanes": [{"parameter": "gain", "defaultValue": 0.5, "points": [
            {"frame": 37, "value": 0.2, "curve": "linear"},
            {"frame": 1019, "value": 0.9, "curve": "hold"},
            {"frame": 1303, "value": 0.3, "curve": "linear"},
            {"frame": 2111, "value": 0.8, "curve": "hold"},
        ]}]})
        rng = np.random.default_rng(817)
        source = rng.uniform(-0.5, 0.5, (2, length)).astype(np.float32)
        host = LiveProcessor([GainFixture()], rate, frames, {})
        returns = []
        for sequence in range(length // frames + 1):
            start = sequence * frames
            pcm = source[:, start:start + frames] if start < length else np.zeros((2, frames), np.float32)
            host.control_message({"schedule": {"sequence": sequence, "events": block_events(automation, start, frames)}})
            response = host.block(struct.pack("<IH", sequence, 0) + np.ascontiguousarray(pcm, dtype="<f4").tobytes())
            returns.append(np.frombuffer(response, dtype="<f4", offset=4).reshape(2, frames))
        live = np.concatenate(returns, axis=1)[:, host.latency:host.latency + length]
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "print.wav"
            result = print_track([GainFixture()], source, rate, {}, target, automation)
            printed = np.frombuffer(target.read_bytes(), dtype="<f4", offset=58).reshape(length, 2).T
        self.assertEqual(result, {"frames": length, "latencyFrames": 7})
        np.testing.assert_array_equal(live, printed)
        # Independently check the abrupt point is on the intended input sample.
        np.testing.assert_allclose(printed[:, 1302], source[:, 1302] * 0.9, atol=1e-7)
        np.testing.assert_allclose(printed[:, 1303], source[:, 1303] * 0.3, atol=1e-7)

    def test_stale_control_generations_invalid_parameters_and_changed_latency_fail_closed(self):
        plugin = GainFixture()
        host = LiveProcessor([plugin], 48000, 256, {})
        with self.assertRaisesRegex(InvalidInput, "lost its place"):
            host.control_message({"schedule": {"sequence": 1, "events": []}})
        for events in [[{"offset": 256, "parameters": {"gain": 0.5}}],
                       [{"offset": 0, "parameters": {"unknown": 0.5}}],
                       [{"offset": 0, "parameters": {"gain": float("nan")}}]]:
            with self.assertRaises(InvalidInput):
                host.control_message({"schedule": {"sequence": 0, "events": events}})
        plugin.reported_latency_samples = 8
        with self.assertRaisesRegex(InvalidInput, "changed its delay"):
            host.block(struct.pack("<IH", 0, 0) + bytes(256 * 8))


if __name__ == "__main__":
    unittest.main()
