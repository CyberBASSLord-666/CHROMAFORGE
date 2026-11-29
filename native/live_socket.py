"""Carry sequenced PCM and control messages over the launcher's one loopback port."""

import hmac
import json

from websockets import Request, ServerProtocol
from websockets.datastructures import Headers
from websockets.frames import Frame, Opcode
from websockets.protocol import State

from live_host import LiveError


def serve_stream(handler):
    handler.close_connection = True
    protocol = ServerProtocol(origins=[handler.server.origin], max_size=262145)
    owner = ""
    message = bytearray()
    opcode = None

    def flush():
        for chunk in protocol.data_to_send():
            if chunk:
                handler.wfile.write(chunk)

    def process(kind, data):
        nonlocal owner
        if not owner:
            if kind != Opcode.TEXT or len(data) > 1024:
                raise LiveError(401, "Open the private studio session.")
            try:
                session = json.loads(data)
                token, key = session["authorization"], session["id"]
                valid = (
                    isinstance(token, str)
                    and token.isascii()
                    and hmac.compare_digest(token, handler.server.token)
                )
            except (UnicodeError, ValueError, TypeError, KeyError):
                valid = False
            if not valid:
                raise LiveError(401, "Reopen the private studio session.")
            handler.server.live.claim(key)
            owner = key
            handler.connection.settimeout(10)
            protocol.send_text(b'{"ready":true}')
        elif kind == Opcode.TEXT:
            handler.server.live.transfer(owner, bytes(data), controls=True, from_socket=True)
            protocol.send_text(b'{"applied":true}')
        else:
            protocol.send_binary(handler.server.live.transfer(owner, bytes(data), from_socket=True))

    try:
        # Let the library verify the handshake and complete its parser state transition.
        handshake = Request(handler.path, Headers(handler.headers.raw_items())).serialize()
        protocol.receive_data(handshake)
        (request,) = protocol.events_received()
        response = protocol.accept(request)
        protocol.send_response(response)
        flush()
        if response.status_code != 101:
            return
        handler.connection.settimeout(3)
        while protocol.state == State.OPEN:
            packet = handler.rfile.read1(65536)
            if not packet:
                break
            protocol.receive_data(packet)
            # CLOSE and the last audio block can share a TCP read. The protocol has
            # already entered closing state and only its close reply remains writable.
            if protocol.state != State.OPEN:
                flush()
                break
            for frame in protocol.events_received():
                if not isinstance(frame, Frame) or frame.opcode not in (
                    Opcode.TEXT,
                    Opcode.BINARY,
                    Opcode.CONT,
                ):
                    continue
                if frame.opcode != Opcode.CONT:
                    opcode = frame.opcode
                    message.clear()
                message.extend(frame.data)
                if len(message) > 262145:
                    raise LiveError(413, "Live message is too large.")
                if frame.fin:
                    process(opcode, message)
                    message.clear()
            flush()  # Includes automatic PONG and CLOSE responses.
    except LiveError as exc:
        if protocol.state == State.OPEN:
            protocol.send_text(json.dumps({"error": exc.message}).encode())
            protocol.send_close(1008, "Live monitoring ended")
            flush()
    except (ConnectionError, OSError, ValueError):
        pass
    finally:
        if owner:
            try:
                handler.server.live.transfer(owner, from_socket=True)
            except LiveError:
                pass
