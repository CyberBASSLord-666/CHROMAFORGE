"""Process one fixed stereo block at a time in an isolated native plug-in process."""

import json
import struct
import sys

import numpy as np

from render_worker import InvalidInput, apply_controls, controls, load_chain
from automation import validate_events

HEADER = struct.Struct("<IH")
EVENT = struct.Struct("<HBBB")
MAX_MIDI = 512


class LiveProcessor:
    def __init__(self, plugins, rate, frames, parameters):
        self.plugins, self.rate, self.frames = plugins, rate, frames
        self.instrument = plugins[0].is_instrument
        self.sequence = 0
        self.pending_events = []
        # Vendor parameter discovery can exceed 100 ms on first access.
        # Warm Pedalboard's parameter cache before accepting the first live block.
        for plugin in plugins:
            controls(plugin)
        self.known_parameters = {("" if len(plugins) == 1 else f"{index + 1}/") + key
                                 for index, plugin in enumerate(plugins) for key in controls(plugin)}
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

    def run(self, midi, pcm, frames=None):
        frames = self.frames if frames is None else frames
        first, *rest = self.plugins
        if self.instrument:
            output = first.process(
                midi,
                duration=frames / self.rate,
                sample_rate=self.rate,
                num_channels=2,
                buffer_size=frames,
                reset=False,
            )
        else:
            output = first.process(pcm, sample_rate=self.rate, buffer_size=frames, reset=False)
        for insert in rest:
            if not output.size:
                break
            output = insert.process(
                output, sample_rate=self.rate, buffer_size=frames, reset=False
            )
        if output.ndim == 2 and output.shape[0] == 1:
            output = np.repeat(output, 2, axis=0)
        return output

    def control_message(self, message):
        if isinstance(message, dict) and isinstance(message.get("schedule"), dict):
            scheduled = message["schedule"]
            if set(message) != {"schedule"} or type(scheduled.get("sequence")) is not int or scheduled["sequence"] != self.sequence:
                raise InvalidInput("The native automation stream lost its place.")
            try:
                self.pending_events = validate_events(scheduled.get("events"), self.frames, self.known_parameters)
            except ValueError as exc:
                raise InvalidInput(str(exc)) from exc
        else:
            apply_controls(self.plugins, message)

    def run_timed(self, midi, pcm, events):
        if not events:
            return self.run(midi, pcm)
        try:
            validate_events(events, self.frames, self.known_parameters)
        except ValueError as exc:
            raise InvalidInput(str(exc)) from exc
        output = []
        cursor = 0
        for index in range(len(events) + 1):
            edge = events[index]["offset"] if index < len(events) else self.frames
            if edge > cursor:
                messages = [(message, at - cursor / self.rate) for message, at in midi
                            if cursor / self.rate <= at < edge / self.rate]
                part = self.run(messages, None if pcm is None else pcm[:, cursor:edge], edge - cursor)
                if part.shape != (2, edge - cursor) or not np.isfinite(part).all():
                    raise InvalidInput("The plug-in cannot process the scheduled automation block.")
                output.append(part)
            if index < len(events):
                apply_controls(self.plugins, events[index]["parameters"])
            cursor = edge
        return np.concatenate(output, axis=1)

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
        output = self.run_timed(midi, pcm, self.pending_events)
        self.pending_events = []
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
                processor.control_message(json.loads(data[1:]))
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
