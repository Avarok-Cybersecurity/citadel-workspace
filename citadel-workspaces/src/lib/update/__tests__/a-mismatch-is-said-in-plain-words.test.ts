/**
 * What a lasting mismatch says (compat-words.ts): which side is behind, in words, and one thing to
 * do. The old line named two hashes and blamed the site whichever side was behind. Pure.
 */
import { describe, expect, it } from 'vitest';
import { incompatibleWords, type Incompatible } from '../compat-words';
import type { AgentOffer } from '../update-surface';

const OFFER: AgentOffer = { version: '0.15.33', from: '0.15.30', install: 'download', downloadUrl: 'https://example.test/dmg' };

describe('a lasting mismatch', () => {
  it('with the agent ahead of the site, says the site is catching up and offers nothing to press', () => {
    const said: Incompatible = incompatibleWords({ compat: 'out-of-step', version: '0.15.33', released: '0.15.32', offer: null });
    expect(said.text).toBe('Citadel Agent 0.15.33 is newer than this site. The site is being updated, and this page reloads by itself when it is ready.');
    expect(said.action).toEqual({ kind: 'wait' });
  });

  it('with the agent behind, names the version to install and links it', () => {
    const said: Incompatible = incompatibleWords({ compat: 'out-of-step', version: '0.15.30', released: '0.15.33', offer: OFFER });
    expect(said.text).toBe('Citadel Agent 0.15.30 is older than this page, so some things may not work. Install Citadel Agent 0.15.33.');
    expect(said.action).toEqual({ kind: 'download', version: '0.15.33', url: OFFER.downloadUrl });
  });

  it('where neither side can be placed, offers the reload', () => {
    const said: Incompatible = incompatibleWords({ compat: 'out-of-step', version: null, released: null, offer: null });
    expect(said.text).toBe('The Citadel Agent on this computer and this page do not match, so some things may not work. Reload this page.');
    expect(said.action).toEqual({ kind: 'reload' });
  });

  it('never shows a hash', () => {
    for (const version of [null, '0.15.30', '0.15.33']) {
      expect(incompatibleWords({ compat: 'out-of-step', version, released: '0.15.32', offer: null }).text).not.toMatch(/[0-9a-f]{8}/);
    }
  });

  it('says an agent too old to name its types needs installing', () => {
    expect(incompatibleWords({ compat: 'agent-too-old', version: null, released: '0.15.33', offer: OFFER })).toEqual({
      text: 'The Citadel Agent on this computer is too old for this page, so some things will not work. Install the current agent.',
      action: { kind: 'download', version: '0.15.33', url: OFFER.downloadUrl },
    });
  });
});
