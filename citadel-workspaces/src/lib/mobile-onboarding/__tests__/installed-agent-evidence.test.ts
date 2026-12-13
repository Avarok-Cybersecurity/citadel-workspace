// @vitest-environment node
/** Option 3: a row per case of whether the in-page agent may start unasked. */
import { describe, expect, it } from 'vitest';
import { decideWithoutAnInstalledAgent, type LastStoreWriter } from '../installed-agent-evidence';

const HOLDERS: readonly LastStoreWriter[] = ['installed-agent', 'in-page-agent', 'none'];

describe('with no installed agent answering', () => {
  it('asks the person when this browser holds hashes a desktop agent announced', () => {
    for (const leaseHolder of HOLDERS) expect(decideWithoutAnInstalledAgent({ storedHashes: true, leaseHolder, personChoseTheBrowser: false })).toBe('ask-the-person');
  });

  it('asks the person when the browser store names the desktop agent as its last writer', () => {
    expect(decideWithoutAnInstalledAgent({ storedHashes: false, leaseHolder: 'installed-agent', personChoseTheBrowser: false })).toBe('ask-the-person');
  });

  it('starts the in-page agent at once with no evidence of a desktop agent here', () => {
    expect(decideWithoutAnInstalledAgent({ storedHashes: false, leaseHolder: 'none', personChoseTheBrowser: false })).toBe('start-in-page-agent');
    expect(decideWithoutAnInstalledAgent({ storedHashes: false, leaseHolder: 'in-page-agent', personChoseTheBrowser: false })).toBe('start-in-page-agent');
  });

  it('starts it whatever the evidence once the person chose the browser', () => {
    for (const leaseHolder of HOLDERS) for (const storedHashes of [true, false]) {
      expect(decideWithoutAnInstalledAgent({ storedHashes, leaseHolder, personChoseTheBrowser: true })).toBe('start-in-page-agent');
    }
  });
});
