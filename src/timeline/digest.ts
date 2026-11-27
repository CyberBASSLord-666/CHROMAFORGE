// Incremental digests let the library inspect a long take in bounded windows.
// SHA-256 follows FIPS 180-4. CRC-32 is the checksum in the ZIP format.
const K = Uint32Array.from([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
const rot = (x: number, r: number) => (x >>> r) | (x << (32 - r));
export class Sha256 {
  private h = Uint32Array.from([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
    0x1f83d9ab, 0x5be0cd19,
  ]);
  private work = new Uint32Array(64);
  private block = new Uint8Array(64);
  private used = 0;
  private size = 0;
  private compress(input: Uint8Array, k: number) {
    const w = this.work;
    for (let i = 0; i < 16; i++, k += 4)
      w[i] =
        (input[k] << 24) |
        (input[k + 1] << 16) |
        (input[k + 2] << 8) |
        input[k + 3];
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15],
        b = w[i - 2];
      w[i] =
        (rot(a, 7) ^ rot(a, 18) ^ (a >>> 3)) +
        w[i - 16] +
        (rot(b, 17) ^ rot(b, 19) ^ (b >>> 10)) +
        w[i - 7];
    }
    let a = this.h[0],
      b = this.h[1],
      c = this.h[2],
      d = this.h[3],
      e = this.h[4],
      f = this.h[5],
      g = this.h[6],
      h = this.h[7];
    for (let i = 0; i < 64; i++) {
      const t1 =
          (h +
            (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) +
            ((e & f) ^ (~e & g)) +
            K[i] +
            w[i]) |
          0,
        t2 =
          ((rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) +
            ((a & b) ^ (a & c) ^ (b & c))) |
          0;
      h = g;
      g = f;
      f = e;
      e = (d + t1) | 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) | 0;
    }
    const s = this.h;
    s[0] += a;
    s[1] += b;
    s[2] += c;
    s[3] += d;
    s[4] += e;
    s[5] += f;
    s[6] += g;
    s[7] += h;
  }
  update(bytes: Uint8Array) {
    this.size += bytes.length;
    let p = 0;
    if (this.used) {
      const n = Math.min(64 - this.used, bytes.length);
      this.block.set(bytes.subarray(0, n), this.used);
      this.used += n;
      p = n;
      if (this.used === 64) {
        this.compress(this.block, 0);
        this.used = 0;
      }
    }
    for (; p + 64 <= bytes.length; p += 64) this.compress(bytes, p);
    if (p < bytes.length) {
      this.block.set(bytes.subarray(p));
      this.used = bytes.length - p;
    }
  }
  finish() {
    const bits = this.size * 8,
      pad = new Uint8Array(this.used < 56 ? 64 - this.used : 128 - this.used);
    pad[0] = 128;
    const v = new DataView(pad.buffer);
    v.setUint32(pad.length - 8, Math.floor(bits / 0x100000000));
    v.setUint32(pad.length - 4, bits >>> 0);
    this.update(pad);
    return Array.from(this.h, (n) => n.toString(16).padStart(8, '0')).join('');
  }
}
const table = Uint32Array.from({ length: 256 }, (_, i) => {
  let n = i;
  for (let b = 0; b < 8; b++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  return n;
});
export function crcUpdate(state: number, bytes: Uint8Array) {
  let n = state;
  for (let i = 0; i < bytes.length; i++)
    n = (n >>> 8) ^ table[(n ^ bytes[i]) & 255];
  return n;
}
export const crc32 = (bytes: Uint8Array) => (crcUpdate(-1, bytes) ^ -1) >>> 0;
