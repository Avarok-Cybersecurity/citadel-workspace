import { useEffect, useRef, type MutableRefObject } from 'react';
import type { SettingsSection } from '@/lib/settings/sections';
import { takeLinkTarget } from '@/lib/onboarding/link-target';
import { settingsRequest } from '@/lib/settings-request';

/**
 * Opens Settings for whoever asked: a native notice's "settings" link (at Privacy or VPN,
 * once, on mount; lib/onboarding/link-target.ts) and every requestSettings(section) from the page. Each
 * request is taken when answered, so it opens Settings once.
 */
export function useSettingsRequests(open: (section: SettingsSection) => void): void {
  const opener: MutableRefObject<(section: SettingsSection) => void> = useRef(open);
  opener.current = open;
  useEffect((): (() => void) => {
    if (takeLinkTarget(['settings'])) opener.current('privacy');
    if (takeLinkTarget(['vpn-settings'])) opener.current('vpn');
    const answer = (): void => {
      const section: SettingsSection | null = settingsRequest.get();
      if (section === null) return;
      settingsRequest.set(null);
      opener.current(section);
    };
    answer();
    return settingsRequest.subscribe(answer);
  }, []);
}
