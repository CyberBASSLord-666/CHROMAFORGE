"""Process one fixed stereo block at a time in an isolated native plug-in process."""

import json
import struct
import sys

import numpy as np

from render_worker import InvalidInput, apply_controls, controls, load_chain

HEADER = struct.Struct("<IH")
EVENT = struct.Struct("<HBBB")
MAX_MIDI = 512


class LiveProcessor:
    def __init__(self, plugins, rate, frames, parameters):
        self.plugins, self.rate, self.frames = plugins, rate, frames
        self.instrument = plugins[0].is_instrument
        self.sequence = 0
        # Vendor parameter discovery can exceed 100 ms on first access.
        # Warm Pedalboard's parameter cache before accepting the first live block.
        for plugin in plugins:
            controls(plugin)
        apply_controls(plugins, parameters)
        # Prepare buses and let hosts which initially buffer output reach steady state.
        for _ in range(1 + (rate * 2) // frames):
            warm = self.run([], np.zeros((2, frames), np.float32))
            if warm.shape == (2, frames):
                break
        else:
            raise InvalidInput("This plug-in buffers too much audio for live monitoring.")
        self.latency = self.delay()

    def delay(self):
        latency = sum(max(0, int(p.reported_latency_samples)) for p in self.plugins)
        if latency > self.rate * 2:
            raise InvalidInput("Choose a live chain reporting under two seconds of delay.")
        return latency

    def run(self, midi, pcm):
        first, *rest = self.plugins
        if self.instrument:
            output = first.process(
                midi,
                duration=self.frames / self.rate,
                sample_rate=self.rate,
                num_channels=2,
                buffer_size=self.frames,
                reset=False,
            )
        else:
            output = first.process(pcm, sample_rate=self.rate, buffer_size=self.frames, reset=False)
        for insert in rest:
            if not output.size:
                break
            output = insert.process(
                output, sample_rate=self.rate, buffer_size=self.frames, reset=False
            )
        if output.ndim == 2 and output.shape[0] == 1:
            output = np.repeat(output, 2, axis=0)
        return output

    def block(self, data):
        if len(data) < HEADER.size:
            raise InvalidInput("Incomplete live block.")
        sequence, count = HEADER.unpack_from(data)
        if sequence != self.sequence or count > MAX_MIDI:
            raise InvalidInput("The live stream lost its place. Start live monitoring again.")
        offset = HEADER.size + count * EVENT.size
        expected = offset if self.instrument else offset + self.frames * 8
        if len(data) != expected or (count and not self.instrument):
            raise InvalidInput("Incorrect live block layout.")
        midi, previous = [], 0
        for pos in range(HEADER.size, offset, EVENT.size):
            frame, status, a, b = EVENT.unpack_from(data, pos)
            if not previous <= frame < self.frames or not 0x80 <= status <= 0xEF or max(a, b) > 127:
                raise InvalidInput("Invalid MIDI event in live block.")
            msg = bytes((status, a)) if 0xC0 <= status <= 0xDF else bytes((status, a, b))
            midi.append((msg, frame / self.rate))
            previous = frame
        pcm = (
            None
            if self.instrument
            else np.frombuffer(data, dtype="<f4", offset=offset).reshape(2, self.frames)
        )
        if pcm is not None and not np.isfinite(pcm).all():
            raise InvalidInput("The live input contains invalid audio.")
        output = self.run(midi, pcm)
        if output.shape != (2, self.frames) or not np.isfinite(output).all():
            raise InvalidInput("The plug-in returned an incomplete or invalid live block.")
        if self.delay() != self.latency:
            raise InvalidInput(
                "The plug-in changed its delay. Restart live monitoring to align it."
            )
        self.sequence += 1
        return struct.pack("<I", sequence) + np.ascontiguousarray(output, dtype="<f4").tobytes()


def worker(pipe, selection, rate, frames, parameters):
    try:
        plugins, _ = load_chain(selection)
        processor = LiveProcessor(plugins, rate, frames, parameters)
        pipe.send((True, processor.latency))
        while True:
            data = pipe.recv_bytes(262145)
            if not data:
                return
            if data[0] == 2:
                apply_controls(processor.plugins, json.loads(data[1:]))
                pipe.send_bytes(b"\x01")
                continue
            result = processor.block(data[1:])
            pipe.send_bytes(b"\x01" + result)
    except (EOFError, BrokenPipeError):
        pass
    except Exception as exc:
        print("Live native processing:", str(exc), file=sys.stderr, flush=True)
        message = (
            str(exc)
            if isinstance(exc, InvalidInput)
            else "The native processor stopped. Check its terminal."
        )
        try:
            if "processor" in locals():
                pipe.send_bytes(b"\x00" + message.encode("utf-8")[:512])
            else:
                pipe.send((False, message))
        except (BrokenPipeError, OSError):
            pass
    finally:
        pipe.close()
