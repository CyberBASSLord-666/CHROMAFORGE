#!/usr/bin/env python3
"""Launch CHROMAFORGE with explicitly selected local VST3 or macOS Audio Unit chains."""
import argparse
import hmac
import json
import mimetypes
import os
import secrets
import select
import socket
import struct
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import webbrowser
from live_host import LiveError
from live_rack import NativeMonitoring
from program import NativeCatalog, PROGRAM_JSON_LIMIT, validate_program, host_capabilities
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parent
MAX_WAVE = 64 * 1024 * 1024
MAX_SCORE = 4 * 1024 * 1024 + PROGRAM_JSON_LIMIT
MAX_SETTINGS = PROGRAM_JSON_LIMIT + 512 * 1024
MAX_RACK_SETTINGS = 4 * MAX_SETTINGS
FRAMED_EFFECT = "application/x-chromaforge-effect"


class ApiError(Exception):
    def __init__(self, status, message):
        self.status, self.message = status, message
        super().__init__(message)


class ClientGone(ConnectionError):
    """The tab closed or canceled its in-flight request."""


def run_worker(folder, selection, operation, cancelled=None, timeout=180, **kwargs):
    spec = {**selection, "operation": operation, **kwargs}
    (folder / "task.json").write_text(json.dumps(spec), encoding="utf-8")
    with subprocess.Popen([sys.executable, str(ROOT / "render_worker.py"), str(folder)],
                          stdin=subprocess.DEVNULL) as child:
        deadline = time.monotonic() + timeout if timeout is not None else None
        try:
            while child.poll() is None:
                if cancelled and cancelled():
                    raise ClientGone()
                if deadline is not None and time.monotonic() >= deadline:
                    raise ApiError(504, "The plug-in exceeded the three-minute processing limit. Try a shorter render.")
                try:
                    child.wait(timeout=0.12)
                except subprocess.TimeoutExpired:
                    pass
        finally:
            if child.poll() is None:
                child.kill()
    result_path = folder / "result.json"
    if child.returncode or not result_path.exists():
        raise ApiError(502, "The native plug-in worker stopped. Check the terminal and try again.")
    report = json.loads(result_path.read_text(encoding="utf-8"))
    if not report["ok"]:
        raise ApiError(report["status"], report["error"])
    return report["result"]


def reject_nonfinite(value):
    raise ValueError(f"Invalid JSON number: {value}")


def parse_json(data):
    try:
        return json.loads(data, parse_constant=reject_nonfinite)
    except (ValueError, RecursionError, UnicodeError) as exc:
        raise ApiError(400, "The request contains invalid JSON.") from exc


class Companion(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, port, dist, selection, manifest, token=None, additional=()):
        super().__init__(("127.0.0.1", port), Handler)
        self.dist = dist.resolve()
        self.selection, self.manifest = selection, {**manifest, "hostCapabilities": host_capabilities()}
        self.catalog = NativeCatalog(selection, manifest, additional)
        self.token = token or secrets.token_urlsafe(32)
        self.expected_host = f"127.0.0.1:{self.server_port}"
        self.origin = f"http://{self.expected_host}"
        self.render_lock = threading.Lock()
        self.live = NativeMonitoring(selection, manifest, catalog=self.catalog)

    def selected_chain(self, key, program=None):
        try:
            return self.catalog.resolve(key, program)
        except ValueError as exc:
            raise ApiError(409, str(exc)) from exc

    def server_close(self):
        try:
            self.live.close()
        finally:
            super().server_close()

    def get_request(self):
        connection, address = super().get_request()
        connection.settimeout(30)
        return connection, address


