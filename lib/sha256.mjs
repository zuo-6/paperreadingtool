// Portable SHA-256 for stable reference IDs (identical in both backends).
export function sha256(text) {
  const k = [], h = [];
  for (let n = 2; k.length < 64; n++) {
    let prime = true;
    for (let d = 2; d * d <= n; d++) if (n % d === 0) { prime = false; break; }
    if (prime) { if (h.length < 8) h.push((Math.sqrt(n) % 1 * 2 ** 32) | 0); k.push((Math.cbrt(n) % 1 * 2 ** 32) | 0); }
  }
  const bytes = new TextEncoder().encode(text), length = Math.ceil((bytes.length + 9) / 64) * 64;
  const data = new DataView(new ArrayBuffer(length));
  bytes.forEach((v, i) => data.setUint8(i, v)); data.setUint8(bytes.length, 128);
  data.setUint32(length - 4, bytes.length * 8);
  const r = (v, n) => v >>> n | v << (32 - n);
  for (let offset = 0; offset < length; offset += 64) {
    const w = Array.from({ length: 64 }, (_, i) => i < 16 ? data.getInt32(offset + i * 4) : 0);
    for (let i = 16; i < 64; i++) { const a = w[i - 15], b = w[i - 2]; w[i] = (w[i - 16] + (r(a, 7) ^ r(a, 18) ^ a >>> 3) + w[i - 7] + (r(b, 17) ^ r(b, 19) ^ b >>> 10)) | 0; }
    let [a,b,c,d,e,f,g,j] = h;
    for (let i = 0; i < 64; i++) {
      const t = (j + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + (e & f ^ ~e & g) + k[i] + w[i]) | 0;
      const u = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + (a & b ^ a & c ^ b & c)) | 0;
      [a,b,c,d,e,f,g,j] = [(t + u) | 0,a,b,c,(d + t) | 0,e,f,g];
    }
    [a,b,c,d,e,f,g,j].forEach((v, i) => { h[i] = (h[i] + v) | 0; });
  }
  return h.map(v => (v >>> 0).toString(16).padStart(8, '0')).join('');
}
