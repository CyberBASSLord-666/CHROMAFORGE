"""Exercise two real native instances through the browser's authenticated rack sockets."""

import hashlib
import json
import socket
import struct
import threading
import time
from contextlib import ExitStack
from pathlib import Path
from unittest.mock import patch

import numpy as np
from live_host import LiveError, LiveHost
from render_worker import write_wave
from websockets.sync.client import connect


def eventually(fn, timeout=4):
    until = time.monotonic() + timeout
    while not fn() and time.monotonic() < until:
        time.sleep(0.02)
    assert fn()


def correlation(source, wet, first, last, lag):
    x = source[first:last]
    y = wet[first + lag : last + lag]
    return float(np.dot(x, y) / (np.linalg.norm(x) * np.linalg.norm(y)))


def live_rack_test(host, evidence, request, output_gain_key):
    route = "/native/v1/live/"
    rate, frames, blocks = 48000, 512, 96
    gain = output_gain_key(host.manifest["parameters"])
    channels = [
        {"trackId": "room-mic", "parameters": {gain: 0.22, "oversampling": 0}},
        {"trackId": "synth-bus", "parameters": {gain: 0.78, "oversampling": 0.75}},
    ]
    cfg = {
        "sampleRate": rate,
        "frames": frames,
        "pluginId": host.manifest["id"],
        "channels": channels,
    }

    def start(config=cfg, **kw):
        code, _, raw = request(
            host, "POST", route + "rack/start", json.dumps(config), **kw
        )
        return code, json.loads(raw)

    def stop(key):
        return request(
            host, "POST", route + "rack/stop", b"", {"X-Chromaforge-Live": key}
        )[0]

    def stream(stack, item, token=None):
        sock = stack.enter_context(
            connect(
                host.origin.replace("http://", "ws://") + route + "stream",
                origin=host.origin,
                proxy=None,
            )
        )
        sock.send(json.dumps({"authorization": token or host.token, "id": item["id"]}))
        return sock

    assert start(auth=False)[0] == 401
    assert start(headers={"Origin": "https://example.invalid"})[0] == 403
    assert start({**cfg, "pluginId": "another-chain"})[0] == 409
    assert start({**cfg, "channels": channels * 3})[0] == 422
    assert start({**cfg, "channels": channels[:1] * 2})[0] == 422
    assert start({**cfg, "channels": [{"trackId": "bad/target"}]})[0] == 422
    assert (
        start(
            {**cfg, "channels": [{"trackId": "valid", "parameters": {"unknown": 0}}]}
        )[0]
        == 422
    )

    # The second worker can fail after the first has loaded its genuine plug-in.
    # Nothing is advertised and every successfully opened child must be reaped.
    created = []
    original = LiveHost.start

    def second_fails(instance, config, cancelled):
        created.append(instance)
        if len(created) == 2:
            raise LiveError(422, "Simulated second instance unavailable.")
        return original(instance, config, cancelled)

    with patch.object(LiveHost, "start", second_fails):
        assert start()[0] == 422
    assert len(created) == 2 and all(x.child is None for x in created)
    assert not host.live.rack and not host.live.pending

    # Drop an actual HTTP socket while the first genuine worker is ready but
    # the rest of the rack is still opening. The preparing tab owns the lease
    # and a competing start must return promptly without spawning another child.
    entered = threading.Event()
    interrupted = []

    def gated(instance, config, cancelled):
        original(instance, config, cancelled)
        interrupted.append(instance)
        entered.set()
        until = time.monotonic() + 6
        while not cancelled() and time.monotonic() < until:
            time.sleep(0.02)
        if not cancelled():
            raise AssertionError(
                "Abandoned rack startup did not see the closed socket."
            )
        raise LiveError(409, "Startup cancelled.")

    with patch.object(LiveHost, "start", gated):
        raw = json.dumps(cfg).encode()
        with socket.create_connection(
            ("127.0.0.1", host.server_port), timeout=10
        ) as conn:
            conn.sendall(
                (
                    f"POST {route}rack/start HTTP/1.1\r\nHost: {host.expected_host}\r\n"
                    f"Authorization: Bearer {host.token}\r\nContent-Length: {len(raw)}\r\n\r\n"
                ).encode()
                + raw
            )
            assert entered.wait(8)
            assert start()[0] == 409
            conn.shutdown(socket.SHUT_RDWR)
        eventually(lambda: host.live.pending is None, 8)
    assert (
        interrupted
        and all(h.child is None for h in interrupted)
        and host.live.rack is None
    )

    code, opened = start()
    assert code == 200, opened
    sessions = opened["channels"]
    assert [x["trackId"] for x in sessions] == [x["trackId"] for x in channels]
    assert len({x["id"] for x in sessions}) == 2
    latencies = [x["latencyFrames"] for x in sessions]
    assert opened["maxLatencyFrames"] == max(latencies)
    assert latencies[0] != latencies[1], latencies
    owned = list(host.live.rack.streams.values())
    assert len({h.child.pid for h in owned}) == 2
    assert start()[0] == 409
    assert (
        request(
            host,
            "POST",
            route + "start",
            json.dumps({"sampleRate": rate, "frames": frames}),
        )[0]
        == 409
    )
    assert stop("not-the-owner") == 409
    assert (
        request(
            host,
            "POST",
            route + "block",
            b"",
            {"X-Chromaforge-Live": sessions[0]["id"]},
        )[0]
        == 409
    )

    rng = np.random.default_rng(19027)
    inputs = rng.normal(0, 0.025, (2, blocks * frames)).astype("<f4")
    outputs = [[], []]
    times = []
    with ExitStack() as stack:
        wrong = stream(stack, sessions[0], "invalid")
        assert "error" in json.loads(wrong.recv(timeout=3))
        sockets = []
        for channel in sessions:
            sock = stream(stack, channel)
            assert json.loads(sock.recv(timeout=3))["ready"]
            sockets.append(sock)
        duplicate = stream(stack, sessions[0])
        assert "error" in json.loads(duplicate.recv(timeout=3))
        for seq in range(blocks):
            if seq == blocks // 2:
                for sock, value in zip(sockets, [0.78, 0.22]):
                    sock.send(json.dumps({gain: value}))
                    assert json.loads(sock.recv(timeout=3))["applied"]
            begin = time.perf_counter()
            for n, sock in enumerate(sockets):
                signal = inputs[n, seq * frames : (seq + 1) * frames]
                pcm = np.stack([signal, signal * 0.625])
                sock.send(struct.pack("<IH", seq, 0) + pcm.tobytes())
            for n, sock in enumerate(sockets):
                raw = sock.recv(timeout=3)
                assert (
                    len(raw) == 4 + frames * 8
                    and struct.unpack_from("<I", raw)[0] == seq
                )
                outputs[n].append(
                    np.frombuffer(raw, "<f4", offset=4).reshape(2, frames)
                )
            times.append((time.perf_counter() - begin) * 1000)
        # An invalid sequence in channel B invalidates the graph. A cannot keep
        # delivering audio under the obsolete compensation plan.
        sockets[1].send(struct.pack("<IH", blocks + 5, 0) + bytes(frames * 8))
        assert "error" in json.loads(sockets[1].recv(timeout=3))
        sockets[0].send(struct.pack("<IH", blocks, 0) + bytes(frames * 8))
        assert "error" in json.loads(sockets[0].recv(timeout=3))
    eventually(lambda: host.live.rack is None)
    assert all(h.child is None for h in owned)
    assert (
        stop(opened["id"]) == 200
    )  # The failed socket completed this owner's teardown.
    assert stop("") == 409 and stop("not-the-owner") == 409
    rows = []
    for n in range(2):
        out = np.concatenate(outputs[n], axis=1)
        assert np.isfinite(out).all()
        ratios = []
        for begin_block, end_block in [(18, 42), (70, 90)]:
            x = inputs[n, begin_block * frames : end_block * frames]
            y = out[0, begin_block * frames : end_block * frames]
            ratios.append(float(np.sqrt(np.mean(y * y) / np.mean(x * x))))
        expected = latencies[n]
        positions = range(max(0, expected - 96), expected + 97)
        a, b = 18 * frames, 42 * frames

        best = max((correlation(inputs[n], out[0], a, b, d), d) for d in positions)[1]
        coherence = correlation(inputs[n], out[0], a, b, best)
        other = max(abs(correlation(inputs[1 - n], out[0], a, b, d)) for d in positions)
        assert coherence > 0.35 and other < 0.1, (coherence, other)
        assert abs(best - expected) <= 8, (expected, best)
        filename = "native-rack-" + channels[n]["trackId"] + ".wav"
        write_wave(evidence / filename, out, rate)
        rows.append(
            {
                "trackId": channels[n]["trackId"],
                "reportedLatencyFrames": expected,
                "measuredCorrelationPeakFrames": best,
                "ownInputCorrelation": coherence,
                "otherInputPeakCorrelation": other,
                "earlyTransferRms": ratios[0],
                "lateTransferRms": ratios[1],
                "wav": filename,
                "fileSha256": hashlib.sha256(
                    (evidence / filename).read_bytes()
                ).hexdigest(),
            }
        )
    assert rows[0]["lateTransferRms"] > rows[0]["earlyTransferRms"] * 4, rows
    assert rows[1]["earlyTransferRms"] > rows[1]["lateTransferRms"] * 4, rows

    # A stale rack key cannot stop its replacement, and abandoned racks expire.
    code, replacement = start({**cfg, "channels": channels[:1]})
    assert code == 200 and replacement["id"] != opened["id"]
    assert stop(opened["id"]) == 409
    assert stop(replacement["id"]) == 200 and host.live.rack is None
    assert stop(replacement["id"]) == 200 and stop(opened["id"]) == 409
    # An intervening single-stream monitor also consumes the previous
    # generation; even after it closes the old rack ID stays invalid.
    code, _, single = request(
        host,
        "POST",
        route + "start",
        json.dumps({"sampleRate": rate, "frames": frames}),
    )
    assert code == 200 and stop(replacement["id"]) == 409
    assert (
        request(
            host,
            "POST",
            route + "stop",
            b"",
            {"X-Chromaforge-Live": json.loads(single)["id"]},
        )[0]
        == 200
    )
    assert stop(replacement["id"]) == 409
    # A real change to a vendor's oversampling mode changes its reported delay.
    # Discard every path before the next compensated graph can play a stale block.
    code, dynamic = start({**cfg, "channels": channels[:1]})
    assert code == 200
    with ExitStack() as stack:
        dynamic_socket = stream(stack, dynamic["channels"][0])
        assert json.loads(dynamic_socket.recv(timeout=3))["ready"]
        dynamic_socket.send(json.dumps({"oversampling": 0.75}))
        assert json.loads(dynamic_socket.recv(timeout=3))["applied"]
        dynamic_socket.send(struct.pack("<IH", 0, 0) + bytes(frames * 8))
        assert "delay" in json.loads(dynamic_socket.recv(timeout=3))["error"]
    eventually(lambda: host.live.rack is None)

    maximum = [dict(c, trackId="lane-" + str(n)) for n, c in enumerate(channels * 2)]
    code, full = start({**cfg, "channels": maximum})
    assert code == 200 and len(full["channels"]) == 4
    processes = list(host.live.rack.streams.values())
    with ExitStack() as stack:
        sockets = [stream(stack, c) for c in full["channels"]]
        for sock in sockets:
            assert json.loads(sock.recv(timeout=3))["ready"]
            sock.send(struct.pack("<IH", 0, 0) + bytes(frames * 8))
        for sock in sockets:
            assert isinstance(sock.recv(timeout=3), bytes)
        sockets[0].close()
        eventually(lambda: host.live.rack is None)
        assert stop(full["id"]) == 200
    assert all(h.child is None for h in processes)

    # Model a worker that no longer reads the pipe while its WebSocket is
    # sending a block. Stop must interrupt that actual child instead of waiting
    # for the missing read, and release every other process in the rack.
    code, stalled = start()
    assert code == 200
    stalled_hosts = list(host.live.rack.streams.values())
    blocked = stalled_hosts[0]
    child, pipe = blocked.child, blocked.pipe
    writing = threading.Event()

    class BlockedWrite:
        def __getattr__(self, name):
            return getattr(pipe, name)

        def send_bytes(self, _data):
            writing.set()
            until = time.monotonic() + 8
            while child.is_alive() and time.monotonic() < until:
                time.sleep(0.01)
            if child.is_alive():
                raise AssertionError(
                    "Closing the rack waited for a blocked native writer."
                )
            raise BrokenPipeError("Stopped native reader.")

    with ExitStack() as stack:
        sock = stream(stack, stalled["channels"][0])
        assert json.loads(sock.recv(timeout=3))["ready"]
        blocked.pipe = BlockedWrite()
        sock.send(struct.pack("<IH", 0, 0) + bytes(frames * 8))
        assert writing.wait(3)
        before_stop = time.monotonic()
        assert stop(stalled["id"]) == 200
        stalled_stop_seconds = time.monotonic() - before_stop
        assert stalled_stop_seconds < 4
        assert "error" in json.loads(sock.recv(timeout=3))
    assert all(h.child is None for h in stalled_hosts)

    previous = host.live.idle_seconds
    try:
        host.live.idle_seconds = 0.4
        assert start({**cfg, "channels": channels[:1]})[0] == 200
        abandoned = list(host.live.rack.streams.values())
        eventually(lambda: host.live.rack is None)
        assert all(x.child is None for x in abandoned)
    finally:
        host.live.idle_seconds = previous
    # If the OS does not release a native process, no successful teardown
    # receipt may be issued and the next generation may not start. Shutdown
    # retries the quarantined process after the controlled fault is lifted.
    code, orphan = start({**cfg, "channels": channels[:1]})
    assert code == 200
    remaining = next(iter(host.live.rack.streams.values()))
    with patch.object(
        remaining, "close", side_effect=OSError("Simulated unresponsive OS worker.")
    ):
        assert stop(orphan["id"]) == 503
        assert stop(orphan["id"]) == 409 and start()[0] == 503
    host.live.close()
    assert remaining.child is None
    return {
        "plugin": host.manifest["name"],
        "kind": host.manifest["kind"],
        "format": Path(host.selection["path"]).suffix.lstrip(".").upper(),
        "rate": rate,
        "framesPerBlock": frames,
        "orderedBlocksPerTrack": blocks,
        "independentNativeProcesses": 2,
        "maxLatencyFrames": max(latencies),
        "channels": rows,
        "stalledWorkerStopSeconds": stalled_stop_seconds,
        "pairedSocketRoundTripMsMedian": float(np.median(times)),
        "pairedSocketRoundTripMsP95": float(np.percentile(times, 95)),
        "cases": [
            "authorization",
            "same origin",
            "exclusive rack",
            "bounded track count",
            "unique channels",
            "per-channel parameter changes",
            "separate plugin delays",
            "no cross-channel bleed",
            "bad sequence terminates rack",
            "half-started rack reaped",
            "stale stop rejected",
            "idle rack reaped",
            "fresh rack opened after failure",
            "four channels opened and streamed",
            "concurrent startup excluded",
            "abandoned authenticated startup reaped",
            "dynamic plug-in latency invalidates rack",
            "socket disconnect releases all channels",
            "stalled pipe writer interrupted and all children reaped",
            "matching stop acknowledged after stream failure, disconnect and repeated stop",
            "new rack or single monitor invalidates the prior stop receipt",
            "failed cleanup blocks new workers and shutdown retries release",
        ],
    }
