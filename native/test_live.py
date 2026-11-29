"""Verify continuous plug-in state over the same authenticated block API as the studio."""

import hashlib
import json
import struct
import time

import numpy as np

from render_worker import write_wave


def verify_socket(host, config, request):
    from websockets.sync.client import connect
    from websockets.exceptions import InvalidStatus

    uri = host.origin.replace("http://", "ws://") + "/native/v1/live/stream"
    try:
        with connect(uri, origin="https://example.invalid", proxy=None):
            raise AssertionError("Accepted an unrelated origin.")
    except InvalidStatus as exc:
        assert exc.response.status_code == 403
    code, _, payload = request(host, "POST", "/native/v1/live/start", config)
    assert code == 200
    key = json.loads(payload)["id"]
    for invalid in [
        {"authorization": "wrong", "id": key},
        {"authorization": host.token, "id": "wrong"},
    ]:
        with connect(uri, origin=host.origin, proxy=None) as stream:
            stream.send(json.dumps(invalid))
            assert "error" in json.loads(stream.recv(timeout=3))
    with connect(uri, origin=host.origin, proxy=None) as stream:
        stream.send(json.dumps({"authorization": host.token, "id": key}))
        assert json.loads(stream.recv(timeout=3))["ready"]
        with connect(uri, origin=host.origin, proxy=None) as second:
            second.send(json.dumps({"authorization": host.token, "id": key}))
            assert "error" in json.loads(second.recv(timeout=3))
        body = struct.pack("<IH", 0, 0)
        if host.manifest["kind"] == "effect":
            body += bytes(1024 * 8)
        # Fragmentation uses the WebSocket library’s frame parser and the exact packet validator.
        stream.send([body[:2], body[2:]])
        reply = stream.recv(timeout=3)
        assert len(reply) == 4 + 1024 * 8 and struct.unpack_from("<I", reply)[0] == 0
    for _ in range(100):
        if not host.live.key:
            break
        time.sleep(0.01)
    assert not host.live.key


def live_blocks_test(host, evidence, request, gain_key=None):
    rate, frames = 48000, 1024
    kind = host.manifest["kind"]
    name = "native-live-" + kind
    config = json.dumps({"sampleRate": rate, "frames": frames, "parameters": {}})
    route = "/native/v1/live/"
    assert request(host, "POST", route + "start", config, auth=False)[0] == 401
    assert request(host, "POST", route + "start", '{"frames":16}')[0] == 422
    code, _, payload = request(host, "POST", route + "start", config)
    assert code == 200, payload
    info = json.loads(payload)
    headers = {"X-Chromaforge-Live": info["id"], "Content-Type": "application/octet-stream"}
    assert request(host, "POST", route + "start", config)[0] == 409
    assert request(host, "POST", route + "stop", b"", {"X-Chromaforge-Live": "other"})[0] == 409
    times, output = [], []
    seed = np.random.default_rng(3927)
    source = np.asarray(seed.uniform(-0.08, 0.08, 64 * frames), dtype="<f4")
    for i in range(64):
        messages = []
        if kind == "instrument":
            if i == 4:
                messages = [(128, 0x90, 60, 112)]
            if i == 32:
                messages = [(128, 0x80, 60, 32)]
        body = struct.pack("<IH", i, len(messages)) + b"".join(
            struct.pack("<HBBB", *v) for v in messages
        )
        if kind == "effect":
            samples = source[i * frames : (i + 1) * frames]
            body += np.stack([samples, samples]).tobytes()
        start = time.perf_counter()
        code, _, data = request(host, "POST", route + "block", body, headers)
        times.append(1000 * (time.perf_counter() - start))
        assert (
            code == 200 and len(data) == 4 + 8 * frames and struct.unpack_from("<I", data)[0] == i
        ), (i, code, data[:35])
        output.append(np.frombuffer(data, dtype="<f4", offset=4).reshape(2, frames))
    output = np.concatenate(output, axis=1)
    measured = {
        "name": host.manifest["name"],
        "sampleRate": rate,
        "framesPerBlock": frames,
        "blocks": 64,
        "reportedLatencyFrames": info["latencyFrames"],
        "blockRoundTripMsP50": float(np.median(times)),
        "blockRoundTripMsP95": float(np.percentile(times, 95)),
    }
    if kind == "instrument":
        rms = lambda segment: float(np.sqrt(np.mean(segment**2)))
        early = rms(output[:, : 4 * frames + 128])
        held = rms(output[:, 14 * frames : 31 * frames])
        released = rms(output[:, 55 * frames :])
        assert held > 0.0002 and early < held * 0.15 and released < held * 0.18, (
            early,
            held,
            released,
        )
        measured.update(beforeNoteRms=early, heldAcrossBlocksRms=held, releasedRms=released)
    else:
        # Compare the calibrated broadband input to the sustained effect output well after startup.
        # CHOW can filter/saturate and need not have its waveform peak on its declared delay.
        assert np.isfinite(output).all() and 0.00001 < np.max(abs(output)) < 4
        start, end = 8 * frames, 44 * frames
        dots = [np.dot(source[start:end], output[0, start + i : end + i]) for i in range(256)]
        measured["correlationPeakDelayFrames"] = int(np.argmax(np.abs(dots)))
        measured["outMinusInRms"] = float(np.sqrt(np.mean((source - output[0]) ** 2)))
        assert measured["outMinusInRms"] > 0.001
        gain = gain_key(host.manifest["parameters"])
        levels = []
        test_tone = (0.05 * np.sin(np.arange(frames) * 2 * np.pi * 8 / frames)).astype("<f4")
        tone = np.stack([test_tone, test_tone]).tobytes()
        for pass_number, value in enumerate([0.2, 0.8]):
            code, _, reply = request(
                host, "POST", route + "controls", json.dumps({gain: value}), headers
            )
            assert code == 200 and json.loads(reply)["applied"]
            for j in range(12):
                sequence = 64 + 12 * pass_number + j
                code, _, reply = request(
                    host, "POST", route + "block", struct.pack("<IH", sequence, 0) + tone, headers
                )
                assert code == 200 and struct.unpack_from("<I", reply)[0] == sequence
            levels.append(float(np.sqrt(np.mean(np.frombuffer(reply, dtype="<f4", offset=4) ** 2))))
        assert levels[1] > levels[0] * 1.5, levels
        measured["liveControlGainRatio"] = levels[1] / levels[0]
    wav = evidence / (name + ".wav")
    write_wave(wav, output, rate)
    measured["sha256"] = hashlib.sha256(wav.read_bytes()).hexdigest()
    assert request(host, "POST", route + "stop", b"", headers)[0] == 200
    assert request(host, "POST", route + "block", body, headers)[0] == 409
    # A second session starts at sequence zero; stale or missing blocks must end it.
    code, _, payload = request(host, "POST", route + "start", config)
    assert code == 200
    replacement = {"X-Chromaforge-Live": json.loads(payload)["id"]}
    assert request(host, "POST", route + "block", body, replacement)[0] == 422
    assert request(host, "POST", route + "block", body, replacement)[0] == 409
    verify_socket(host, config, request)
    measured["authenticatedWebSocket"] = True
    return measured
