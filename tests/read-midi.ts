import assert from 'node:assert/strict';
// Parse the length-delimited file as bytes, independently of the writer.
export type Message = { tick: number; status: number; meta?: number; bytes: number[] };
export function readFile(raw: Uint8Array) {
  const data = Buffer.from(raw);
  assert.equal(data.toString('ascii', 0, 4), 'MThd');
  assert.equal(data.readUInt32BE(4), 6);
  assert.equal(data.readUInt16BE(8), 1);
  const count = data.readUInt16BE(10),
    ppq = data.readUInt16BE(12);
  let at = 14;
  const tracks: Message[][] = [];
  function vlq() {
    let number = 0;
    for (let i = 0; i < 4; i++) {
      const v = data.readUInt8(at++);
      number = number * 128 + (v & 127);
      if (!(v & 128)) return number;
    }
    throw new Error('Invalid variable length quantity');
  }
  for (let i = 0; i < count; i++) {
    assert.equal(data.toString('ascii', at, at + 4), 'MTrk');
    const end = at + 8 + data.readUInt32BE(at + 4);
    at += 8;
    const messages: Message[] = [];
    let tick = 0;
    while (at < end) {
      tick += vlq();
      const status = data.readUInt8(at++),
        message: Message = { tick, status, bytes: [] };
      let length = 0;
      if (status === 255) {
        message.meta = data.readUInt8(at++);
        length = vlq();
      } else {
        assert.ok(status >= 0x80 && status <= 0xef);
        length = status >> 4 === 13 || status >> 4 === 12 ? 1 : 2;
      }
      message.bytes = Array.from(data.subarray(at, at + length));
      at += length;
      if (status !== 255) assert.ok(message.bytes.every((b) => b < 128));
      messages.push(message);
    }
    assert.equal(at, end);
    assert.deepEqual(messages.at(-1)?.bytes, []);
    assert.equal(messages.at(-1)?.meta, 47);
    tracks.push(messages);
  }
  assert.equal(at, data.length);
  return { ppq, tracks };
}
