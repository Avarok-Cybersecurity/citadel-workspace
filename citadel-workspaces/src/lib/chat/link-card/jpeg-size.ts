/**
 * The size a JPEG's own header gives. A few bytes can claim sixty thousand pixels a side, which a
 * browser would set memory aside for, so a peer's picture is measured before it is drawn.
 */
export interface PixelSize {
  readonly width: number;
  readonly height: number;
}

/** Frame headers: SOF0 to SOF15, less the three markers in that range that are tables. */
const isFrame = (marker: number): boolean => marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;

/** Null if this is not a JPEG whose header can be read. `base64` is valid base64. */
export function jpegSize(base64: string): PixelSize | null {
  let bytes: string;
  try {
    bytes = atob(base64);
  } catch {
    // The right alphabet but not a whole number of bytes: not a picture.
    return null;
  }
  const byte = (at: number): number => bytes.charCodeAt(at);
  const pair = (at: number): number => byte(at) * 256 + byte(at + 1);
  if (pair(0) !== 0xffd8) return null;
  for (let at: number = 2; at + 9 <= bytes.length;) {
    if (byte(at) !== 0xff) return null;
    if (isFrame(byte(at + 1))) return { width: pair(at + 7), height: pair(at + 5) };
    at += 2 + pair(at + 2);
  }
  return null;
}
