/**
 * Which picture addresses a page may draw. An allowlist, as DocumentLink's is for links:
 *
 * - http(s), on any origin, and addresses relative to this page;
 * - a raster picture written into the page as `data:image/<png|jpeg|gif|webp|avif|bmp>;base64,`.
 *   Pages saved before pictures moved out of the text hold these, and a raster picture runs nothing.
 *
 * Everything else (`javascript:`, `data:text/html`, `data:image/svg+xml`, `blob:`, `file:`) is not
 * drawn; the picture's description is shown in its place.
 */
const RASTER_DATA: RegExp = /^data:image\/(?:png|jpeg|gif|webp|avif|bmp);base64,[A-Za-z0-9+/=\s]*$/;

/** `src` when a page may draw it, otherwise null. `currentUrl` is the page's own address. */
export function safePictureSource(src: string | undefined, currentUrl: string): string | null {
  const raw: string = (src ?? '').trim();
  if (raw === '') return null;
  if (raw.toLowerCase().startsWith('data:')) return RASTER_DATA.test(raw) ? raw : null;
  let url: URL;
  try {
    url = new URL(raw, currentUrl);
  } catch {
    return null;
  }
  return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
}
