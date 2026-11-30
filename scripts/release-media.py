"""Collect optional, checksum-pinned audio downloads for a GitHub release."""

import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import tarfile
import tempfile


def load_manifest(path):
    manifest = json.loads(path.read_text())
    if manifest.get("format") != 1 or not re.fullmatch(r"[0-9a-f]{40}", manifest["sourceCommit"]):
        raise ValueError("Unrecognized release media manifest")
    files = manifest["files"]
    names = set()
    for item in files:
        name = item["name"]
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,180}", name) or name in names:
            raise ValueError(f"Invalid or duplicate release media name: {name!r}")
        if not isinstance(item["bytes"], int) or item["bytes"] <= 0:
            raise ValueError(f"Invalid length for {name}")
        if not re.fullmatch(r"[0-9a-f]{64}", item["sha256"]):
            raise ValueError(f"Invalid checksum for {name}")
        if not item["parts"] or any(not re.fullmatch(r"[0-9a-f]{40}", part) for part in item["parts"]):
            raise ValueError(f"Invalid media parts for {name}")
        names.add(name)
    if not files:
        raise ValueError("Release media manifest contains no downloads")
    return manifest


def collect_parts(archive, expected, directory):
    remaining = set(expected)
    with tarfile.open(fileobj=archive, mode="r|gz") as tar:
        for member in tar:
            path = member.name.split("/")
            if len(path) != 3 or path[1] != "chunks" or path[2] not in expected:
                continue
            digest = path[2]
            if digest not in remaining or not member.isfile() or not 0 < member.size <= 8 * 1024 * 1024:
                raise ValueError(f"Invalid media part {digest}")
            source = tar.extractfile(member)
            sha = hashlib.sha1(f"blob {member.size}\0".encode(), usedforsecurity=False)
            with (directory / digest).open("xb") as dest:
                while data := source.read(256 * 1024):
                    sha.update(data)
                    dest.write(data)
            if sha.hexdigest() != digest:
                raise ValueError(f"Damaged media part {digest}")
            remaining.remove(digest)
    if remaining:
        raise ValueError(f"Missing {len(remaining)} media parts")


def assemble(files, parts, output):
    output.mkdir(parents=True, exist_ok=True)
    for item in files:
        filename = output / item["name"]
        digest = hashlib.sha256()
        with filename.open("xb") as dest:
            for part in item["parts"]:
                with (parts / part).open("rb") as source:
                    while data := source.read(256 * 1024):
                        dest.write(data)
                        digest.update(data)
        if filename.stat().st_size != item["bytes"] or digest.hexdigest() != item["sha256"]:
            raise ValueError(f"Checksum mismatch for {filename.name}")
        print(f"{digest.hexdigest()}  {filename.name}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("output", type=Path)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--repository", help="GitHub repository containing the pinned release media commit")
    source.add_argument("--archive", type=Path, help="Use a local GitHub-format archive for an offline check")
    args = parser.parse_args()
    manifest = load_manifest(args.manifest)
    with tempfile.TemporaryDirectory() as temp:
        workspace = Path(temp)
        archive = args.archive
        if args.repository:
            if not re.fullmatch(r"[\w.-]+/[\w.-]+", args.repository):
                raise ValueError("Invalid repository name")
            archive = workspace / "source.tar.gz"
            url = f"repos/{args.repository}/tarball/{manifest['sourceCommit']}"
            with archive.open("xb") as dest:
                subprocess.run(["gh", "api", url], stdout=dest, check=True)
        expected = {part for item in manifest["files"] for part in item["parts"]}
        with archive.open("rb") as stream:
            collect_parts(stream, expected, workspace)
        assemble(manifest["files"], workspace, args.output)


if __name__ == "__main__":
    main()
