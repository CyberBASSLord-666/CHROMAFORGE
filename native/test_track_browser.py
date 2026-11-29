"""Run the browser's two-track print/portable round-trip check against a real installed effect."""

import argparse
import os
from pathlib import Path
import subprocess
import tempfile
import threading

from companion import Companion, run_worker


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dist", type=Path, required=True)
    parser.add_argument(
        "--effect",
        type=Path,
        required=True,
        help="Installed CHOW Tape Model test fixture",
    )
    parser.add_argument("--evidence", type=Path, required=True)
    args = parser.parse_args()
    selection = {"path": str(args.effect.resolve())}
    with tempfile.TemporaryDirectory() as folder:
        manifest = run_worker(Path(folder), selection, "describe")
        with Companion(0, args.dist, selection, manifest) as host:
            server = threading.Thread(target=host.serve_forever, daemon=True)
            server.start()
            try:
                subprocess.run(
                    [
                        "node",
                        "node_modules/playwright/cli.js",
                        "test",
                        "e2e/native-track-insert.spec.ts",
                        "--workers=1",
                        "--retries=0",
                        "--reporter=line",
                        "--output=" + str(args.evidence.resolve()),
                    ],
                    env={
                        **os.environ,
                        "CHROMAFORGE_URL": host.origin,
                        "CHROMAFORGE_NATIVE_INSERT_URL": host.origin
                        + "/#native="
                        + host.token,
                    },
                    cwd=Path(__file__).resolve().parent.parent,
                    check=True,
                    timeout=240,
                )
            finally:
                host.shutdown()
                server.join(3)


if __name__ == "__main__":
    main()