class Handler(BaseHTTPRequestHandler):
    # A reused loopback socket keeps small, time-sensitive audio responses out of delayed-ACK queues.
    protocol_version = "HTTP/1.1"
    disable_nagle_algorithm = True
    server_version = "CHROMAFORGE"
    sys_version = ""

    def log_message(self, *args):
        pass  # API routes have no persistent request logs.

    def headers_for(self, status, content_type, size, extra_headers=()):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(size))
        if status >= 400:
            # A failed request can still have an unread body. It must not become the next request.
            self.close_connection = True
            self.send_header("Connection", "close")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", "frame-ancestors 'none'; object-src 'none'; base-uri 'none'")
        self.send_header("Permissions-Policy", "midi=(self)")
        for key, value in extra_headers:
            self.send_header(key, value)
        self.end_headers()

    def send_json(self, status, value):
        payload = json.dumps(value, allow_nan=False).encode()
        try:
            self.headers_for(status, "application/json; charset=utf-8", len(payload))
            if self.command != "HEAD":
                self.wfile.write(payload)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, TimeoutError):
            self.close_connection = True

    def send_file(self, path, content_type, extra_headers=()):
        with path.open("rb") as stream:
            self.headers_for(200, content_type, os.fstat(stream.fileno()).st_size, extra_headers)
            if self.command != "HEAD":
                shutil.copyfileobj(stream, self.wfile, length=131072)

    def disconnected(self):
        try:
            readable, _, _ = select.select([self.connection], [], [], 0)
            return bool(readable and not self.connection.recv(1, socket.MSG_PEEK))
        except OSError:
            return True

    def send_error(self, code, message=None, explain=None):
        # BaseHTTPRequestHandler otherwise emits HTML on unsupported methods or oversized headers.
        self.send_json(code, {"error": message or self.responses.get(code, ("Unknown request",))[0]})

    def do_GET(self):
        self.dispatch()

    def do_HEAD(self):
        self.dispatch()

    def do_POST(self):
        self.dispatch()

    def do_OPTIONS(self):
        self.dispatch()

    def dispatch(self):
        try:
            if (self.headers.get_all("Host") != [self.server.expected_host] or
                    self.headers.get("Sec-Fetch-Site") == "cross-site" and self.command not in ("GET", "HEAD") or
                    self.headers.get("Origin", self.server.origin) != self.server.origin):
                raise ApiError(403, "Open the local link printed by the companion.")
            route = unquote(urlsplit(self.path).path)
            if route.startswith("/native/"):
                self.native_route(route)
                return
            if self.command not in ("GET", "HEAD"):
                raise ApiError(405, "Use the local studio to render.")
            local = (self.server.dist / (route.lstrip("/") or "index.html")).resolve()
            if not local.is_relative_to(self.server.dist) or not local.is_file():
                raise ApiError(404, "File unavailable.")
            mime = {".js": "text/javascript", ".css": "text/css", ".wav": "audio/wav",
                    ".flac": "audio/flac", ".mid": "audio/midi"}.get(local.suffix)
            self.send_file(local, mime or mimetypes.guess_type(local.name)[0] or "application/octet-stream")
        except (ApiError, LiveError) as exc:
            self.send_json(exc.status, {"error": exc.message})
        except (ClientGone, BrokenPipeError, ConnectionResetError, ConnectionAbortedError, TimeoutError):
            self.close_connection = True
        except (OSError, ValueError):
            self.send_json(400, {"error": "Unable to read the requested local file or message."})

    def native_route(self, route):
        if route == "/native/v1/live/stream":
            if (self.command != "GET" or self.headers.get("Upgrade", "").lower() != "websocket"
                    or self.headers.get_all("Origin") != [self.server.origin]):
                raise ApiError(403, "Open live monitoring from the private local studio.")
            from live_socket import serve_stream
            serve_stream(self)
            return
        supplied = self.headers.get("Authorization", "")
        if (not supplied.isascii() or not hmac.compare_digest(supplied, "Bearer " + self.server.token)):
            raise ApiError(401, "Open the session link from the companion terminal to reconnect.")
        if route == "/native/v1/plugin" and self.command in ("GET", "HEAD"):
            self.send_json(200, self.server.manifest)
            return
        if route == "/native/v1/plugins" and self.command in ("GET", "HEAD"):
            self.send_json(200, {"version": 1, "plugins": self.server.catalog.describe()})
            return
        rack = route in ("/native/v1/live/rack/start", "/native/v1/live/rack/stop")
        if rack or route in ("/native/v1/live/start", "/native/v1/live/block", "/native/v1/live/controls", "/native/v1/live/stop"):
            if self.command != "POST":
                raise ApiError(405, "Use POST for live monitoring.")
            action = route.rsplit("/", 1)[1]
            sizes = self.headers.get_all("Content-Length") or []
            if self.headers.get("Transfer-Encoding") or len(sizes) != 1 or not sizes[0].isdigit():
                raise ApiError(411, "A known request size is required.")
            size = int(sizes[0])
            maximum = MAX_RACK_SETTINGS if rack and action == "start" else MAX_SETTINGS if action == "start" else 256 * 1024 if action == "controls" else 65536
            if size > maximum:
                raise ApiError(413, "Live message is too large.")
            body = self.rfile.read(size)
            if len(body) != size:
                raise ApiError(400, "Incomplete live message.")
            key = self.headers.get("X-Chromaforge-Live", "")
            if rack:
                if action == "stop":
                    self.server.live.stop_rack(key)
                    self.send_json(200, {"stopped": True})
                else:
                    self.send_json(200, self.server.live.start_rack(parse_json(body), self.disconnected))
            elif action == "start":
                self.send_json(200, self.server.live.start(parse_json(body), self.disconnected))
            elif action == "controls":
                if not isinstance(parse_json(body), dict):
                    raise ApiError(422, "Send the changed plug-in control values.")
                self.server.live.transfer(key, body, controls=True)
                self.send_json(200, {"applied": True})
            elif action == "stop":
                self.server.live.transfer(key)
                self.send_json(200, {"stopped": True})
            else:
                reply = self.server.live.transfer(key, body)
                self.headers_for(200, "application/octet-stream", len(reply))
                self.wfile.write(reply)
            return
        if route != "/native/v1/render":
            raise ApiError(404, "Unknown companion operation.")
        if self.command != "POST":
            raise ApiError(405, "Rendering requires POST.")
        with tempfile.TemporaryDirectory(prefix="chromaforge-native-") as work:
            folder = Path(work)
            if not self.server.render_lock.acquire(blocking=False):
                raise ApiError(409, "A plug-in render is already running.")
            try:
                printed = self.render(folder)
            finally:
                self.server.render_lock.release()
            # The finished file is private to this request and can stream while the next job renders.
            if printed and "latencyFrames" in printed:
                self.send_file(folder / "output.wav", "audio/wav", (
                    ("X-Chromaforge-Compensated-Frames", str(printed["latencyFrames"])),
                    ("X-Chromaforge-Plugin-Id", printed.get("pluginId", self.server.manifest["id"])),
                ))
            else:
                self.send_file(folder / "output.wav", "audio/wav")

    def render(self, folder):
        selection, manifest = self.server.selection, self.server.manifest
        automation = None
        kind = self.headers.get_content_type()
        if kind not in ("application/json", "audio/wav", FRAMED_EFFECT):
            raise ApiError(415, "Choose a MIDI performance or an uncompressed WAV file.")
        sizes = self.headers.get_all("Content-Length") or []
        if self.headers.get("Transfer-Encoding") or len(sizes) != 1 or not sizes[0].isdecimal():
            raise ApiError(411, "A known request length is required.")
        size = int(sizes[0])
        maximum = {"application/json": MAX_SCORE, "audio/wav": MAX_WAVE,
                   FRAMED_EFFECT: 4 + MAX_SETTINGS + MAX_WAVE}[kind]
        if not 0 < size <= maximum:
            raise ApiError(413, "Use a WAV up to 64 MiB, or a MIDI performance with its program fitting the 7 MiB request allowance.")
        if kind == "application/json":
            data = self.rfile.read(size)
            if len(data) != size:
                raise ApiError(400, "The MIDI transfer was interrupted.")
            request = parse_json(data)
            if not isinstance(request, dict):
                raise ApiError(422, "The MIDI performance must be an object.")
            selection, manifest = self.server.selected_chain(request.get("id", manifest["id"]), request.get("program"))
            run_worker(folder, selection, "instrument", cancelled=self.disconnected, input=request)
        else:
            operation = "effect"
            if kind == FRAMED_EFFECT:
                if size < 6:
                    raise ApiError(400, "The framed effect request is incomplete.")
                raw_length = self.rfile.read(4)
                if len(raw_length) != 4:
                    raise ApiError(400, "The framed settings length is incomplete.")
                count = struct.unpack(">I", raw_length)[0]
                if not 0 < count <= MAX_SETTINGS:
                    raise ApiError(413, "The effect settings and embedded program exceed the request allowance.")
                size -= 4 + count
                if size <= 0:
                    raise ApiError(400, "The framed effect request is missing settings or audio.")
                if size > MAX_WAVE:
                    raise ApiError(413, "Use a WAV up to 64 MiB.")
                raw_settings = self.rfile.read(count)
                if len(raw_settings) != count:
                    raise ApiError(400, "The effect settings transfer was interrupted.")
                settings = parse_json(raw_settings)
                if not isinstance(settings, dict):
                    raise ApiError(400, "The framed effect settings must be an object.")
                parameters, tail = settings.get("parameters", {}), settings.get("tail", 0)
                automation = settings.get("automation")
                selection, manifest = self.server.selected_chain(settings.get("id", manifest["id"]), settings.get("program"))
                if settings.get("operation") == "track-insert":
                    if manifest["kind"] != "effect" or tail != 0:
                        raise ApiError(422, "Use an effect chain and a complete Studio source render.")
                    operation = "track-insert"
            else:
                raw_parameters = self.headers.get("X-Chromaforge-Parameters", "{}")
                if len(raw_parameters) > 16384:
                    raise ApiError(413, "The effect control header exceeds 16 KiB. Use a framed effect request.")
                parameters = parse_json(raw_parameters)
                try:
                    tail = float(self.headers.get("X-Chromaforge-Tail", "0"))
                except ValueError as exc:
                    raise ApiError(422, "Choose a tail between zero and fifteen seconds.") from exc
            with (folder / "input.wav").open("wb") as target:
                remaining = size
                while remaining:
                    part = self.rfile.read(min(remaining, 131072))
                    if not part:
                        raise ApiError(400, "The WAV transfer was interrupted.")
                    target.write(part)
                    remaining -= len(part)
            result = run_worker(folder, selection, operation,
                       parameters=parameters, tail=tail, automation=automation, cancelled=self.disconnected)
            return {**result, "pluginId": manifest["id"]}


