/**
 * The site whose drop box a pairing uses, when it is not the page's own: the consent pop-up runs
 * on a workspace's host, but the device that approves it has the app open on the UI's host, and
 * a pairing code is read only for the reader's own origin (pairing-code.ts). The deployment fills
 * `<meta name="citadel-pairing-origin">` with the UI's origin (deploy/tenant-worker/control/ui.mjs
 * pageMeta), and that drop box takes the pop-up's requests (CORS for a workspace's own host).
 *
 * Only a bare origin is accepted: https, or http on this machine (a local build). Empty, missing
 * or anything else is null, and the pop-up then offers no device sign-in: the page's own origin
 * is never put in its place, since no app the person has open would read a code naming it.
 */
export const PAIRING_ORIGIN_META: string = 'citadel-pairing-origin';

interface MetaSource { querySelector(selector: string): { getAttribute(name: string): string | null } | null }

const LOOPBACK: ReadonlySet<string> = new Set<string>(['localhost', '127.0.0.1', '[::1]']);

export function readPairingOrigin(doc: MetaSource): string | null {
  const content: string = (doc.querySelector(`meta[name="${PAIRING_ORIGIN_META}"]`)?.getAttribute('content') ?? '').trim();
  if (content === '') return null;
  let url: URL;
  try {
    url = new URL(content);
  } catch {
    return null;
  }
  if (url.origin !== content) return null;
  const secure: boolean = url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK.has(url.hostname));
  return secure ? url.origin : null;
}
