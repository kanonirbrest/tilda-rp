import { deflateSync } from "zlib";
import QRCode from "qrcode";

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  out.set(data, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

/**
 * Быстрый 1-битный чёрно-белый PNG с QR-кодом.
 * @param moduleSize пикселей на модуль, @param quiet ширина тихой зоны в модулях
 */
export function qrToPng(text: string, opts: { moduleSize?: number; quiet?: number } = {}): Buffer {
  const moduleSize = opts.moduleSize ?? 12;
  const quiet = opts.quiet ?? 4;
  const qr = QRCode.create(text, { errorCorrectionLevel: "M" });
  const n = qr.modules.size;
  const data = qr.modules.data;
  const side = (n + quiet * 2) * moduleSize;
  const rowBytes = Math.ceil(side / 8);

  // Одна строка пикселей на ряд модулей (1 = белый, 0 = чёрный), затем повторяем moduleSize раз.
  const raw = Buffer.alloc((rowBytes + 1) * side, 0);
  let pos = 0;
  const whiteRow = Buffer.alloc(rowBytes + 1, 0xff);
  whiteRow[0] = 0;
  for (let y = 0; y < side; y++) {
    const my = Math.floor(y / moduleSize) - quiet;
    if (my < 0 || my >= n) {
      whiteRow.copy(raw, pos);
      pos += rowBytes + 1;
      continue;
    }
    if (y % moduleSize === 0) {
      // строим первую строку для этого ряда модулей
      raw[pos] = 0;
      raw.fill(0xff, pos + 1, pos + 1 + rowBytes);
      for (let x = 0; x < side; x++) {
        const mx = Math.floor(x / moduleSize) - quiet;
        if (mx >= 0 && mx < n && data[my * n + mx]) {
          raw[pos + 1 + (x >> 3)]! &= ~(0x80 >> (x & 7));
        }
      }
    } else {
      raw.copy(raw, pos, pos - (rowBytes + 1), pos);
    }
    pos += rowBytes + 1;
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(side, 0);
  ihdr.writeUInt32BE(side, 4);
  ihdr[8] = 1; // bit depth
  ihdr[9] = 0; // grayscale
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 6 })),
    chunk("IEND", new Uint8Array(0)),
  ]);
}
