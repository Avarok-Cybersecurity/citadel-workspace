import { describe, it, expect } from 'vitest';
import { detectDeviceProfile, type DeviceSignals, type DeviceProfile } from '../device-profile';
import { UA } from './user-agents';

const signals = (userAgent: string, over: Partial<DeviceSignals> = {}): DeviceSignals => ({
  userAgent,
  platform: '',
  maxTouchPoints: 0,
  standalone: false,
  ...over,
});

describe('a phone in its own browser', () => {
  it('reads Safari on an iPhone as iOS Safari, not installed', () => {
    expect(detectDeviceProfile(signals(UA.iphoneSafari, { maxTouchPoints: 5 }))).toEqual<DeviceProfile>({
      kind: 'mobile', os: 'ios', browser: 'safari', installed: false, inApp: null,
    });
  });

  it('reads an iPad that reports a Mac as iOS, by its touch points', () => {
    const profile: DeviceProfile = detectDeviceProfile(signals(UA.ipadSafari, { platform: 'MacIntel', maxTouchPoints: 5 }));
    expect(profile).toMatchObject({ kind: 'mobile', os: 'ios', browser: 'safari' });
  });

  it('reads Chrome on an iPhone as iOS with another browser', () => {
    expect(detectDeviceProfile(signals(UA.iphoneChrome))).toMatchObject({ kind: 'mobile', os: 'ios', browser: 'other', inApp: null });
  });

  it('reads Chrome on a Pixel as Android Chromium', () => {
    expect(detectDeviceProfile(signals(UA.pixelChrome))).toEqual<DeviceProfile>({
      kind: 'mobile', os: 'android', browser: 'chromium', installed: false, inApp: null,
    });
  });

  it('reads Firefox on Android as Android with another browser', () => {
    expect(detectDeviceProfile(signals(UA.pixelFirefox))).toMatchObject({ kind: 'mobile', os: 'android', browser: 'other' });
  });

  it('reports installed when the page runs standalone', () => {
    expect(detectDeviceProfile(signals(UA.iphoneSafari, { standalone: true }))).toMatchObject({ installed: true, inApp: null });
    expect(detectDeviceProfile(signals(UA.pixelChrome, { standalone: true }))).toMatchObject({ installed: true });
  });
});

describe('a phone inside another app', () => {
  const cases: ReadonlyArray<[string, string, string]> = [
    ['Instagram on iOS', UA.instagramIos, 'instagram'],
    ['Instagram on Android', UA.instagramAndroid, 'instagram'],
    ['Facebook on iOS', UA.facebookIos, 'facebook'],
    ['Facebook on Android', UA.facebookAndroid, 'facebook'],
    ['LinkedIn on iOS', UA.linkedinIos, 'linkedin'],
    ['Gmail on iOS (a bare web view)', UA.gmailIos, 'webview'],
    ['a bare Android web view', UA.androidWebView, 'webview'],
  ];
  for (const [name, ua, app] of cases) {
    it(`detects ${name}`, () => {
      expect(detectDeviceProfile(signals(ua))).toMatchObject({ kind: 'mobile', inApp: app });
    });
  }

  it('does not mistake an installed iOS app for a web view', () => {
    expect(detectDeviceProfile(signals(UA.gmailIos, { standalone: true }))).toMatchObject({ installed: true, inApp: null });
  });
});

describe('a computer', () => {
  for (const [name, ua] of [['Mac Chrome', UA.macChrome], ['Windows Edge', UA.windowsEdge], ['Linux Firefox', UA.linuxFirefox], ['a Chromebook', UA.chromebook]] as const) {
    it(`reads ${name} as desktop`, () => {
      expect(detectDeviceProfile(signals(ua))).toEqual<DeviceProfile>({ kind: 'desktop' });
    });
  }

  it('keeps a Mac with no touch points a desktop', () => {
    expect(detectDeviceProfile(signals(UA.ipadSafari, { platform: 'MacIntel', maxTouchPoints: 0 }))).toEqual({ kind: 'desktop' });
  });
});

describe('a device it cannot place', () => {
  it('is an explicit unknown, never a guess', () => {
    for (const ua of ['', 'curl/8.4.0', 'Mozilla/5.0 (darwin) AppleWebKit/537.36 (KHTML, like Gecko) jsdom/22.1.0']) {
      const profile: DeviceProfile = detectDeviceProfile(signals(ua));
      expect(profile.kind).toBe('unknown');
    }
  });
});
