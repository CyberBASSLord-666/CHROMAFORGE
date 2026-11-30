"""Drive a real two-track Studio monitoring session with a local CHOW Tape Model VST3."""

import argparse
import json
import os
from pathlib import Path
import subprocess
import tempfile
import threading
import time

from companion import Companion, run_worker


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dist", type=Path, required=True)
    parser.add_argument("--effect", type=Path, required=True)
    parser.add_argument("--evidence", type=Path, required=True)
    args = parser.parse_args()
    evidence = args.evidence.resolve()
    evidence.mkdir(parents=True, exist_ok=True)
    selection = {"path": str(args.effect.resolve(strict=True))}
    with tempfile.TemporaryDirectory() as temporary:
        manifest = run_worker(Path(temporary), selection, "describe")
        if manifest["kind"] != "effect":
            raise ValueError("The rack soundcheck requires the CHOW Tape Model effect.")
        with Companion(0, args.dist.resolve(strict=True), selection, manifest) as host:
            thread = threading.Thread(target=host.serve_forever, daemon=True)
            thread.start()
            try:
                with (evidence / "browser-results.json").open("w") as log:
                    subprocess.run(
                        [
                            "node", "node_modules/playwright/cli.js", "test",
                            "e2e/live-track-rack.spec.ts", "--workers=1", "--retries=0",
                            "--reporter=json", "--output=" + str(evidence / "artifacts"),
                        ],
                        env={
                            **os.environ,
                            "CHROMAFORGE_URL": host.origin,
                            "CHROMAFORGE_NATIVE_RACK_URL": host.origin + "/#native=" + host.token,
                        },
                        cwd=Path(__file__).resolve().parent.parent,
                        stdout=log, check=True, timeout=220,
                    )
                deadline = time.monotonic() + 4
                while (host.live.pending or host.live.rack or host.live.key) and time.monotonic() < deadline:
                    time.sleep(0.05)
                if host.live.pending or host.live.rack or host.live.key:
                    raise AssertionError("A native worker lease survived browser teardown.")
                (evidence / "desktop-shutdown.json").write_text(json.dumps({
                    "plugin": manifest["name"], "pendingOpens": 0,
                    "activeRack": False, "activeSingleMonitor": False,
                }, indent=2) + "\n")
            finally:
                host.shutdown()
                thread.join(4)


if __name__ == "__main__":
    main()
