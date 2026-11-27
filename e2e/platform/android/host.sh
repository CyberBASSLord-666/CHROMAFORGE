#!/usr/bin/env bash
# Install host audio and graphics libraries before invoking any emulator binary.
set -eu -o pipefail
: "${ANDROID_HOME:?Android SDK required}" "${EVIDENCE_DIR:?Evidence directory required}"
packages=(libpulse0 pulseaudio pulseaudio-utils libasound2t64 libgl1 libegl1 libvulkan1
          libnss3 libx11-6 libxkbcommon-x11-0 libxcb-cursor0)
sudo apt-get -o Acquire::Retries=3 update -qq
sudo env DEBIAN_FRONTEND=noninteractive apt-get -o Acquire::Retries=3 install --yes --no-install-recommends "${packages[@]}"
dpkg-query -W -f='${binary:Package} ${Version}\n' "${packages[@]}" > "$EVIDENCE_DIR/host-packages.txt"

# The launcher supplies SDK libraries to QEMU (Qt, gfxstream, etc.). Recreate that
# search path for ldd only; let the launcher select its normal libraries at boot.
emu="$ANDROID_HOME/emulator"
library_dirs=$(find "$emu/lib64" -name '*.so*' -printf '%h\n' | sort -u | paste -sd:)
qemu="$emu/qemu/linux-x86_64/qemu-system-x86_64"
[[ -x "$qemu" ]]
binaries=("$emu/emulator" "$qemu" "$ANDROID_HOME/platform-tools/adb" "$ANDROID_HOME/build-tools/35.0.0/aapt2")
if [[ -x "$qemu-headless" ]]; then binaries+=("$qemu-headless"); fi
for binary in "${binaries[@]}"; do
  dest="$EVIDENCE_DIR/ldd-$(basename "$binary").txt"
  LD_LIBRARY_PATH="$library_dirs${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" ldd "$binary" > "$dest"
  if grep -F 'not found' "$dest"; then
    echo "Missing a runtime dependency for $binary (see $dest)." >&2
    exit 1
  fi
done
