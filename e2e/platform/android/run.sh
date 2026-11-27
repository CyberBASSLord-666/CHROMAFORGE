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
logcat_pid=''
stage='host initialization'
cleanup() {
  local status=$?
  trap - EXIT
  set +e
  printf 'stage=%s\nexit=%s\n' "$stage" "$status" > "$EVIDENCE_DIR/android-run-status.txt"
  if [[ -n "$emulator_pid" ]]; then
    if (( status != 0 )); then
      tail -80 "$EVIDENCE_DIR/emulator.log" >&2
      timeout 5 adb devices -l > "$EVIDENCE_DIR/adb-devices.txt" 2>&1
      if [[ "$(timeout 5 adb get-state 2>/dev/null)" == device ]]; then
        timeout 12 adb logcat -d -t 2500 > "$EVIDENCE_DIR/logcat.txt" 2>&1
        timeout 5 adb shell dumpsys webviewupdate > "$EVIDENCE_DIR/webview-provider.txt" 2>&1
        timeout 15 adb exec-out screencap -p > "$EVIDENCE_DIR/android-screen.png"
        [[ -s "$EVIDENCE_DIR/android-screen.png" ]] || rm -f "$EVIDENCE_DIR/android-screen.png"
      fi
    fi
    timeout 5 adb emu kill >/dev/null 2>&1
    kill "$emulator_pid" 2>/dev/null
  fi
  if [[ -n "$logcat_pid" ]]; then kill "$logcat_pid" 2>/dev/null; fi
  rm -rf "$scratch"
  exit "$status"
}
trap cleanup EXIT
{
  uname -a
  cat /etc/os-release
  df -h "$scratch" "$sdk"
  ls -l /dev/kvm || true
} > "$EVIDENCE_DIR/android-host.txt"
if [[ ! -c /dev/kvm ]]; then echo 'The Android image requires a runner with /dev/kvm.' >&2; exit 1; fi
if [[ ! -w /dev/kvm ]]; then sudo chown "$(id -u):$(id -g)" /dev/kvm; fi
stage='SDK installation'
"$tools/sdkmanager" --install 'platform-tools' 'emulator' 'platforms;android-35' 'build-tools;35.0.0' "$image"
stage='emulator runtime libraries'
bash e2e/platform/android/host.sh
stage='emulator acceleration and virtual device'
emulator -version > "$EVIDENCE_DIR/emulator-version.txt" 2>&1
emulator -accel-check | tee "$EVIDENCE_DIR/acceleration.txt"
adb version > "$EVIDENCE_DIR/adb-version.txt"
"$tools/avdmanager" create avd -n chromaforge-check -k "$image" --device pixel --force <<< no
stage='host audio'
export XDG_RUNTIME_DIR="$scratch/runtime"
mkdir -m 700 "$XDG_RUNTIME_DIR"
pulseaudio --start --exit-idle-time=-1
pactl load-module module-null-sink sink_name=chromaforge >/dev/null
pactl set-default-sink chromaforge
pactl info > "$EVIDENCE_DIR/pulse-info.txt"
export QEMU_AUDIO_DRV=pa
stage='emulator launch'
adb start-server
emulator -avd chromaforge-check -port 5554 -no-window -no-snapshot -no-boot-anim -accel on \
  -gpu software -memory 2048 -cores 2 -camera-front none -camera-back none \
  >"$EVIDENCE_DIR/emulator.log" 2>&1 &
emulator_pid=$!
stage='WebView fixture build'
# Compile the small host directly with official SDK tools. It requests network access only.
build="$sdk/build-tools/35.0.0"
android_jar="$sdk/platforms/android-35/android.jar"
fixture='e2e/platform/android'
"$build/aapt2" link -I "$android_jar" --manifest "$fixture/AndroidManifest.xml" -o "$scratch/base.apk"
javac --release 8 -classpath "$android_jar" -d "$scratch/classes" "$fixture/Player.java"
"$build/d8" --min-api 26 --lib "$android_jar" --output "$scratch/dex" "$scratch/classes/org/chromaforge/smoke/"*.class
zip -q -j "$scratch/base.apk" "$scratch/dex/classes.dex"
"$build/zipalign" -f 4 "$scratch/base.apk" "$scratch/ready.apk"
keytool -genkeypair -keystore "$scratch/ci.p12" -storetype PKCS12 -storepass android -keypass android \
  -alias ci -keyalg RSA -keysize 2048 -validity 7 -dname 'CN=Ephemeral CHROMAFORGE emulator fixture' >/dev/null 2>&1
"$build/apksigner" sign --ks "$scratch/ci.p12" --ks-pass pass:android "$scratch/ready.apk"
stage='Android boot'
deadline=$((SECONDS + 360))
booted=''
while (( SECONDS < deadline )); do
  if ! kill -0 "$emulator_pid" 2>/dev/null; then
    echo 'Emulator exited before Android booted.' >&2
    exit 1
  fi
  if [[ "$(timeout 5 adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" == 1 ]]; then
    booted=yes
    break
  fi
  sleep 2
done
[[ "$booted" == yes ]] || { echo 'Android boot exceeded the time budget.' >&2; exit 1; }
stage='device configuration'
# A phone-sized 360 x 640 CSS-pixel surface keeps software-GPU overhead bounded.
adb shell wm size 720x1280
adb shell wm density 320
adb shell input keyevent KEYCODE_WAKEUP
adb shell wm dismiss-keyguard
adb shell svc power stayon true
adb install -r "$scratch/ready.apk"
adb shell getprop ro.build.fingerprint | tee "$EVIDENCE_DIR/android-build.txt"
adb shell dumpsys webviewupdate > "$EVIDENCE_DIR/webview-provider.txt"
adb shell input keyevent KEYCODE_HOME
adb devices -l > "$EVIDENCE_DIR/adb-devices.txt"
adb logcat -v time ChromaforgeWV:V chromium:W AndroidRuntime:E '*:S' > "$EVIDENCE_DIR/webview-console.txt" 2>&1 &
logcat_pid=$!
stage='released package in system WebView'
node e2e/platform/release-smoke.mjs
stage='complete'
