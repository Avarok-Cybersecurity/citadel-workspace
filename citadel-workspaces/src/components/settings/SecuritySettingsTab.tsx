import { SignInKeysSection } from '@/components/passkey/SignInKeysSection';
import { DevicesSettings } from '@/components/devices/DevicesSettings';
import { SecureLinksSection } from '@/components/share/SecureLinksSection';
import { DocumentsOnThisDeviceSection } from './DocumentsOnThisDeviceSection';
import { StaySignedInSection } from './StaySignedInSection';

/** Settings, Sign-in and devices: how you sign in, the devices you sign in on, how long this device stays signed in, the secure links you have handed out, and the documents this device keeps. */
export function SecuritySettingsTab(): JSX.Element {
  return (
    <div className="space-y-6 border-t border-border pt-[14px]">
      <SignInKeysSection />
      <DevicesSettings />
      <StaySignedInSection />
      <SecureLinksSection />
      <DocumentsOnThisDeviceSection />
    </div>
  );
}
