// @vitest-environment node
/** The menu-bar link is used only when it names a port the configured agent may listen on. */
import { afterEach, describe, expect, it } from 'vitest';
import { keepWtLink, wtLinkAmong } from '../wt-link';
import { WT_FALLBACK_PORTS, wtPortsFor } from '../wt-ports';

const HASH: string = 'a'.repeat(64);
const CONFIGURED: number = 12345;

afterEach(() => { keepWtLink(null); });

describe('the link', () => {
  it('is used when it names the configured port or any fallback', () => {
    for (const port of [CONFIGURED, ...WT_FALLBACK_PORTS]) {
      keepWtLink({ port, hash: HASH });
      expect(wtLinkAmong(wtPortsFor(CONFIGURED))).toEqual({ port, hash: HASH });
    }
  });

  it('is not used when it names any other port', () => {
    for (const port of [CONFIGURED + 1, 443, 22346, 65535]) {
      keepWtLink({ port, hash: HASH });
      expect(wtLinkAmong(wtPortsFor(CONFIGURED))).toBeNull();
    }
  });

  it('is none until one was taken', () => {
    expect(wtLinkAmong(wtPortsFor(CONFIGURED))).toBeNull();
  });
});

describe('the ports', () => {
  it('are the configured port, then the agent\'s six fallbacks, each once', () => {
    expect(wtPortsFor(CONFIGURED)).toEqual([12345, 22345, 32345, 42345, 17345, 37345, 47345]);
    expect(wtPortsFor(32345)).toEqual([32345, 22345, 42345, 17345, 37345, 47345]);
  });
});
