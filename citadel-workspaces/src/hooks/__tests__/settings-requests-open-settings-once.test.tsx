/**
 * requestSettings(section) opens Settings at that section, once, whether it was asked before or after the
 * top bar mounted. Real store and hook; the opener is the test's own callback, as TopBar's is.
 */
import { describe, it, expect } from 'vitest';
import { act, render } from '@testing-library/react';
import { stashLinkTarget } from '@/lib/onboarding/link-target';
import type { SettingsSection } from '@/lib/settings/sections';
import { requestSettings, settingsRequest } from '@/lib/settings-request';
import { useSettingsRequests } from '../use-settings-requests';

function Answerer({ opened }: { readonly opened: SettingsSection[] }): null {
  useSettingsRequests((tab: SettingsSection): void => { opened.push(tab); });
  return null;
}

describe('a request to open Settings', () => {
  it('opens it at the section asked for, once', () => {
    const opened: SettingsSection[] = [];
    render(<Answerer opened={opened} />);
    act((): void => { requestSettings('security'); });
    expect(opened).toEqual(['security']);
    expect(settingsRequest.get()).toBeNull();
  });

  it('is answered when the top bar mounts after it', () => {
    act((): void => { requestSettings('advanced'); });
    const opened: SettingsSection[] = [];
    render(<Answerer opened={opened} />);
    expect(opened).toEqual(['advanced']);
  });

  it.each([['settings', 'privacy'], ['vpn-settings', 'vpn']] as const)('a notice\'s %s link opens %s, once', (kind, section) => {
    stashLinkTarget({ kind });
    const opened: SettingsSection[] = [];
    render(<><Answerer opened={opened} /><Answerer opened={opened} /></>);
    expect(opened).toEqual([section]);
  });
});