def save_local_copy(source, target):
    target = target.expanduser().resolve()
    pending = None
    try:
        with tempfile.NamedTemporaryFile(dir=target.parent, prefix=".chromaforge-", delete=False) as stream:
            pending = Path(stream.name)
            with source.open("rb") as data:
                shutil.copyfileobj(data, stream)
        os.replace(pending, target)
    finally:
        if pending:
            pending.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--plugin", type=Path, help="Installed .vst3 file/bundle or macOS .component")
    parser.add_argument("--insert", type=Path, action="append", default=[], metavar="EFFECT",
                        help="Append an installed VST3 or AU effect (repeat to chain up to four)")
    parser.add_argument("--effect-chain", type=Path, nargs="+", action="append", default=[], metavar="EFFECT",
                        help="Authorize another independent track effect chain (one to five paths; repeat up to three times)")
    parser.add_argument("--name", help="Plug-in class name when a bundle provides several")
    parser.add_argument("--preset", type=Path, help="Optional local .vstpreset or .aupreset")
    parser.add_argument("--edit", action="store_true", help="Open each vendor editor; close its window to continue")
    parser.add_argument("--load-program", type=Path, help="Trusted local .cfprogram for this plug-in and insert order")
    parser.add_argument("--save-program", type=Path, help="Write all configured slots to a local .cfprogram file")
    parser.add_argument("--port", type=int, default=4174, help="Local studio port (default 4174, 0 selects an available port)")
    parser.add_argument("--no-browser", action="store_true", help="Print the local link for manual opening")
    args = parser.parse_args()
    if args.plugin is None:
        if len(sys.argv) > 1:
            parser.error("Include --plugin with command-line options, or run without options for the desktop picker.")
        from plugin_picker import pick_and_launch
        try:
            pick_and_launch(args, launch, plugin_paths, setup_problem, ApiError)
        except RuntimeError as exc:
            parser.exit(1, str(exc) + "\n")
        return
    try:
        launch(args)
    except ValueError as exc:
        parser.error(str(exc))
    except (ApiError, OSError) as exc:
        parser.exit(1, str(exc) + "\n")


