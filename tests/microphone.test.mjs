import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeMicrophoneWav } from '../src/studio/microphone.ts';

test('microphone worklet captures 15 seconds exactly, downmixes, and emits no monitor signal', async () => {
  let Processor;
  globalThis.sampleRate = 48000;
  globalThis.AudioWorkletProcessor = class {
    port = {
      onmessage: null,
      postMessage(data) {
        this.delivery = data;
      },
    };
  };
  globalThis.registerProcessor = (_, type) => (Processor = type);
  try {
    await import('../src/studio/mic-processor.js');
    const node = new Processor();
    const left = new Float32Array(128).fill(0.75),
      right = new Float32Array(128).fill(-0.25);
    const silentOutput = new Float32Array(128);
    for (let i = 0; i < Math.ceil((48000 * 15) / 128); i++)
      node.process([[left, right]], [[silentOutput]]);
    assert.equal(node.port.delivery.length, 48000 * 15);
    assert.ok(node.port.delivery.every((x) => x === 0.25));
    assert.ok(silentOutput.every((x) => x === 0));
    assert.equal(node.process([[left, right]], [[silentOutput]]), false);
    const wav = encodeMicrophoneWav(node.port.delivery, 48000);
    assert.ok(wav.size <= 2 * 1024 * 1024);
    const v = new DataView(await wav.arrayBuffer());
    assert.equal(v.getUint32(40, true), 48000 * 15 * 2);
    assert.equal(v.getUint16(22, true), 1);
    assert.equal(v.getInt16(44, true), 8192);
  } finally {
    delete globalThis.sampleRate;
    delete globalThis.AudioWorkletProcessor;
    delete globalThis.registerProcessor;
  }
});
