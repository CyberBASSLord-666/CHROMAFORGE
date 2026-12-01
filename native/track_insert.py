"""Render a portable stereo insert from time zero, compensating the host-reported delay."""

import struct

import numpy as np

from live_worker import LiveProcessor
from render_worker import InvalidInput
from automation import block_events, validate_automation


def print_track(plugins, samples, rate, parameters, path, automation=None):
    if rate != 44100 or samples.shape[0] != 2:
        raise InvalidInput("A Studio track insert needs stereo 44.1 kHz source audio.")
    frames = samples.shape[1]
    block_size = 1024
    host = LiveProcessor(plugins, rate, block_size, parameters)
    try:
        automation = validate_automation(automation)
    except ValueError as exc:
        raise InvalidInput(str(exc)) from exc
    delay = host.latency
    # Streaming reset=False keeps continuous device state and does not perform the
    # offline host's implicit trimming. Skip the serial chain delay exactly once.
    end = frames + delay
    data_bytes = frames * 8
    with path.open("wb") as stream:
        stream.write(
            struct.pack(
                "<4sI4s4sIHHIIHHH4sII4sI",
                b"RIFF",
                data_bytes + 50,
                b"WAVE",
                b"fmt ",
                18,
                3,
                2,
                rate,
                rate * 8,
                8,
                32,
                0,
                b"fact",
                4,
                frames,
                b"data",
                data_bytes,
            )
        )
        for start in range(0, end, block_size):
            source = np.zeros((2, block_size), dtype=np.float32)
            count = min(block_size, max(0, frames - start))
            if count:
                source[:, :count] = samples[:, start : start + count]
            output = host.run_timed([], source, block_events(automation, start, block_size))
            if output.shape != source.shape or not np.isfinite(output).all():
                raise InvalidInput(
                    "The effect returned invalid audio. The original track is intact."
                )
            if host.delay() != delay:
                raise InvalidInput(
                    "The effect changed its latency during the print. Choose a fixed-latency program."
                )
            first = max(0, delay - start)
            last = min(block_size, end - start)
            if first < last:
                stream.write(
                    np.ascontiguousarray(output[:, first:last].T, dtype="<f4").tobytes()
                )
    return {"frames": frames, "latencyFrames": delay}
