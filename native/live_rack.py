"""Lease independent, ordered effect instances to one Studio rack on the existing local port."""

import hmac
import math
import re
import secrets
import threading
import time

from live_host import LiveError, LiveHost, live_geometry
from program import NativeCatalog

MAX_CHANNELS = 4


class Opening:
    def __init__(self):
        self.cancelled = threading.Event()
        self.finished = threading.Event()


class Rack:
    def __init__(self):
        self.id = secrets.token_urlsafe(24)
        self.streams = {}
        self.last = {}
        self.closing = False
        self.wake = threading.Event()
        self.finished = threading.Event()


class NativeMonitoring:
    def __init__(self, selection, manifest, idle_seconds=8, catalog=None):
        self.selection = selection
        self.manifest = manifest
        self.catalog = catalog or NativeCatalog(selection, manifest)
        self.single = LiveHost(selection)
        self.guard = threading.Lock()
        self.idle_seconds = idle_seconds
        self.pending = None
        self.rack = None
        self.last_stopped = ""
        self.closed = False
        self.unreleased = []

    @property
    def key(self):
        return self.single.key

    def _reserve(self):
        with self.guard:
            if self.closed:
                raise LiveError(503, "The local studio is shutting down.")
            if self.unreleased:
                raise LiveError(
                    503,
                    "Restart the local studio to release a stopped native processor.",
                )
            if self.pending or self.rack or self.single.child is not None:
                raise LiveError(
                    409, "Stop the current native monitor before opening another one."
                )
            self.pending = Opening()
            # A new opening replaces the previous generation, even if the new
            # plug-in subsequently fails to start.
            self.last_stopped = ""
            return self.pending

    def _close_workers(self, hosts):
        failed = []
        for host in hosts:
            try:
                host.close()
            except (OSError, ValueError):
                failed.append(host)
        if failed:
            with self.guard:
                self.unreleased.extend(failed)
            raise LiveError(
                503, "Restart the local studio to release a stopped native processor."
            )

    def _release_reservation(self, pending):
        with self.guard:
            if self.pending is pending:
                self.pending = None
        pending.finished.set()

    def start(self, config, disconnected=lambda: False):
        live_geometry(config)
        try:
            selection, _ = self.catalog.resolve(config.get("pluginId", self.manifest["id"]), config.get("program"))
        except ValueError as exc:
            raise LiveError(409, str(exc)) from exc
        pending = self._reserve()
        try:
            self.single.close()
            self.single = LiveHost(selection)
            return self.single.start(
                config, lambda: pending.cancelled.is_set() or disconnected()
            )
        finally:
            self._release_reservation(pending)

    def _channels(self, config):
        live_geometry(config)
        plugin_id = config.get("pluginId", self.manifest["id"])
        channels = config.get("channels")
        if not isinstance(channels, list) or not 1 <= len(channels) <= MAX_CHANNELS:
            raise LiveError(
                422, "Choose one to four Studio tracks for native monitoring."
            )
        seen = set()
        validated = []
        for item in channels:
            if not isinstance(item, dict):
                raise LiveError(422, "Choose an existing Studio track.")
            if set(item) - {"trackId", "pluginId", "parameters", "program"}:
                raise LiveError(422, "This native host accepts a stereo main bus only. Sidechain pins, auxiliary outputs and browser-supplied plug-in paths are not accepted.")
            track = item.get("trackId")
            if (
                not isinstance(track, str)
                or not re.fullmatch(r"[a-zA-Z0-9_-]{1,96}", track)
                or track in seen
            ):
                raise LiveError(422, "Choose different Studio tracks with valid IDs.")
            seen.add(track)
            try:
                selection, manifest = self.catalog.resolve(item.get("pluginId", plugin_id), item.get("program"))
            except ValueError as exc:
                raise LiveError(409, str(exc)) from exc
            if manifest["kind"] != "effect":
                raise LiveError(422, "Choose an audio effect chain for each monitored track.")
            known = {p["id"] for p in manifest["parameters"]}
            controls = item.get("parameters", {})
            if (
                not isinstance(controls, dict)
                or len(controls) > 512
                or any(
                    k not in known
                    or type(v) not in (float, int)
                    or not 0 <= v <= 1
                    or not math.isfinite(v)
                    for k, v in controls.items()
                )
            ):
                raise LiveError(
                    422, "Use available effect controls with values from zero to one."
                )
            validated.append({**item, "selection": selection, "pluginId": manifest["id"]})
        return validated

    def start_rack(self, config, disconnected=lambda: False):
        channels = self._channels(config)
        pending = self._reserve()
        rack = Rack()
        hosts = []
        ready = []

        def cancelled():
            return pending.cancelled.is_set() or disconnected()

        try:
            for channel in channels:
                if cancelled():
                    raise LiveError(409, "The Studio track monitoring request ended.")
                host = LiveHost(channel["selection"], expire=False)
                hosts.append(host)
                result = host.start(
                    {
                        "frames": config["frames"],
                        "sampleRate": config["sampleRate"],
                        "parameters": channel.get("parameters", {}),
                    },
                    cancelled,
                )
                rack.streams[result["id"]] = host
                ready.append({"trackId": channel["trackId"], "pluginId": channel["pluginId"], **result})
            if cancelled():
                raise LiveError(409, "The Studio track monitoring request ended.")
            with self.guard:
                if self.closed or pending.cancelled.is_set():
                    raise LiveError(
                        409, "The local studio closed while opening the rack."
                    )
                now = time.monotonic()
                rack.last = {key: now for key in rack.streams}
                self.rack = rack
                self.pending = None
            threading.Thread(target=self._expire, args=(rack,), daemon=True).start()
            return {
                "id": rack.id,
                "maxLatencyFrames": max(r["latencyFrames"] for r in ready),
                "channels": ready,
            }
        except BaseException:
            # No stream or partial rack is published when any instance fails.
            if self.rack is rack:
                self._finish(rack)
            else:
                self._close_workers(hosts)
            raise
        finally:
            self._release_reservation(pending)

    def _expire(self, rack):
        while not rack.wake.wait(min(self.idle_seconds / 2, 1)):
            with self.guard:
                expired = (
                    self.rack is rack
                    and time.monotonic() - min(rack.last.values()) > self.idle_seconds
                )
            if expired:
                self._finish(rack)
                return

    def _finish(self, rack):
        with self.guard:
            if self.rack is not rack or rack.closing:
                return
            rack.closing = True
            rack.wake.set()
        released = False
        try:
            self._close_workers(rack.streams.values())
            released = True
        finally:
            with self.guard:
                if self.rack is rack:
                    if released:
                        self.last_stopped = rack.id
                    self.rack = None
            rack.finished.set()

    def stop_rack(self, key):
        with self.guard:
            rack = self.rack
            valid_key = isinstance(key, str) and key.isascii() and bool(key)
            # A stream can close moments before its owner's explicit Stop.
            # Acknowledge the completed teardown without touching a later lease.
            if (
                rack is None
                and valid_key
                and not self.pending
                and self.single.child is None
                and not self.closed
                and hmac.compare_digest(key, self.last_stopped)
            ):
                return
            if not rack or not valid_key or not hmac.compare_digest(key, rack.id):
                raise LiveError(409, "This Studio track monitoring session has ended.")
        self._finish(rack)
        rack.finished.wait()
        with self.guard:
            if self.unreleased:
                raise LiveError(
                    503,
                    "Restart the local studio to release a stopped native processor.",
                )

    def _channel(self, key):
        with self.guard:
            rack = self.rack
            if rack is None:
                return None, self.single
            host = rack.streams.get(key) if isinstance(key, str) else None
            if rack.closing or not host:
                raise LiveError(
                    409, "This Studio track monitoring stream is unavailable."
                )
            return rack, host

    def claim(self, key):
        rack, host = self._channel(key)
        host.claim(key)
        if rack:
            with self.guard:
                rack.last[key] = time.monotonic()

    def transfer(self, key, payload=None, controls=False, from_socket=False):
        rack, host = self._channel(key)
        if not rack:
            return host.transfer(key, payload, controls)
        if not from_socket:
            raise LiveError(
                409, "Use the assigned Studio track stream for rack audio and controls."
            )
        if payload is None:
            self._finish(rack)
            return
        with self.guard:
            rack.last[key] = time.monotonic()
        try:
            return host.transfer(key, payload, controls)
        except Exception:
            # A missing channel makes the graph compensation stale. The browser
            # restores the complete dry graph after any stream fails.
            self._finish(rack)
            raise

    def close(self):
        with self.guard:
            self.closed = True
            pending = self.pending
            if pending:
                pending.cancelled.set()
            rack = self.rack
        if pending and not pending.finished.wait(timeout=10):
            raise LiveError(
                503, "A native processor could not be released while opening."
            )
        self.single.close()
        if rack:
            self._finish(rack)
            rack.finished.wait()
        with self.guard:
            remaining, self.unreleased = self.unreleased, []
        self._close_workers(remaining)
