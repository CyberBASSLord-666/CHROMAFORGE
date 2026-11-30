"""Rebuild Studio Room Kit from pinned CC0 session recordings.

Run with Python 3, NumPy, SciPy, FFmpeg and FFprobe. Downloads are cached in
the supplied work directory; nothing is fetched by the instrument at runtime.
"""
import argparse
import concurrent.futures
import hashlib
import json
import math
from pathlib import Path
import subprocess
import tempfile
import urllib.request
import zipfile

import numpy as np
from scipy.io import wavfile
from scipy.signal import resample_poly

ROOT = Path(__file__).resolve().parents[1]
REV = '9f04cf9a734527edfbb0a4eee1f674e45bbf71bc'
REPO = 'sfzinstruments/virtuosity_drums'
BASE = f'https://raw.githubusercontent.com/{REPO}/{REV}/'
RATE = 44100
# GM note, name, recorded articulation, close mic blend, ring in seconds,
# accent peak, soft takes, accent takes. Neighbouring recorded dynamic layers
# provide different performances where upstream supplied no numbered RR takes.
PADS = [
    (35,'kick-alt','kick/kick_snoff', 'kickmic',.82,.65,.84,['vl2_rr3'],['vl4_rr3']),
    (36,'kick','kick/kick_snon','kickmic',.84,.69,.89,['vl2_rr1','vl2_rr2'],['vl4_rr1','vl4_rr2']),
    (37,'cross-stick','snare/snare_crossstick','snaremic',.65,.65,.62,['vl6'],['vl14']),
    (38,'snare','snare/snare_center','snaremic',.69,.76,.90,['vl12','vl13'],['vl31','vl32']),
    (40,'rimshot','snare/snare_rimshot','snaremic',.65,.88,.92,['vl5'],['vl11']),
    (42,'closed-hat','hh/hh_closed',None,0,.48,.53,['vl2_rr1','vl2_rr2'],['vl4_rr1','vl4_rr2']),
    (43,'low-tom','ltom/ltom_center','mid',.48,1.4,.81,['vl6'],['vl14']),
    (44,'pedal-hat','hh/hh_pedal',None,0,.55,.45,['vl1_rr2'],['vl3_rr2']),
    (46,'open-hat','hh/hh_open',None,0,2.1,.55,['vl2_rr1'],['vl4_rr1']),
    (48,'high-tom','htom/htom_center','mid',.48,1.23,.77,['vl6'],['vl14']),
    (49,'crash','crash/crash_crash',None,0,4.2,.68,['vl1_rr1'],['vl3_rr1']),
    (51,'ride','ride/ride_ride',None,0,2.6,.52,['vl1_rr1'],['vl3_rr1']),
    (53,'ride-bell','ride/ride_bell',None,0,1.85,.63,['vl1_rr1'],['vl3_rr1']),
]
CREDIT = ('Studio Room Kit\n\nAustin McMahon performed the Virtuosity Drums kit at Virtuosity '
          'Musical Instruments in Boston. Versilian Studios released the source under CC0 1.0.\n'
          'https://versilian-studios.com/virtuosity-drums/\n'
          f'https://github.com/{REPO}/tree/{REV}\n\n'
          'CHROMAFORGE edition: 13 MIDI keys with two dynamic layers. Kick, snare center and '
          'closed hat have two alternating hits in each layer. The close microphones are blended '
          'with real overheads for the shells. Cymbals use the overhead pair folded to mono. '
          'All WAVs are 44.1 kHz, mono, 16-bit PCM. See sources.json for the exact takes.\n')
def digest(data):
    return hashlib.sha256(data).hexdigest()

def get_file(path, tree, cache):
    dest = cache / path
    dest.parent.mkdir(exist_ok=True, parents=True)
    if not dest.exists():
        subprocess.run(['curl','--fail','--silent','--show-error','--retry','3',
                        '--max-time','75','-L',BASE+path,'-o',str(dest)+'.part'],check=True)
        Path(str(dest)+'.part').replace(dest)
    data = dest.read_bytes()
    actual = hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest()
    if actual != tree[path]:
        raise ValueError(f'Upstream hash mismatch: {path}')
    return dest

def paths_for(stem, take, mic):
    folder, name = stem.split('/')
    return [f'Samples/{m}/{folder}/{m}_{name}_{take}.flac' for m in (['oh',mic] if mic else ['oh'])]

