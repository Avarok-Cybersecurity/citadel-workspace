/**
 * How much memory an app may have on this device, and what the person who installs it is told.
 *
 * A manifest's `limits.memory_pages` may be up to HOST_CEILINGS.memoryMaxPages (256 MiB), the
 * server's and the page's rule alike. Up to STANDARD_HOST_POLICY.memoryMaxPages (64 MiB) is what
 * every app has always had; more is said at install. A page on a phone is ended by its system well
 * before a desktop's is, with everything in it, so there an app has at most half the ceiling.
 * Memory is reserved by the limit and used only as the app grows into it. Pure.
 */
import { HOST_CEILINGS, STANDARD_HOST_POLICY } from './limits';

export const PHONE_MEMORY_MAX_PAGES: number = HOST_CEILINGS.memoryMaxPages / 2;
const PAGES_PER_MB: number = 16;
/** Below this on the short side, a touch screen is a phone's. */
const PHONE_SHORT_SIDE_PX: number = 600;
/** A device that says it has this much memory (GiB) or less is treated as a phone. */
const SMALL_DEVICE_GIB: number = 4;

export interface DeviceFacts {
  readonly touch: boolean;
  /** The screen's shorter side in CSS px. */
  readonly shortSidePx: number;
  /** `navigator.deviceMemory` in GiB; null where the browser does not say (Safari, Firefox). */
  readonly memoryGib: number | null;
}

/** The most pages an app may have here, whatever its manifest asks. */
export function memoryMaxPagesOn(device: DeviceFacts): number {
  const small: boolean = (device.touch && device.shortSidePx < PHONE_SHORT_SIDE_PX) || (device.memoryGib !== null && device.memoryGib <= SMALL_DEVICE_GIB);
  return small ? PHONE_MEMORY_MAX_PAGES : HOST_CEILINGS.memoryMaxPages;
}

const mb = (pages: number): string => `${Math.ceil(pages / PAGES_PER_MB)} MB`;

/** What the install screen says of an app that asks for more than every app has; null for the rest. */
export function memoryNote(manifestMemoryPages: number): string | null {
  const standard: number = STANDARD_HOST_POLICY.memoryMaxPages;
  if (manifestMemoryPages <= standard) return null;
  const onPhone: string = manifestMemoryPages > PHONE_MEMORY_MAX_PAGES ? ` (${mb(PHONE_MEMORY_MAX_PAGES)} on a phone)` : '';
  return `It may use up to ${mb(manifestMemoryPages)} of memory while it is open${onPhone}. Most apps may use ${mb(standard)}.`;
}
