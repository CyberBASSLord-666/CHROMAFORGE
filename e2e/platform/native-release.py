"""Run the shipped companion and genuine plug-in fixtures from the checksum-pinned ZIP."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import subprocess
import sys
import tempfile
import venv
from zipfile import ZipFile


def sha256(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def verify(fixtures):
    version = json.loads(Path("package.json").read_text(encoding="utf-8"))["version"]
    if not re.fullmatch(r"\d+\.\d+\.\d+", version):
        raise ValueError("Expected a numeric release version.")
    prefix = f"CHROMAFORGE-{version}"
    archive = Path(os.environ["DISTRIBUTION_DIR"]) / (prefix + ".zip")
    digest = sha256(archive)
    if digest != os.environ["EXPECTED_ARCHIVE_SHA256"]:
        raise ValueError("The companion must come from the exact release candidate.")
    evidence = Path(os.environ["EVIDENCE_DIR"]).resolve()
    evidence.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="chromaforge-host-check-") as directory:
        root = Path(directory) / prefix
        with ZipFile(archive) as bundle:
            paths = bundle.namelist()
            for name in paths:
                parts = name.split("/")
                if (parts[0] != prefix or "\\" in name or ":" in name or
                    any(part in ("", ".", "..") for part in parts[1:])):
                    raise ValueError(f"Unexpected release entry {name!r}")
            if len(set(paths)) != len(paths) or bundle.testzip():
                raise ValueError("Invalid release ZIP.")
            launcher = bundle.getinfo(prefix + "/native/Open Studio.command")
            if (launcher.external_attr >> 16) & 0o755 != 0o755:
                raise ValueError("The desktop shell launcher lacks executable mode in the ZIP.")
            bundle.extractall(directory)
        native = root / "native"
        requirements = native / "requirements.txt"
        script = native / "test_companion.py"
        for expected in [requirements, script, native / "test_native_contracts.py", native / "companion.py", native / "render_worker.py",
                         native / "plugin_picker.py", native / "Open Studio.cmd"]:
            if not expected.is_file():
                raise ValueError("Missing companion source: " + expected.name)
        # Run the platform's actual launcher, including its environment selection and a path with spaces.
        venv.EnvBuilder(with_pip=False).create(root / ".chroma-native")
        wrapper = (r'cmd.exe /d /c call "native\Open Studio.cmd" --help' if os.name == "nt"
                   else ["sh", "native/Open Studio.command", "--help"])
        help_text = subprocess.run(wrapper, cwd=root, check=True, text=True, capture_output=True).stdout
        if "--plugin" not in help_text or "--insert" not in help_text:
            raise ValueError("Desktop launcher did not open the shipped companion.")
        subprocess.run([sys.executable, str(native / "test_picker.py")], check=True, cwd=root)
        packages = ["-r", str(requirements)]
        test_separator = sys.platform.startswith("linux")
        if test_separator:
            packages.extend(["-r", str(native / "requirements-separation.txt")])
        subprocess.run([sys.executable, "-m", "pip", "install", "--only-binary=:all:",
                        *packages], check=True, cwd=root)
        # Exercise the new program/authorization/automation contracts from the
        # checksum-pinned package before loading actual platform plug-ins.
        subprocess.run([sys.executable, "-m", "unittest", "-v", "test_native_contracts"],
                       check=True, cwd=native)
        if test_separator:
            # Missing optional libraries must fail this release check, even though the
            # standalone contributor test suite permits skipping when they are absent.
            subprocess.run([sys.executable, "-c", "from separate_stems import libraries; libraries(inference=True)"],
                           check=True, cwd=native)
            subprocess.run([sys.executable, "-m", "unittest", "-v", "test_stem_separation"],
                           check=True, cwd=native)
        fixture_args = ["--fixtures", str(fixtures.resolve())] if fixtures else ["--fetch-fixtures"]
        env = {**os.environ, "CHROMAFORGE_NATIVE_EVIDENCE": str(evidence)}
        if os.environ.get("EXPECT_NATIVE_BROWSER") == "1":
            probe = Path("scripts/verify-native-live.mjs").resolve()
            if probe.read_bytes() != (root / "scripts" / probe.name).read_bytes():
                raise ValueError("Live browser verification script differs from the release.")
            # The shipped rack test imports its own Playwright config and files
            # from the unpacked ZIP. Reuse the release job's locked dependencies.
            dependencies = Path("node_modules").resolve(strict=True)
            (root / "node_modules").symlink_to(dependencies, target_is_directory=True)
            env["CHROMAFORGE_LIVE_BROWSER_TEST"] = str(probe)
        subprocess.run([sys.executable, str(script), *fixture_args], check=True, cwd=root, env=env)
    report = {
        "version": version,
        "sha256": digest,
        "bytes": archive.stat().st_size,
        "commit": os.environ.get("GITHUB_SHA", "local"),
        "os": platform.platform(),
        "machine": platform.machine(),
        "python": platform.python_version(),
        "separatorRegressionsTested": test_separator,
        "nativeContractsTested": True,
        "status": "passed",
    }
    (evidence / "packaged-companion.json").write_text(json.dumps(report, indent=2), encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fixtures", type=Path, help="Use previously downloaded test plug-ins from this directory")
    verify(parser.parse_args().fixtures)
