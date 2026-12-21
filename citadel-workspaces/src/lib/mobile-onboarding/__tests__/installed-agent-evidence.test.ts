// @vitest-environment node
/** Option 3: a row per case of whether the in-page agent may start unasked. */
import { describe, expect, it } from 'vitest';
import { decideWithoutAnInstalledAgent, leaseHolderKnownFrom, type LastStoreWriter } from '../installed-agent-evidence';

const HOLDERS: readonly LastStoreWriter[] = ['installed-agent', 'in-page-agent', 'none'];

describe('with no installed agent answering', () => {
  it('asks the person when this browser holds hashes a desktop agent announced', () => {
    for (const leaseHolder of HOLDERS) expect(decideWithoutAnInstalledAgent({ answeredHere: false, storedHashes: true, leaseHolder, personChoseTheBrowser: false })).toBe('ask-the-person');
  });

  it('asks the person when the browser store names the desktop agent as its last writer', () => {
    expect(decideWithoutAnInstalledAgent({ answeredHere: false, storedHashes: false, leaseHolder: 'installed-agent', personChoseTheBrowser: false })).toBe('ask-the-person');
  });

  it('starts the in-page agent at once with no evidence of a desktop agent here', () => {
    expect(decideWithoutAnInstalledAgent({ answeredHere: false, storedHashes: false, leaseHolder: 'none', personChoseTheBrowser: false })).toBe('start-in-page-agent');
    expect(decideWithoutAnInstalledAgent({ answeredHere: false, storedHashes: false, leaseHolder: 'in-page-agent', personChoseTheBrowser: false })).toBe('start-in-page-agent');
  });

  it('asks the person wherever an installed agent answered on this browser, whatever the store names', () => {
    for (const leaseHolder of HOLDERS) expect(decideWithoutAnInstalledAgent({ answeredHere: true, storedHashes: false, leaseHolder, personChoseTheBrowser: false })).toBe('ask-the-person');
  });

  it('starts it whatever the evidence once the person chose the browser', () => {
    for (const leaseHolder of HOLDERS) for (const storedHashes of [true, false]) {
      expect(decideWithoutAnInstalledAgent({ answeredHere: false, storedHashes, leaseHolder, personChoseTheBrowser: true })).toBe('start-in-page-agent');
    }
  });
});

describe('what the page already knows of the store\'s last writer', () => {
  it('knows it is its own in-page agent when that is what it last ran, so no standby is started to read it', () => {
    expect(leaseHolderKnownFrom('worker')).toBe('in-page-agent');
  });

  it('knows nothing after the installed agent, whose lease the page renewed, nor on a fresh load', () => {
    expect(leaseHolderKnownFrom('loopback')).toBeNull();
    expect(leaseHolderKnownFrom('undecided')).toBeNull();
  });
});