def plugin_paths(primary, inserts):
    paths = [path.expanduser().resolve() for path in (primary, *inserts)]
    if len(paths) > 5:
        raise ValueError("Select up to four additional native effect inserts.")
    for path in paths:
        if not path.exists() or path.suffix.lower() not in (".vst3", ".component"):
            raise ValueError("Choose a trusted installed .vst3 file/bundle or a macOS .component.")
        if path.suffix.lower() == ".component" and sys.platform != "darwin":
            raise ValueError("Audio Units require macOS.")
    return paths


def setup_problem():
    if not (ROOT.parent / "dist" / "index.html").is_file():
        return "Extract the complete release, including dist/index.html, or build it with npm ci and npm run build."
    try:
        import websockets  # noqa: F401 -- local live stream transport
        import pedalboard  # noqa: F401 -- report missing dependency before starting the worker
    except (ImportError, OSError):
        return "Install native/requirements.txt in a virtual environment using 64-bit Python 3.11 or 3.12."
    return ""


def launch(args):
    plugin, *inserts = plugin_paths(args.plugin, args.insert)
    preset = args.preset.expanduser().resolve() if args.preset else None
    if preset and (not preset.is_file() or preset.suffix.lower() not in (".vstpreset", ".aupreset")):
        raise ValueError("Choose a local .vstpreset or .aupreset.")
    program = args.load_program.expanduser().resolve() if args.load_program else None
    if program and (not program.is_file() or program.suffix.lower() != ".cfprogram"):
        raise ValueError("Choose a trusted local .cfprogram file.")
    if args.save_program and args.save_program.suffix.lower() != ".cfprogram":
        raise ValueError("Use a .cfprogram extension for the saved native program.")
    if program and preset:
        raise ValueError("Choose either --load-program or --preset for the initial settings.")
    if not 0 <= args.port <= 65535:
        raise ValueError("Choose a port between 0 and 65535.")
    dist = ROOT.parent / "dist"
    problem = setup_problem()
    if problem:
        raise ValueError(problem)
    selection = {"path": str(plugin), "name": args.name, "preset": str(preset) if preset else None,
                 "inserts": [str(path) for path in inserts]}
    with tempfile.TemporaryDirectory(prefix="chromaforge-inspect-") as work:
        folder = Path(work)
        if program:
            selection["program"] = str(program)
        if args.edit:
            print("Adjust each vendor window and close it to continue. Ctrl+C exits.", flush=True)
        manifest = run_worker(folder, selection, "prepare", edit=args.edit,
                              optionalSnapshot=not (args.edit or args.save_program or program),
                              timeout=None if args.edit else 180)
        snapshot = folder / "session.cfprogram"
        if args.save_program:
            save_local_copy(snapshot, args.save_program)
            print(f"Saved native program to {args.save_program}.", flush=True)
        if snapshot.is_file():
            selection["program"] = str(snapshot)
            selection["preset"] = None
            try:
                manifest["program"] = validate_program(json.loads(snapshot.read_text(encoding="utf-8")))
            except ValueError as exc:
                manifest["programError"] = str(exc)
        additional = []
        chains = getattr(args, "effect_chain", [])
        if len(chains) > 3:
            raise ValueError("Authorize up to three additional track chains.")
        for index, paths in enumerate(chains):
            if not paths:
                raise ValueError("Choose an installed plug-in for each additional chain.")
            first, *rest = plugin_paths(paths[0], paths[1:])
            selected = {"path": str(first), "inserts": [str(path) for path in rest]}
            destination = folder / f"chain-{index + 1}"
            destination.mkdir()
            info = run_worker(destination, selected, "prepare", edit=args.edit,
                              optionalSnapshot=not args.edit, timeout=None if args.edit else 180)
            if info["kind"] != "effect":
                raise ValueError("Additional track chains must start with an audio effect.")
            saved = destination / "session.cfprogram"
            if saved.is_file():
                selected["program"] = str(saved)
                try:
                    info["program"] = validate_program(json.loads(saved.read_text(encoding="utf-8")))
                except ValueError as exc:
                    info["programError"] = str(exc)
            additional.append((selected, info))
        with Companion(args.port, dist, selection, manifest, additional=additional) as server:
            link = server.origin + "/#native=" + server.token
            print(f"Loaded {manifest['name']} ({manifest['kind']}).", flush=True)
            print(f"Open this private local session link on this computer:\n{link}", flush=True)
            if not args.no_browser:
                webbrowser.open(link)
            print("Press Ctrl+C in this terminal to close the companion.", flush=True)
            try:
                server.serve_forever()
            except KeyboardInterrupt:
                pass


if __name__ == "__main__":
    main()
