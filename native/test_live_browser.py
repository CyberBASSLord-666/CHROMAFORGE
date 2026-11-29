"""Serve the supplied built app with genuine plug-ins and validate both live monitoring modes."""

import argparse
from pathlib import Path
import subprocess
import tempfile
import threading

from companion import Companion, run_worker
from test_fixtures import fetch_fixtures


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dist", type=Path, required=True)
    parser.add_argument("--fixtures", type=Path)
    parser.add_argument("--script", type=Path, required=True)
    parser.add_argument("--evidence", type=Path, required=True)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as folder:
        work = Path(folder)
        fixtures = args.fixtures or fetch_fixtures(work / "plugins")
        for kind, name in [("instrument", "Dexed"), ("effect", "CHOWTapeModel")]:
            selection = {"path": str(fixtures / (name + ".vst3"))}
            manifest = run_worker(work, selection, "describe")
            with Companion(0, args.dist, selection, manifest) as host:
                server = threading.Thread(target=host.serve_forever, daemon=True)
                server.start()
                try:
                    subprocess.run(
                        ["node", str(args.script), kind, str(args.evidence)],
                        input=host.origin + "/#native=" + host.token + "\n",
                        text=True,
                        check=True,
                        timeout=120,
                    )
                finally:
                    host.shutdown()
                    server.join(3)


if __name__ == "__main__":
    main()
