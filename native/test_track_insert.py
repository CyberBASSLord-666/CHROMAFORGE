"""Sample-alignment check through the actual selected VST3/AU track-print protocol."""

import hashlib
import http.client
import io
import json
import struct
import wave

import numpy as np

from companion import FRAMED_EFFECT
from render_worker import read_wave


def track_insert_test(host, evidence):
    rng = np.random.default_rng(315045)
    rate, frames = 44100, 44137  # exercise the partial final engine block
    source = rng.normal(0, 0.08, frames).astype(np.float32)
    source[:2048] = 0
    source[-3072:] = 0
    samples = np.stack([source, source * 0.55], axis=1)
    pcm = io.BytesIO()
    with wave.open(pcm, "wb") as out:
        out.setparams((2, 2, rate, frames, "NONE", "not compressed"))
        out.writeframes(np.rint(samples * 32768).astype("<i2").tobytes())

    def render(identifier):
        encoded = json.dumps(
            {"id": identifier, "operation": "track-insert", "parameters": {}, "tail": 0}
        ).encode()
        with_http = http.client.HTTPConnection(
            "127.0.0.1", host.server_port, timeout=120
        )
        try:
            with_http.request(
                "POST",
                "/native/v1/render",
                struct.pack(">I", len(encoded)) + encoded + pcm.getvalue(),
                {
                    "Content-Type": FRAMED_EFFECT,
                    "Authorization": "Bearer " + host.token,
                },
            )
            with with_http.getresponse() as result:
                return result.status, dict(result.getheaders()), result.read()
        finally:
            with_http.close()

    if render("wrong-chain")[0] != 409:
        raise AssertionError("Track insert accepted a different chain.")
    status, headers, body = render(host.manifest["id"])
    if status != 200:
        raise AssertionError((status, body[:200]))
    delay = int(headers["X-Chromaforge-Compensated-Frames"])
    assert headers["X-Chromaforge-Plugin-Id"] == host.manifest["id"]
    assert struct.unpack_from("<HH", body, 20) == (3, 2)
    assert struct.unpack_from("<H", body, 34)[0] == 32 and len(body) == 58 + frames * 8
    path = evidence / "native-track-compensated.wav"
    path.write_bytes(body)
    audio, decoded_rate = read_wave(path, 0)
    assert (
        decoded_rate == rate and audio.shape == (2, frames) and np.isfinite(audio).all()
    )
    # Compare aligned band-limited plug-in output to the input. The filter phase may
    # place the strongest correlation one or two samples away from the declared delay.
    start, end = 5000, 35000
    offsets = range(-128, 129)
    residual = max(
        offsets,
        key=lambda n: abs(np.dot(source[start:end], audio[0, start + n : end + n])),
    )
    correlation = float(
        np.corrcoef(source[start:end], audio[0, start + residual : end + residual])[
            0, 1
        ]
    )
    assert abs(residual) <= 3, (residual, delay)
    assert abs(correlation) > 0.25
    return {
        "file": path.name,
        "sha256": hashlib.sha256(body).hexdigest(),
        "compensatedFrames": delay,
        "residualCorrelationOffsetFrames": residual,
        "correlation": correlation,
        "sampleRate": rate,
        "frames": frames,
        "channels": 2,
        "format": "float32",
        "mismatchedChainRejected": True,
    }
