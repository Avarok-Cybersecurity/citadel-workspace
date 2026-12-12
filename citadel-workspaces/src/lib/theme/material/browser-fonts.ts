/**
 * The look's typefaces in a browser: the variables that name them (styles/type.css) and the faces
 * themselves (look-fonts.ts). Boot and every harness page call this, so a check measures the type
 * people see.
 *
 * Resolves once it is decided whether this page load uses Inter: yes, and <html> gets
 * data-typeface, if the first screen's faces loaded within `capMs`; otherwise the fallback for the
 * whole load. Boot renders only after that, so the first text is drawn in the face it keeps.
 */
import '@/styles/type.css';
import { CELESTIAL_FACES, declareFaces, facesInTime, type DeclaredFaces } from './look-fonts';

export function declareLookFonts(root: HTMLElement, capMs: number): Promise<void> {
  if (typeof FontFace === 'undefined') return Promise.resolve();
  const declared: DeclaredFaces<FontFace> = declareFaces(CELESTIAL_FACES, (family: string, source: string, d: FontFaceDescriptors): FontFace => new FontFace(family, source, d), document.fonts);
  return facesInTime(declared.firstScreen, capMs, (ms: number): Promise<void> => new Promise<void>((done: () => void): void => { setTimeout(done, ms); }))
    .then((inTime: boolean): void => { if (inTime) root.dataset.typeface = 'celestial'; });
}
