/** The modules of a QR code for `text`, from uqr (MIT), loaded on first use. */
export async function qrModules(text: string): Promise<boolean[][]> {
  const { encode } = await import('uqr');
  // M: a phone camera at an angle, or a smudged screen, still reads it.
  return encode(text, { ecc: 'M', border: 4 }).data;
}
