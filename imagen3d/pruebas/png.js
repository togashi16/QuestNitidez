/* Lector PNG mínimo (8 bits, sin entrelazado) para las pruebas en Node. */
'use strict';
const fs = require('fs');
const zlib = require('zlib');

function leerPNG(archivo) {
  const b = fs.readFileSync(archivo);
  let p = 8, w = 0, h = 0, tipo = 0;
  const idat = [];
  while (p < b.length) {
    const L = b.readUInt32BE(p), t = b.toString('ascii', p + 4, p + 8);
    const d = b.subarray(p + 8, p + 8 + L);
    if (t === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); tipo = d[9]; if (d[8] !== 8) throw new Error('solo 8 bits'); }
    if (t === 'IDAT') idat.push(d);
    p += 12 + L;
  }
  const bpp = { 2: 3, 6: 4, 0: 1, 4: 2 }[tipo];
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = w * bpp, px = new Uint8Array(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const r = raw[y * (stride + 1) + 1 + x];
      const a = x >= bpp ? px[y * stride + x - bpp] : 0, up = y ? px[(y - 1) * stride + x] : 0, c = x >= bpp && y ? px[(y - 1) * stride + x - bpp] : 0;
      let v;
      if (f === 0) v = r; else if (f === 1) v = r + a; else if (f === 2) v = r + up; else if (f === 3) v = r + ((a + up) >> 1);
      else { const pp = a + up - c, pa = Math.abs(pp - a), pb = Math.abs(pp - up), pc = Math.abs(pp - c); v = r + (pa <= pb && pa <= pc ? a : pb <= pc ? up : c); }
      px[y * stride + x] = v & 255;
    }
  }
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    if (bpp >= 3) { data[4 * i] = px[i * bpp]; data[4 * i + 1] = px[i * bpp + 1]; data[4 * i + 2] = px[i * bpp + 2]; data[4 * i + 3] = bpp === 4 ? px[i * bpp + 3] : 255; }
    else { data[4 * i] = data[4 * i + 1] = data[4 * i + 2] = px[i * bpp]; data[4 * i + 3] = bpp === 2 ? px[i * bpp + 1] : 255; }
  }
  return { w, h, data };
}

module.exports = { leerPNG };
