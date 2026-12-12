/** The store's address replaces the space, the conversation and the file manager's keys, and keeps the rest. */
import { describe, expect, it } from 'vitest';
import { appStoreHref } from '../store-location';

describe('the store’s address', () => {
  it('is the apps section, whatever was on screen', () => {
    expect(appStoreHref('')).toBe('/workspace?section=apps');
    expect(appStoreHref('?nodeId=n-1&tab=app%3Adev.poll&showP2P=true&p2pUser=7&dev=true')).toBe('/workspace?dev=true&section=apps');
    expect(appStoreHref('?section=files&peer_id=server&path=%2F&list=recent')).toBe('/workspace?section=apps');
  });
});
