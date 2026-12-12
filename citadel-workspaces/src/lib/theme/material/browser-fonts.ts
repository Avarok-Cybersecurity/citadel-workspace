/**
 * The look's typefaces in a browser: the variables that name them (styles/type.css) and the faces
 * themselves (look-fonts.ts). One call, made by boot and by every harness page, so a check
 * measures the type people see.
 */
import '@/styles/type.css';
import { CELESTIAL_FACES, declareFaces } from './look-fonts';

export function declareLookFonts(): void {
  if (typeof FontFace === 'undefined') return;
  declareFaces(CELESTIAL_FACES, (family: string, source: string, d: FontFaceDescriptors): FontFace => new FontFace(family, source, d), document.fonts);
}
