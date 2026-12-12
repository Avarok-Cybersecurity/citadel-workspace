/**
 * The store page's front: Featured first (a Citadel app, the apps used most here, the categories),
 * a category or a search taking you to Browse already narrowed, and a space's "+" or a chat opening
 * on Browse. Real: AppStore over the contract fake of the kernel.
 */
import { describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { AppListing } from 'citadel-workspace-client-ts';
import { listingOf, installOf } from '@/test/app-manifests';
import { catalogueText, harness, openStore, viewerHolding } from '../../marketplace/__tests__/marketplace-harness';

const POLL: AppListing = listingOf({ id: 'dev.poll', name: 'Quick Poll', summary: 'Vote in a chat', categories: ['communication'] });
const LANES: AppListing = listingOf({ id: 'dev.lanes', name: 'Lanes', summary: 'Cards in lanes', categories: ['planning'] });
const shownIds = (within_: HTMLElement): string[] => within(within_).queryAllByTestId('apps-listing-card').map((c: HTMLElement): string => c.dataset.appId ?? '');
const active = (testId: string): string | null => screen.getByTestId(testId).getAttribute('data-state');

describe('the store page', () => {
  it('opens on Featured, with the apps used most here first', async () => {
    openStore(harness({ installs: [installOf('dev.poll', 'Workspace')] }, catalogueText([LANES, POLL])), viewerHolding(new Set()));
    expect(active('apps-tab-featured')).toBe('active');
    await waitFor(() => expect(shownIds(screen.getByTestId('store-featured'))).toEqual(['dev.poll', 'dev.lanes']));
    expect(screen.getAllByTestId('store-category')).toHaveLength(10);
  });

  it('a category on Featured opens Browse narrowed to it, and choosing it again clears it', async () => {
    openStore(harness({}, catalogueText([LANES, POLL])), viewerHolding(new Set()));
    await screen.findByTestId('store-featured');
    const planning = (): HTMLElement => screen.getAllByTestId('store-category').find((c: HTMLElement) => c.dataset.category === 'planning') as HTMLElement;
    fireEvent.click(planning());
    expect(active('apps-tab-browse')).toBe('active');
    await waitFor(() => expect(shownIds(screen.getByTestId('apps-browse'))).toEqual(['dev.lanes']));
    expect(planning().getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(planning());
    expect(shownIds(screen.getByTestId('apps-browse'))).toEqual(['dev.lanes', 'dev.poll']);
  });

  it('typing a search moves to Browse; control: an empty search stays where it is', async () => {
    openStore(harness({}, catalogueText([LANES, POLL])), viewerHolding(new Set()));
    await screen.findByTestId('store-featured');
    fireEvent.change(screen.getByTestId('apps-search'), { target: { value: '' } });
    expect(active('apps-tab-featured')).toBe('active');
    fireEvent.change(screen.getByTestId('apps-search'), { target: { value: 'vote' } });
    expect(active('apps-tab-browse')).toBe('active');
    await waitFor(() => expect(shownIds(screen.getByTestId('apps-browse'))).toEqual(['dev.poll']));
  });

  it('opened from a chat, it starts on Browse', async () => {
    openStore(harness({}, catalogueText([POLL])), viewerHolding(new Set(), { chat: { kind: 'peer_chat', peer: 'bob' } }), { kind: 'chat', chat: { kind: 'peer_chat', peer: 'bob' } });
    expect(active('apps-tab-browse')).toBe('active');
    await waitFor(() => expect(shownIds(screen.getByTestId('apps-browse'))).toEqual(['dev.poll']));
  });
});
