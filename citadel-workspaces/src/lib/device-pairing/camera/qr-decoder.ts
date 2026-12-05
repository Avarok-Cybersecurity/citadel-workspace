/**
 * Reading a QR code from a camera frame: the browser's own BarcodeDetector where it reads QR
 * codes, and otherwise a WebAssembly decoder (zxing-wasm, MIT), fetched only when it is needed
 * and served from this site, never a CDN. iOS Safari and Linux Chromium have no detector.
 */
export interface QrDecoder {
  kind: 'native' | 'wasm';
  /** The text of every QR code in the frame. */
  decode: (frame: ImageData) => Promise<string[]>;
}

interface DetectedBarcode { rawValue: string }
interface BarcodeDetectorLike { detect: (source: ImageData) => Promise<DetectedBarcode[]> }
interface BarcodeDetectorClass {
  new (options: { formats: string[] }): BarcodeDetectorLike;
  getSupportedFormats: () => Promise<string[]>;
}

async function nativeDetector(): Promise<BarcodeDetectorLike | null> {
  const Detector: BarcodeDetectorClass | undefined = (globalThis as { BarcodeDetector?: BarcodeDetectorClass }).BarcodeDetector;
  if (Detector === undefined) return null;
  try {
    const formats: string[] = await Detector.getSupportedFormats();
    return formats.includes('qr_code') ? new Detector({ formats: ['qr_code'] }) : null;
  } catch {
    return null;
  }
}

/** `preferWasm`: skip the browser's detector (a page that must read with the bundled decoder). */
export async function pickQrDecoder(preferWasm: boolean): Promise<QrDecoder> {
  const native: BarcodeDetectorLike | null = preferWasm ? null : await nativeDetector();
  if (native !== null) {
    return { kind: 'native', decode: async (frame: ImageData): Promise<string[]> => (await native.detect(frame)).map((b: DetectedBarcode) => b.rawValue) };
  }
  const { decodeWithWasm } = await import('./qr-decoder-wasm');
  return { kind: 'wasm', decode: decodeWithWasm };
}