def decode(path):
    meta = json.loads(subprocess.check_output(['ffprobe','-v','error','-select_streams','a:0',
                      '-show_entries','stream=channels,sample_rate','-of','json',str(path)]))['streams'][0]
    channels, rate = int(meta['channels']), int(meta['sample_rate'])
    data = subprocess.check_output(['ffmpeg','-loglevel','error','-i',str(path),'-f','f32le','-'])
    signal = np.frombuffer(data, dtype='<f4').reshape(-1,channels).mean(axis=1,dtype=np.float64)
    if rate != RATE:
        div = math.gcd(rate, RATE)
        signal = resample_poly(signal,RATE//div,rate//div)
    return signal

def write_json(path, value):
    path.write_text(json.dumps(value,indent=2)+'\n')

def make_kit(cache):
    cache.mkdir(parents=True,exist_ok=True)
    tree_file = cache / 'tree.json'
    if not tree_file.exists():
        url = f'https://api.github.com/repos/{REPO}/git/trees/{REV}?recursive=1'
        with urllib.request.urlopen(url) as response:
            tree_file.write_bytes(response.read())
    tree = {x['path']:x['sha'] for x in json.loads(tree_file.read_bytes())['tree']}
    wanted = {'LICENSE'}
    for _, _, stem, mic, _, _, _, soft, loud in PADS:
        for take in soft+loud:
            wanted.update(paths_for(stem,take,mic))
    with concurrent.futures.ThreadPoolExecutor(max_workers=7) as workers:
        list(workers.map(lambda p:get_file(p,tree,cache), sorted(wanted)))
    folder = ROOT/'public/multisamples/studio-room-kit'
    folder.mkdir(parents=True,exist_ok=True)
    zones, sfz, sources, packed = [], [], [], {}
    for key,name,stem,mic,blend,tail,peak,soft,loud in PADS:
        for layer, low, high, takes in [(1,1,78,soft),(2,79,127,loud)]:
            files = []
            for i,take in enumerate(takes):
                paths = paths_for(stem,take,mic)
                recordings = [decode(cache / p) for p in paths]
                # All mic positions share the recording start. Preserve their original
                # time offsets and phase; trim only the mixed signal.
                n = min(map(len,recordings))
                signal = recordings[0][:n].copy()
                if mic:
                    signal = signal*(1-blend)+recordings[1][:n]*blend
                full_peak = np.max(abs(signal))
                onset = np.flatnonzero(abs(signal)>max(.00002,full_peak*.006))[0]
                start = max(0,onset-int(.0009*RATE))
                signal = signal[start:start+round(tail*RATE)].copy()
                fade = min(len(signal)//4,round(min(.24,tail*.2)*RATE))
                signal[-fade:] *= np.cos(np.linspace(0,np.pi/2,fade))**2
                signal[:8] *= np.linspace(0,1,8)
                signal *= (peak*(.77 if layer==1 else 1))/np.max(abs(signal))
                seed = key*100+layer*10+i
                rng = np.random.default_rng(seed)
                dither = rng.random(len(signal))-rng.random(len(signal))
                pcm = np.clip(np.rint(signal*32767+dither),-32768,32767).astype('<i2')
                pcm[-1] = 0
                fn = f'{key}-{name}-{layer}-{i+1}.wav'
                wavfile.write(folder/fn,RATE,pcm)
                output = (folder/fn).read_bytes()
                files.append('multisamples/studio-room-kit/'+fn)
                packed['samples/'+fn] = output
                op = f'<region> sample=samples/{fn} key={key} lovel={low} hivel={high} loop_mode=no_loop'
                if len(takes)>1: op += f' seq_length={len(takes)} seq_position={i+1}'
                sfz.append(op)
                sources.append(dict(file=fn,sha256=digest(output),frames=len(pcm),
                                    sources=[dict(path=p,gitBlob=tree[p]) for p in paths]))
            zones.append(dict(root=key,lowKey=key,highKey=key,lowVelocity=low,highVelocity=high,files=files))
    if sum(len(v)-44 for v in packed.values()) > 4*1024*1024:
        raise ValueError('Bank exceeds project instrument PCM budget')
    bank = dict(id='studio-room-kit',name='Studio Room Kit',category='Percussion',trimDb=4.2,
                description='A real Boston session kit with close-miked shells, overhead cymbals and soft or accented strikes. Play kick on 36, snare on 38 and hats on 42, 44 or 46.',zones=zones)
    write_json(ROOT/'src/model/studioRoomKit.json',bank)
    provenance = dict(upstream=f'https://github.com/{REPO}',revision=REV,license='CC0-1.0',takes=sources)
    write_json(folder/'sources.json',provenance)
    (folder/'CREDITS.txt').write_text(CREDIT)
    (folder/'LICENSE.txt').write_bytes((cache/'LICENSE').read_bytes())
    packed.update({'Studio Room Kit.sfz': ('\n'.join(sfz)+'\n').encode(), 'CREDITS.txt':CREDIT.encode(),
                   'LICENSE.txt':(folder/'LICENSE.txt').read_bytes(),'sources.json':(folder/'sources.json').read_bytes()})
    destination = ROOT/'public/sample-packs/studio-room-kit.zip'
    destination.parent.mkdir(parents=True,exist_ok=True)
    with zipfile.ZipFile(destination,'w') as package:
        for path,data in sorted(packed.items()):
            info=zipfile.ZipInfo(path,(2026,1,1,0,0,0))
            info.external_attr=0o100644<<16
            package.writestr(info,data,compress_type=zipfile.ZIP_DEFLATED,compresslevel=9)
    print(f'{len(zones)} zones, {len(sources)} recorded WAVs, {destination.stat().st_size:,} ZIP bytes')

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache',nargs='?',type=Path,default=Path(tempfile.gettempdir())/'chromaforge-virtuosity-drums')
    make_kit(parser.parse_args().cache)
