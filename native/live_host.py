"""Manage one leased, sequential live native stream for the local studio."""

import hmac
import multiprocessing
import secrets
import threading
import time


class LiveError(Exception):
    def __init__(self, status, message):
        self.status, self.message = status, message


def _worker(*args):
    from live_worker import worker

    worker(*args)


def live_geometry(config):
    if not isinstance(config, dict):
        raise LiveError(422, "Choose live audio settings.")
    rate, frames = config.get("sampleRate"), config.get("frames")
    if (
        type(rate) is not int
        or not 8000 <= rate <= 96000
        or type(frames) is not int
        or frames not in (256, 512, 1024, 2048)
    ):
        raise LiveError(422, "Use an 8–96 kHz device and a supported live block size.")
    return rate, frames


class LiveHost:
    def __init__(self, selection, expire=True):
        self.selection = selection
        self.auto_expire = expire
        self.guard = threading.Lock()
        self.key = ""
        self.claimed = False
        self.child = self.pipe = None
        self.last = 0.0

    def _finish(self):
        self.key = ""
        self.claimed = False
        if self.pipe:
            self.pipe.close()
            self.pipe = None
        if self.child:
            self.child.join(0.1)
            if self.child.is_alive():
                self.child.terminate()
                self.child.join(1)
            if self.child.is_alive():
                self.child.kill()
                self.child.join(1)
            self.child.close()
            self.child = None

    def close(self):
        # A vendor can stop reading while a block/parameter update owns the
        # pipe lock. Terminating its process closes the other end of that pipe,
        # waking the sender so cleanup never waits on the vendor to read again.
        if not self.guard.acquire(timeout=0.15):
            child = self.child
            self._signal_child(child, hard=False)
            if not self.guard.acquire(timeout=0.75):
                self._signal_child(child, hard=True)
                if not self.guard.acquire(timeout=2):
                    raise TimeoutError(
                        "The native processor did not release its active pipe."
                    )
        try:
            self._finish()
        finally:
            self.guard.release()

    @staticmethod
    def _signal_child(child, hard):
        try:
            if child is not None and child.is_alive():
                if hard:
                    child.kill()
                else:
                    child.terminate()
        except (OSError, ValueError):
            # Another owner may just have reaped the same captured process.
            pass

    def _wait(self, seconds):
        try:
            if self.pipe.poll(seconds):
                return
        except (EOFError, OSError):
            pass
        self._finish()
        raise LiveError(
            504, "The native processor timed out. Start live monitoring again."
        )

    def _expire(self, key):
        while True:
            time.sleep(2)
            with self.guard:
                if self.key != key:
                    return
                if time.monotonic() - self.last > 8:
                    self._finish()
                    return

    def start(self, config, cancelled=lambda: False):
        rate, frames = live_geometry(config)
        with self.guard:
            if self.key:
                raise LiveError(
                    409,
                    "Live monitoring is already open. Stop it in the active studio tab.",
                )
            context = multiprocessing.get_context("spawn")
            parent, child = context.Pipe()
            self.child = context.Process(
                target=_worker,
                args=(
                    child,
                    self.selection,
                    rate,
                    frames,
                    config.get("parameters", {}),
                ),
                daemon=True,
            )
            self.pipe = parent
            try:
                self.child.start()
            except BaseException:
                parent.close()
                child.close()
                self.child.close()
                self.pipe = self.child = None
                raise
            child.close()
            try:
                deadline = time.monotonic() + 30
                while not parent.poll(0.1):
                    if cancelled():
                        raise LiveError(409, "The live monitoring request ended.")
                    if time.monotonic() >= deadline:
                        raise LiveError(
                            504, "The native processor timed out while opening."
                        )
                ok, latency = parent.recv()
                if not ok:
                    raise LiveError(422, latency)
                if cancelled():
                    raise LiveError(409, "The live monitoring request ended.")
            except (EOFError, OSError) as exc:
                self._finish()
                raise LiveError(
                    502, "The native processor stopped during startup."
                ) from exc
            except BaseException:
                self._finish()
                raise
            self.key = secrets.token_urlsafe(24)
            self.last = time.monotonic()
            if self.auto_expire:
                threading.Thread(
                    target=self._expire, args=(self.key,), daemon=True
                ).start()
            return {"id": self.key, "latencyFrames": latency}

    def claim(self, key):
        with self.guard:
            if (
                not isinstance(key, str)
                or not key.isascii()
                or not self.key
                or not hmac.compare_digest(self.key, key)
                or self.claimed
            ):
                raise LiveError(409, "This live session is unavailable.")
            self.claimed = True
            self.last = time.monotonic()

    def transfer(self, key, payload=None, controls=False):
        with self.guard:
            if (
                not self.key
                or not key.isascii()
                or not hmac.compare_digest(self.key, key)
            ):
                raise LiveError(
                    409, "This live session has ended. Start live monitoring again."
                )
            if payload is None:
                self._finish()
                return
            self.last = time.monotonic()
            try:
                self.pipe.send_bytes((b"\x02" if controls else b"\x01") + payload)
                self._wait(2)
                reply = self.pipe.recv_bytes(65536)
                if not reply or not reply[0]:
                    raise LiveError(422, reply[1:].decode("utf-8", errors="replace"))
                return reply[1:]
            except (OSError, EOFError):
                self._finish()
                raise LiveError(
                    502,
                    "The native plug-in stopped. The normal audio route can resume.",
                )
            except Exception:
                self._finish()
                raise
