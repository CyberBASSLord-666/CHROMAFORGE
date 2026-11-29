#!/bin/bash
set -euo pipefail
export NO_AT_BRIDGE=0
export GTK_MODULES=gail:atk-bridge
export XDG_CURRENT_DESKTOP=GNOME
export XDG_SESSION_TYPE=x11
mkdir -p "$ORCA_EVIDENCE"
pulseaudio --start --exit-idle-time=-1
pactl load-module module-null-sink sink_name=cf_speech sink_properties=device.description=CHROMAFORGE_Auditory_Guide >/dev/null
pactl load-module module-null-sink sink_name=cf_synth sink_properties=device.description=CHROMAFORGE_Instrument >/dev/null
pactl set-default-sink cf_speech
gsettings set org.gnome.desktop.interface toolkit-accessibility true
gsettings set org.gnome.desktop.a11y.applications screen-reader-enabled true
openbox > "$RUNNER_TEMP/openbox.log" 2>&1 &
speech-dispatcher -d -a
orca --replace --enable=speech --debug --debug-file="$RUNNER_TEMP/orca-debug.log" > "$ORCA_EVIDENCE/orca-process.log" 2>&1 &
screenreader=$!
sleep 3
kill -0 "$screenreader"
PORT=4317 node "$PACKAGED/scripts/play.mjs" > "$RUNNER_TEMP/web.log" 2>&1 &
server=$!
for i in $(seq 20); do curl -fsS http://127.0.0.1:4317/ >/dev/null 2>&1 && break; sleep .25; done
parec --device=cf_speech.monitor --channels=1 --rate=22050 --format=s16le > "$RUNNER_TEMP/speech.raw" &
recorder=$!
set +e
node e2e/platform/orca-probe.mjs
status=$?
set -e
sleep 1
kill "$recorder" || true
wait "$recorder" || true
kill "$screenreader" "$server" || true
python - <<'PY'
import array,json,os,sys,math,wave,hashlib,subprocess,re,platform
from pathlib import Path
out=Path(os.environ["ORCA_EVIDENCE"])
tmp=Path(os.environ["RUNNER_TEMP"])
raw=(tmp/'speech.raw').read_bytes()
samples=array.array('h');samples.frombytes(raw[:len(raw)//2*2])
assert samples, 'No PulseAudio samples captured'
active=sum(abs(x)>128 for x in samples)
path=out/'screen-reader-speech.wav'
with wave.open(str(path),'wb') as w:
    w.setnchannels(1);w.setsampwidth(2);w.setframerate(22050);w.writeframes(samples.tobytes())
debug=(tmp/'orca-debug.log').read_text(errors='replace')
utterance=[line for line in debug.splitlines() if 'SPEECH OUTPUT:' in line]
(out/'speech-events.txt').write_text('\n'.join(utterance))
identified={label:any(label.lower() in line.lower() for line in utterance) for label in ['Learn','Search lessons','Start audio','Record WAV','Finish WAV','Download WAV']}
report={'screenReader':subprocess.check_output(['orca','--version'],text=True).strip(),'speechDispatcher':subprocess.check_output(['speech-dispatcher','--version'],text=True).strip(),'platform':platform.platform(),'speechOnlySink':'cf_speech.monitor','synthSink':'cf_synth','utteranceCount':len(utterance),'heardControls':identified,'speakerAudio':{'rate':22050,'frames':len(samples),'activeAbove128':active,'peak':max(abs(x) for x in samples)/32768,'sha256':hashlib.sha256(path.read_bytes()).hexdigest()}}
(out/'speech-evidence.json').write_text(json.dumps(report,indent=2))
print(json.dumps(report))
assert active>22050*.25 and all(identified.values()), 'No sufficient real speech-engine output: '+str(identified)
PY
exit "$status"
