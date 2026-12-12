/**
 * Where an app appears, from its page to its install, against the kernel fake: the page says what
 * the signed manifest declares; consent offers a switch for each declared surface drawn where it
 * is being installed, all on; turning one off sends only the rest, and the last one on cannot be
 * turned off. With every switch left on, the request carries no choice at all.
 */
import { describe, expect, it } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import type { AppListing, AppsRequest } from 'citadel-workspace-client-ts';
import { catalogueText, harness, openStore, viewerHolding, type Harness, toBrowse } from './marketplace-harness';
import { cap, listingOf } from '@/test/app-manifests';
import { CONSENT_VISIBLE_MS } from '@/lib/citadel-apps/consent-gate';

const POLL: AppListing = listingOf({
  id: 'com.acme.poll', name: 'Poll', capabilities: [cap('canvas')], scopes: ['self', 'node'],
  surfaces: ['node_tab', 'node_page', 'side_panel', 'top_bar'],
}, 'workspace');
const MAY: ReadonlySet<string> = new Set(['AppInstall']);

async function toConsent(h: Harness): Promise<void> {
  openStore(h, viewerHolding(MAY));
  toBrowse();
  fireEvent.click(await screen.findByTestId('apps-listing-card'));
  expect(screen.getByTestId('apps-detail-surfaces').textContent).toBe('Appears as: a tab, a whole page, a side panel, a button in the top bar');
  fireEvent.click(screen.getByTestId('apps-detail-install'));
  fireEvent.click(screen.getByTestId('apps-scope-self'));
  fireEvent.click(screen.getByTestId('apps-scope-continue'));
  await screen.findByTestId('apps-consent');
}

function pressInstall(h: Harness): void {
  fireEvent.pointerMove(window);
  act(() => { h.clock.advance(CONSENT_VISIBLE_MS); });
  fireEvent.click(screen.getByTestId('apps-consent-install'));
}

const sent = (h: Harness): Extract<AppsRequest, { Install: unknown }>['Install'] | undefined => {
  const r: AppsRequest | undefined = h.kernel.requests.find((q: AppsRequest) => typeof q === 'object' && 'Install' in q);
  return r !== undefined && typeof r === 'object' && 'Install' in r ? r.Install : undefined;
};
const switchOf = (surface: string): HTMLButtonElement => screen.getByTestId(`apps-surface-${surface}`) as HTMLButtonElement;

describe('where the app appears', () => {
  it('offers only the surfaces drawn where it is installed, all on, and sends no choice when they stay on', async () => {
    const h: Harness = harness({ visible: [POLL], permissions: new Set(MAY) }, catalogueText([]));
    await toConsent(h);
    // Just for me is the Scratchpad: a whole page is a space's, so it is not offered there.
    expect([...screen.getByTestId('apps-consent-surfaces').querySelectorAll('[role="switch"]')].map((e) => e.getAttribute('data-testid')))
      .toEqual(['apps-surface-node_tab', 'apps-surface-side_panel', 'apps-surface-top_bar']);
    expect(['node_tab', 'side_panel', 'top_bar'].map((s) => switchOf(s).getAttribute('aria-checked'))).toEqual(['true', 'true', 'true']);
    pressInstall(h);
    await waitFor(() => expect(sent(h)).toBeDefined());
    expect(sent(h)).not.toHaveProperty('surfaces');
  });

  it('sends only what is left on, and the last one on cannot be turned off', async () => {
    const h: Harness = harness({ visible: [POLL], permissions: new Set(MAY) }, catalogueText([]));
    await toConsent(h);
    fireEvent.click(switchOf('side_panel'));
    fireEvent.click(switchOf('top_bar'));
    expect(switchOf('node_tab').disabled).toBe(true);
    pressInstall(h);
    await waitFor(() => expect(sent(h)?.surfaces).toEqual(['node_tab', 'node_page']));
    await screen.findByTestId('apps-install-done');
  });
});
