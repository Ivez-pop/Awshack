import jsQR from 'jsqr';

/** Decodes a QR code from raw RGBA pixels (used when the browser has no BarcodeDetector, e.g. Firefox, desktop Safari). */
export function decodeFrame(img: { data: Uint8ClampedArray; width: number; height: number }): string | null {
  return jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' })?.data ?? null;
}

interface BarcodeDetectorLike { detect(src: CanvasImageSource): Promise<{ rawValue: string }[]> }
declare const BarcodeDetector: (new (o: { formats: string[] }) => BarcodeDetectorLike) | undefined;

export type CameraError = 'denied' | 'no_camera' | 'insecure_context';

/**
 * Starts the rear camera, scans frames ~8x/s and calls onCode for each decoded QR (the caller de-bounces repeats).
 * Needs HTTPS (or localhost) and user permission. Returns a stop function, or an error code. Not covered by automated tests
 * (needs a camera); the pixel decoding it relies on, decodeFrame, is tested.
 */
export async function startCamera(video: HTMLVideoElement, onCode: (code: string) => void): Promise<{ stop: () => void } | { error: CameraError }> {
  if (!isSecureContext) return { error: 'insecure_context' };
  if (!navigator.mediaDevices?.getUserMedia) return { error: 'no_camera' };
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
  } catch (e) {
    return { error: (e as DOMException).name === 'NotFoundError' ? 'no_camera' : 'denied' };
  }
  video.srcObject = stream;
  video.setAttribute('playsinline', 'true');
  await video.play().catch(() => undefined);

  const detector = typeof BarcodeDetector === 'undefined' ? null : new BarcodeDetector({ formats: ['qr_code'] });
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  let busy = false;
  const timer = setInterval(async () => {
    if (busy || video.readyState < 2 || !video.videoWidth) return;
    busy = true;
    try {
      if (detector) {
        const codes = await detector.detect(video);
        if (codes[0]) onCode(codes[0].rawValue);
      } else if (ctx) {
        canvas.width = video.videoWidth; canvas.height = video.videoHeight;
        ctx.drawImage(video, 0, 0);
        const code = decodeFrame(ctx.getImageData(0, 0, canvas.width, canvas.height));
        if (code) onCode(code);
      }
    } catch { /* a bad frame is not fatal */ } finally { busy = false; }
  }, 125);
  // Only clear the element if it still shows this stream: an overlapping newer start must not be blanked by an older stop.
  return { stop: () => { clearInterval(timer); stream.getTracks().forEach((t) => t.stop()); if (video.srcObject === stream) video.srcObject = null; } };
}
