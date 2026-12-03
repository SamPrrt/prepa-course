/* Génère les icônes PNG de l'application (sans dépendance) : carré cobalt, tracé blanc qui monte. */
const fs = require('fs'), zlib = require('zlib'), path = require('path');
const out = process.argv[2] || path.join(__dirname, '..', 'docs');
const crcT = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = b => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
function png(size, pix) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) { raw[y * (size * 4 + 1)] = 0; pix.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4); }
  const ih = Buffer.alloc(13); ih.writeUInt32BE(size, 0); ih.writeUInt32BE(size, 4); ih[8] = 8; ih[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
const dseg = (px, py, ax, ay, bx, by) => { const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy))); return Math.hypot(px - ax - t * dx, py - ay - t * dy); };
function icon(size, { round = false, inset = 0.2 } = {}) {
  const S = 4, pix = Buffer.alloc(size * size * 4);
  const bg = [0x23, 0x46, 0xd8], fg = [255, 255, 255];
  // tracé dans un carré unité [inset, 1-inset]
  const P = [[0.0, 0.78], [0.3, 0.42], [0.52, 0.62], [1.0, 0.1]].map(([x, y]) => [inset + x * (1 - 2 * inset), inset + y * (1 - 2 * inset)]);
  const w = 0.085 * (1 - 2 * inset) / 0.6, dot = P[3], lanes = [0.86, 0.92];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let a = 0, f = 0;
    for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
      const u = (x + (sx + 0.5) / S) / size, v = (y + (sy + 0.5) / S) / size;
      let inBg = true;
      if (round) { const r = 0.22, cx = Math.min(Math.max(u, r), 1 - r), cy = Math.min(Math.max(v, r), 1 - r); inBg = Math.hypot(u - cx, v - cy) <= r; }
      if (!inBg) continue;
      a++;
      let d = Infinity; for (let i = 0; i < P.length - 1; i++) d = Math.min(d, dseg(u, v, ...P[i], ...P[i + 1]));
      if (d <= w / 2 || Math.hypot(u - dot[0], v - dot[1]) <= w * 0.95) f++;
    }
    const o = (y * size + x) * 4, n = S * S, fa = a ? f / a : 0;
    for (let k = 0; k < 3; k++) pix[o + k] = Math.round(bg[k] * (1 - fa) + fg[k] * fa);
    pix[o + 3] = Math.round(255 * a / n);
  }
  return png(size, pix);
}
fs.writeFileSync(path.join(out, 'icon-192.png'), icon(192, { round: true, inset: 0.2 }));
fs.writeFileSync(path.join(out, 'icon-512.png'), icon(512, { round: true, inset: 0.2 }));
fs.writeFileSync(path.join(out, 'icon-maskable-512.png'), icon(512, { inset: 0.27 }));
fs.writeFileSync(path.join(out, 'apple-touch-icon.png'), icon(180, { inset: 0.2 }));
console.log('icônes ok');
