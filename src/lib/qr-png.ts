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
 * @param moduleSize пикселей на модуль (если не задан `sizePx`)
 * @param quiet ширина тихой зоны в модулях
 * @param sizePx итоговая сторона квадрата в пикселях: модули подбираются под неё,
 *   остаток добивается белыми полями (QR по центру)
 */
export function qrToPng(
  text: string,
  opts: { moduleSize?: number; quiet?: number; sizePx?: number } = {},
): Buffer {
  const quiet = opts.quiet ?? 4;
  const qr = QRCode.create(text, { errorCorrectionLevel: "M" });
  const n = qr.modules.size;
  const data = qr.modules.data;
  const totalModules = n + quiet * 2;

  const moduleSize = opts.sizePx
    ? Math.floor(opts.sizePx / totalModules)
    : (opts.moduleSize ?? 12);
  if (moduleSize < 1) {
    throw new Error(`QR не помещается в ${opts.sizePx} px (модулей: ${totalModules})`);
  }
  const qrPx = totalModules * moduleSize;
  const side = opts.sizePx ?? qrPx;
  const offset = Math.floor((side - qrPx) / 2);
  const rowBytes = Math.ceil(side / 8);
  const rowLen = rowBytes + 1; // байт фильтра + биты строки

  // 1 = белый, 0 = чёрный; по умолчанию всё белое, затем закрашиваем тёмные модули.
  const raw = Buffer.alloc(rowLen * side, 0xff);
  for (let y = 0; y < side; y++) {
    const rowStart = y * rowLen;
    raw[rowStart] = 0;
    const qy = y - offset;
    if (qy < 0) continue;
    const my = Math.floor(qy / moduleSize) - quiet;
    if (my < 0 || my >= n) continue;
    for (let x = 0; x < side; x++) {
      const qx = x - offset;
      if (qx < 0) continue;
      const mx = Math.floor(qx / moduleSize) - quiet;
      if (mx >= 0 && mx < n && data[my * n + mx]) {
        raw[rowStart + 1 + (x >> 3)]! &= ~(0x80 >> (x & 7));
      }
    }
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
