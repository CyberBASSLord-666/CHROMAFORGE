#!/usr/bin/env bash
# Dedicated, ephemeral Ubuntu runner. Uses its official Android SDK and a KVM-backed AVD.
set -euo pipefail
: "${ANDROID_HOME:?Android SDK required}" "${RUNNER_TEMP:?Runner temp directory required}" "${EVIDENCE_DIR:?Evidence directory required}"
sdk="$ANDROID_HOME"
tools="$sdk/cmdline-tools/latest/bin"
image='system-images;android-35;google_apis;x86_64'
scratch=$(mktemp -d "$RUNNER_TEMP/chromaforge-android.XXXXXXXX")
export ANDROID_AVD_HOME="$scratch/avd" ANDROID_SERIAL=emulator-5554
export PATH="$sdk/platform-tools:$sdk/emulator:$PATH"
mkdir -p "$ANDROID_AVD_HOME" "$EVIDENCE_DIR" "$scratch/classes" "$scratch/dex"
emulator_pid=''
cleanup() {
  if [[ -n "$emulator_pid" ]]; then
    adb -s "$ANDROID_SERIAL" emu kill >/dev/null 2>&1 || true
    kill "$emulator_pid" 2>/dev/null || true
  fi
  rm -rf "$scratch"
}
trap cleanup EXIT
if [[ ! -c /dev/kvm ]]; then echo 'The Android image requires a runner with /dev/kvm.' >&2; exit 1; fi
if [[ ! -w /dev/kvm ]]; then sudo chown "$(id -u):$(id -g)" /dev/kvm; fi
"$tools/sdkmanager" --install 'platform-tools' 'emulator' 'platforms;android-35' 'build-tools;35.0.0' "$image"
echo no | "$tools/avdmanager" create avd -n chromaforge-check -k "$image" --device pixel --force
emulator -version | head -n 6
adb version
if ! command -v pulseaudio >/dev/null; then
  sudo apt-get update -qq
  sudo apt-get install --yes --no-install-recommends pulseaudio pulseaudio-utils
fi
export XDG_RUNTIME_DIR="$scratch/runtime"
mkdir -m 700 "$XDG_RUNTIME_DIR"
pulseaudio --start --exit-idle-time=-1
pactl load-module module-null-sink sink_name=chromaforge >/dev/null
pactl set-default-sink chromaforge
export QEMU_AUDIO_DRV=pa
emulator -avd chromaforge-check -port 5554 -no-window -no-snapshot -no-boot-anim -accel on \
  -gpu software -memory 2048 -cores 2 -camera-front none -camera-back none \
  >"$EVIDENCE_DIR/emulator.log" 2>&1 &
emulator_pid=$!
# Compile the small host directly with official SDK tools. It requests network access only.
build="$sdk/build-tools/35.0.0"
android_jar="$sdk/platforms/android-35/android.jar"
fixture='e2e/platform/android'
"$build/aapt2" link -I "$android_jar" --manifest "$fixture/AndroidManifest.xml" -o "$scratch/base.apk"
javac --release 8 -classpath "$android_jar" -d "$scratch/classes" "$fixture/Player.java"
"$build/d8" --min-api 26 --lib "$android_jar" --output "$scratch/dex" "$scratch/classes/org/chromaforge/smoke/Player.class"
zip -q -j "$scratch/base.apk" "$scratch/dex/classes.dex"
"$build/zipalign" -f 4 "$scratch/base.apk" "$scratch/ready.apk"
keytool -genkeypair -keystore "$scratch/ci.p12" -storetype PKCS12 -storepass android -keypass android \
  -alias ci -keyalg RSA -keysize 2048 -validity 7 -dname 'CN=Ephemeral CHROMAFORGE emulator fixture' >/dev/null 2>&1
"$build/apksigner" sign --ks "$scratch/ci.p12" --ks-pass pass:android "$scratch/ready.apk"
timeout 300 adb wait-for-device
booted=''
for i in {1..120}; do
  if ! kill -0 "$emulator_pid" 2>/dev/null; then tail -50 "$EVIDENCE_DIR/emulator.log"; exit 1; fi
  if [[ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" == 1 ]]; then booted=yes; break; fi
  sleep 2
done
[[ "$booted" == yes ]] || { echo 'Android boot exceeded the time budget'; exit 1; }
adb shell input keyevent KEYCODE_WAKEUP
adb shell wm dismiss-keyguard
adb shell svc power stayon true
adb install -r "$scratch/ready.apk"
adb shell getprop ro.build.fingerprint
adb shell dumpsys webviewupdate > "$EVIDENCE_DIR/webview-provider.txt"
node e2e/platform/release-smoke.mjs
