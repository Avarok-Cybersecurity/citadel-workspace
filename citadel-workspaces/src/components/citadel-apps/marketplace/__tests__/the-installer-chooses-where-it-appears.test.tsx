/**
 * Where an app appears, from its page to its install, against the kernel fake: the page says what
 * the signed manifest declares; consent offers a switch only for a surface whose host honours it
 * (the tab, in this build) and only where something else would still show; turning it off sends
 * only the rest, and with every switch left on the request carries no choice at all.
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
const MAY: ReadonlySet<string> = new Set(['AppInstall', 'AppInstallScoped']);
const TAB_ONLY: AppListing = listingOf({ id: 'com.acme.poll', name: 'Poll', capabilities: [cap('canvas')], scopes: ['self', 'node'], surfaces: ['node_tab', 'node_page'] }, 'workspace');

async function toConsent(h: Harness, where: 'self' | 'node' = 'node', says: string = 'Appears as: a tab, a whole page, a side panel, a button in the top bar'): Promise<void> {
  openStore(h, viewerHolding(MAY));
  toBrowse();
  fireEvent.click(await screen.findByTestId('apps-listing-card'));
  expect(screen.getByTestId('apps-detail-surfaces').textContent).toBe(says);
  fireEvent.click(screen.getByTestId('apps-detail-install'));
  if (where === 'node') fireEvent.click(screen.getByTestId('apps-scope-wider'));
  fireEvent.click(screen.getByTestId(`apps-scope-${where}`));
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
  it('offers the tab alone as a switch, on, and sends no choice when it stays on', async () => {
    const h: Harness = harness({ visible: [POLL], permissions: new Set(MAY) }, catalogueText([]));
    await toConsent(h);
    // The side panel and the top bar have no host in this build, so no switch would change anything.
    expect([...screen.getByTestId('apps-consent-surfaces').querySelectorAll('[role="switch"]')].map((e) => e.getAttribute('data-testid'))).toEqual(['apps-surface-node_tab']);
    expect(switchOf('node_tab').getAttribute('aria-checked')).toBe('true');
    pressInstall(h);
    await waitFor(() => expect(sent(h)).toBeDefined());
    expect(sent(h)).not.toHaveProperty('surfaces');
  });

  it('turning the tab off sends only the rest', async () => {
    const h: Harness = harness({ visible: [POLL], permissions: new Set(MAY) }, catalogueText([]));
    await toConsent(h);
    fireEvent.click(switchOf('node_tab'));
    pressInstall(h);
    await waitFor(() => expect(sent(h)?.surfaces).toEqual(['node_page', 'side_panel', 'top_bar']));
    await screen.findByTestId('apps-install-done');
  });

  it('shows no switch where the tab is all it would be: just for me, a whole page is not drawn', async () => {
    const h: Harness = harness({ visible: [TAB_ONLY], permissions: new Set(MAY) }, catalogueText([]));
    await toConsent(h, 'self', 'Appears as: a tab, a whole page');
    expect(screen.queryByTestId('apps-consent-surfaces')).toBeNull();
  });
});
