/**
 * What main.tsx waits for before the first render, each bounded so none can hold the page: the
 * look's fonts (boot-device-look.ts, which also paints the look this device last showed), and
 * Chrome's local-network permission (first-read.ts), so the first screen's card is drawn at the
 * size it keeps.
 */
import { lookFontsDecided } from '@/lib/theme/material/boot-device-look';
import { FIRST_READ_WAIT_MS, readLoopbackAccessFirst } from '@/lib/loopback-ask/first-read';

export const beforeFirstRender: Promise<void> = Promise.all([
  lookFontsDecided,
  readLoopbackAccessFirst(typeof navigator === 'undefined' ? undefined : navigator.permissions, window.location.host, FIRST_READ_WAIT_MS),
]).then((): void => undefined);
