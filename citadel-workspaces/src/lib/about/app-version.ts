/**
 * Which release this page is: the version the build shipped with (vite.config.ts, the same one
 * /version.json names) and the build's own number, as a problem report says it.
 */
import { BUILD_SEQ } from '@/lib/multi-instance/build-identity';

export const APP_VERSION: string = __APP_VERSION__;
export const APP_BUILD: string = String(BUILD_SEQ);
