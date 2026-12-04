// scripts/generate-pwa-icons.js
// Creates the PWA icons without any image dependency.
// Usage: node scripts/generate-pwa-icons.js

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

const crc32 = (buffer) => {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
};

const chunk = (type, data) => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuffer = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
};

const writePng = (file, width, height, pixelAt) => {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (width * 4 + 1);
    raw[rowStart] = 0; // filter: none
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = pixelAt(x, y);
      const offset = rowStart + 1 + x * 4;
      raw[offset] = r;
      raw[offset + 1] = g;
      raw[offset + 2] = b;
      raw[offset + 3] = a;
    }
  }

  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  header[10] = 0;
  header[11] = 0;
  header[12] = 0;

  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);

  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, png);
  console.log('wrote', path.relative(process.cwd(), file));
};

const insideRoundedRect = (x, y, size, radius) => {
  const r = radius;
  if (x >= r && x <= size - r) return true;
  if (y >= r && y <= size - r) return true;
  const cx = x < r ? r : size - r;
  const cy = y < r ? r : size - r;
  return (x - cx) ** 2 + (y - cy) ** 2 <= r ** 2;
};

const icon = (size, { maskable = false } = {}) => {
  const radius = maskable ? 0 : size * 0.22;
  const pad = maskable ? size * 0.16 : size * 0.2;
  const barTop = size * 0.3;
  const barHeight = size * 0.12;
  const stemLeft = size * 0.43;
  const stemRight = size * 0.57;
  const stemBottom = size * 0.74;

  return (x, y) => {
    if (!insideRoundedRect(x, y, size, radius)) return [0, 0, 0, 0];

    // Teal gradient background.
    const t = y / size;
    const bg = [
      Math.round(15 + (17 - 15) * t),
      Math.round(118 + (94 - 118) * t),
      Math.round(110 + (89 - 110) * t),
      255
    ];

    // White "T" mark.
    const inBar =
      x >= pad && x <= size - pad && y >= barTop && y <= barTop + barHeight;
    const inStem =
      x >= stemLeft && x <= stemRight && y >= barTop && y <= stemBottom;

    return inBar || inStem ? [255, 255, 255, 255] : bg;
  };
};

const out = path.join(__dirname, '..', 'public', 'icons');
writePng(path.join(out, 'icon-192.png'), 192, 192, icon(192));
writePng(path.join(out, 'icon-512.png'), 512, 512, icon(512));
writePng(path.join(out, 'maskable-512.png'), 512, 512, icon(512, { maskable: true }));
