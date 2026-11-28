"""Fetch two published VST3 test plug-ins only when the release tests request them."""
import hashlib
import io
import platform
import sys
import time
import urllib.request
import zipfile
from pathlib import Path

# Published by Dexed 1.1.1 in artifact_sha256sum.txt.
DEXED = {
    "Linux": ("lnx", "54127bb66a88e5dff23001d2c4141b47da233f71290b02be070e3f7326cb7ba6"),
    "Windows": ("win", "567eabcfd15674aaae51ca8cbe30b003c6562aeb18ee5bef1f86249cbb3e319c"),
    "Darwin": ("macOS", "d65ec1deea4172dc993aa60e5a96e439702be19e18b72050c4a2243bc7e1fba6"),
}
# Git blob IDs from Spotify Pedalboard's immutable test-fixture commit.
PEDALBOARD_COMMIT = "ef2aa99cfd1f3e8fa7b253756036fdbcf229eec6"
CHOW = {
    "Linux": {"CHOWTapeModel.vst3/Contents/x86_64-linux/CHOWTapeModel.so": "7b2ebbc664a1b172993c3883bf7f949d21926aee"},
    "Windows": {"CHOWTapeModel.vst3": "48f97cdb1e14b5e423d966d0267791d6f082c92d"},
    "Darwin": {
        "CHOWTapeModel.component/Contents/Info.plist": "6f3f74959e7019c39703f03dddaa92ab4e2d1a3d",
        "CHOWTapeModel.component/Contents/MacOS/CHOWTapeModel": "4f09c82a0fd211fea973b12aab2cd8bee8fc7895",
        "CHOWTapeModel.component/Contents/PkgInfo": "19a9cf67e42da04b2df57f43afbb667e231ff176",
        "CHOWTapeModel.component/Contents/Resources/CHOWTapeModel.rsrc": "d4afcf8fe7e3881955b3f6e5396b3f11a395aa01",
        "CHOWTapeModel.component/Contents/Resources/Icon.icns": "56cc0a798fab45d5542f110b6367772fdfa55bfc",
        "CHOWTapeModel.component/Contents/_CodeSignature/CodeResources": "8a944d2ba817293cee080375434719eadd56d381",
        "CHOWTapeModel.vst3/Contents/Info.plist": "1cd72aa44a758c8e492f1f2d0734bcec9ca7add7",
        "CHOWTapeModel.vst3/Contents/MacOS/CHOWTapeModel": "39d9b9491995799b591288c9d2025eed0c2108e0",
        "CHOWTapeModel.vst3/Contents/PkgInfo": "19a9cf67e42da04b2df57f43afbb667e231ff176",
        "CHOWTapeModel.vst3/Contents/Resources/Icon.icns": "56cc0a798fab45d5542f110b6367772fdfa55bfc",
        "CHOWTapeModel.vst3/Contents/_CodeSignature/CodeResources": "65131e19212f10eef49ca416aabd54d045d1a844",
    },
}


def download(url):
    for attempt in range(3):
        try:
            request = urllib.request.Request(url, headers={"User-Agent": "CHROMAFORGE native release checks"})
            with urllib.request.urlopen(request, timeout=60) as response:
                data = response.read(64 * 1024 * 1024 + 1)
            if len(data) > 64 * 1024 * 1024:
                raise ValueError("Fixture download exceeds expected size.")
            return data
        except OSError:
            if attempt == 2:
                raise
            time.sleep(2 ** attempt)


def fetch_fixtures(target):
    system = platform.system()
    if system not in DEXED or (system != "Darwin" and platform.machine().lower() not in ("amd64", "x86_64")):
        raise RuntimeError("Use the published fixtures on x86-64 Linux/Windows or Intel/Apple Silicon macOS.")
    os_name, digest = DEXED[system]
    archive = download(f"https://github.com/asb2m10/dexed/releases/download/v1.1.1/Dexed-1.1.1-{os_name}.zip")
    if hashlib.sha256(archive).hexdigest() != digest:
        raise ValueError("The released Dexed ZIP checksum does not match.")
    with zipfile.ZipFile(io.BytesIO(archive)) as collection:
        for entry in collection.infolist():
            parts = Path(entry.filename).parts
            if "Dexed.vst3" not in parts or entry.is_dir() or "__MACOSX" in parts:
                continue
            relative = Path(*parts[parts.index("Dexed.vst3"):])
            dest = (target / relative).resolve()
            if not dest.is_relative_to(target.resolve()) or entry.file_size > 64 * 1024 * 1024:
                raise ValueError("Unexpected Dexed archive member.")
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(collection.read(entry))
            if sys.platform != "win32":
                dest.chmod(0o755 if "MacOS" in parts or dest.suffix == ".so" else 0o644)
    for name, blob in CHOW[system].items():
        url = f"https://raw.githubusercontent.com/spotify/pedalboard/{PEDALBOARD_COMMIT}/tests/plugins/effect/{system}/{name}"
        data = download(url)
        if hashlib.sha1(f"blob {len(data)}\0".encode() + data).hexdigest() != blob:
            raise ValueError("CHOW Tape Model fixture does not match the pinned Git object.")
        dest = target / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(data)
        if sys.platform != "win32" and ("MacOS" in dest.parts or dest.suffix == ".so"):
            dest.chmod(0o755)
    return target
