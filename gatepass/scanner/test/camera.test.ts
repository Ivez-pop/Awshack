import QRCode from 'qrcode';
import { describe, expect, it } from 'vitest';
import { decodeFrame } from '../src/lib/camera';

/** Rasterises a real QR matrix into RGBA pixels (with quiet zone) so the decoder runs on genuine QR data. */
function render(text: string, scale = 6) {
  const qr = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const n = qr.modules.size, quiet = 4, size = (n + quiet * 2) * scale;
  const data = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    if (!qr.modules.get(y, x)) continue;
    for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) {
      const i = (((y + quiet) * scale + dy) * size + (x + quiet) * scale + dx) * 4;
      data[i] = data[i + 1] = data[i + 2] = 0;
    }
  }
  return { data, width: size, height: size };
}

describe('decodeFrame', () => {
  it('decodes a signed-ticket-sized QR code', () => {
    const token = 'eyJ2IjoxLCJraWQiOiJrMSJ9' + 'a'.repeat(120) + '.' + 'b'.repeat(86);
    expect(decodeFrame(render(token))).toBe(token);
  });
  it('returns null for a frame with no QR code', () => {
    expect(decodeFrame({ data: new Uint8ClampedArray(100 * 100 * 4).fill(255), width: 100, height: 100 })).toBeNull();
  });
});
