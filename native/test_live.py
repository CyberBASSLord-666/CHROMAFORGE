"""Verify continuous plug-in state over the same authenticated block API as the studio."""
import hashlib
import json
import struct
import time

import numpy as np

from render_worker import write_wave


def live_blocks_test(host, evidence, request):
    rate, frames = 48000, 1024
    kind = host.manifest['kind']
    name = 'native-live-' + kind
    config = json.dumps({'sampleRate': rate, 'frames': frames, 'parameters': {}})
    route = '/native/v1/live/'
    assert request(host, 'POST', route + 'start', config, auth=False)[0] == 401
    assert request(host, 'POST', route + 'start', '{"frames":16}')[0] == 422
    code, _, payload = request(host, 'POST', route + 'start', config)
    assert code == 200, payload
    info = json.loads(payload)
    headers = {'X-Chromaforge-Live': info['id'], 'Content-Type': 'application/octet-stream'}
    assert request(host, 'POST', route + 'start', config)[0] == 409
    assert request(host, 'POST', route + 'stop', b'', {'X-Chromaforge-Live': 'other'})[0] == 409
    times, output = [], []
    seed = np.random.default_rng(3927)
    source = np.asarray(seed.uniform(-.08, .08, 64 * frames), dtype='<f4')
    for i in range(64):
        messages = []
        if kind == 'instrument':
            if i == 4:
                messages = [(128,0x90,60,112)]
            if i == 32:
                messages = [(128,0x80,60,32)]
        body = struct.pack('<IH', i, len(messages)) + b''.join(struct.pack('<HBBB', *v) for v in messages)
        if kind == 'effect':
            samples = source[i*frames:(i+1)*frames]
            body += np.stack([samples, samples]).tobytes()
        start = time.perf_counter()
        code, _, data = request(host, 'POST', route + 'block', body, headers)
        times.append(1000*(time.perf_counter()-start))
        assert code == 200 and len(data) == 4+8*frames and struct.unpack_from('<I',data)[0] == i, (i,code,data[:35])
        output.append(np.frombuffer(data, dtype='<f4', offset=4).reshape(2,frames))
    output = np.concatenate(output, axis=1)
    measured = {'name':host.manifest['name'],'sampleRate':rate,'framesPerBlock':frames,'blocks':64,
                'reportedLatencyFrames':info['latencyFrames'],'blockRoundTripMsP50':float(np.median(times)),
                'blockRoundTripMsP95':float(np.percentile(times,95))}
    if kind == 'instrument':
        rms = lambda segment: float(np.sqrt(np.mean(segment**2)))
        early = rms(output[:, :4*frames+128])
        held = rms(output[:, 14*frames:31*frames])
        released = rms(output[:, 55*frames:])
        assert held > .0002 and early < held*.15 and released < held*.18, (early, held, released)
        measured.update(beforeNoteRms=early,heldAcrossBlocksRms=held,releasedRms=released)
    else:
        # Compare the calibrated broadband input to the sustained effect output well after startup.
        # CHOW can filter/saturate and need not have its waveform peak on its declared delay.
        assert np.isfinite(output).all() and .00001 < np.max(abs(output)) < 4
        start, end = 8*frames, 44*frames
        dots = [np.dot(source[start:end],output[0,start+i:end+i]) for i in range(256)]
        measured['correlationPeakDelayFrames'] = int(np.argmax(np.abs(dots)))
        measured['outMinusInRms'] = float(np.sqrt(np.mean((source-output[0])**2)))
        assert measured['outMinusInRms'] > .001
    wav = evidence/(name+'.wav')
    write_wave(wav, output, rate)
    measured['sha256'] = hashlib.sha256(wav.read_bytes()).hexdigest()
    assert request(host,'POST',route+'stop',b'',headers)[0] == 200
    assert request(host,'POST',route+'block',body,headers)[0] == 409
    # A second session starts at sequence zero; stale or missing blocks must end it.
    code, _, payload = request(host,'POST',route+'start',config)
    assert code == 200
    replacement = {'X-Chromaforge-Live':json.loads(payload)['id']}
    assert request(host,'POST',route+'block',body,replacement)[0] == 422
    assert request(host,'POST',route+'block',body,replacement)[0] == 409
    return measured
