// Genera los iconos PNG (iPhone necesita PNG para la pantalla de inicio). Uso: node scripts/make-icons.js
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';

const out = path.join(import.meta.dirname, '..', 'public');

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (const b of buf) {
    c = (crc ^ b) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, pixel) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixel(x, y);
      raw.set([r, g, b, a], y * (size * 4 + 1) + 1 + x * 4);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const segDist = (px, py, ax, ay, bx, by) => {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
};
const inRound = (x, y, x0, y0, w, h, r) => {
  const cx = Math.max(x0 + r, Math.min(x, x0 + w - r)), cy = Math.max(y0 + r, Math.min(y, y0 + h - r));
  return x >= x0 && x <= x0 + w && y >= y0 && y <= y0 + h && Math.hypot(x - cx, y - cy) <= r;
};

// Muestra en coordenadas de 512; fullBleed = sin esquinas (iOS las redondea solo).
function sample(x, y, fullBleed) {
  const bg = [0x5b, 0x45, 0xc9];
  if (!fullBleed && !inRound(x, y, 0, 0, 512, 512, 112)) return [0, 0, 0, 0];
  let c = bg;
  if (inRound(x, y, 104, 128, 304, 272, 40)) c = c.map((v) => v + (255 - v) * 0.16);
  if (Math.hypot(x - 392, y - 128) <= 44) c = [0xf6, 0xb7, 0x3c];
  if (Math.min(segDist(x, y, 152, 262, 222, 332), segDist(x, y, 222, 332, 364, 182)) <= 26) c = [255, 255, 255];
  return [...c, 255];
}

function render(size, fullBleed) {
  const ss = 4;
  return png(size, (x, y) => {
    const acc = [0, 0, 0, 0];
    for (let i = 0; i < ss; i++) for (let j = 0; j < ss; j++) {
      const s = sample(((x + (i + 0.5) / ss) * 512) / size, ((y + (j + 0.5) / ss) * 512) / size, fullBleed);
      for (let k = 0; k < 3; k++) acc[k] += s[k] * s[3];
      acc[3] += s[3];
    }
    const a = acc[3] / (ss * ss);
    return a ? [acc[0] / acc[3], acc[1] / acc[3], acc[2] / acc[3], a].map(Math.round) : [0, 0, 0, 0];
  });
}

fs.writeFileSync(path.join(out, 'icon-192.png'), render(192, false));
fs.writeFileSync(path.join(out, 'icon-512.png'), render(512, false));
fs.writeFileSync(path.join(out, 'apple-touch-icon.png'), render(180, true));
console.log('Iconos generados en public/');
