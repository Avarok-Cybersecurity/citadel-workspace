/**
 * Base64url, the encoding every push field crosses the wire in. A push registration is named by
 * this device's certified id (device-certificate.ts), not by anything kept here.
 */

export function toBase64url(bytes: Uint8Array): string {
  let binary: string = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64url(text: string): Uint8Array {
  const binary: string = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(binary, (c: string): number => c.charCodeAt(0));
}
