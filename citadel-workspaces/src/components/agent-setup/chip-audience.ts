import { detectDeviceProfile, readDeviceSignals } from '@/lib/mobile-onboarding/device-profile';
import type { ChipAudience } from './AgentDownloadChip';

/**
 * Who the download suggestion speaks to on this device: a phone is offered the desktop app for a
 * computer, since no agent runs on it. An unrecognised device is told about this device, as
 * before: the page the link opens says plainly when nothing fits it (OneClickInstall).
 */
export function chipAudience(nav: Navigator): ChipAudience {
  return detectDeviceProfile(readDeviceSignals(nav)).kind === 'mobile' ? 'a-computer' : 'this-device';
}
