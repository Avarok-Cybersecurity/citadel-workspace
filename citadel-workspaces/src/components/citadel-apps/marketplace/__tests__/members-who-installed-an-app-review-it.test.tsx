/**
 * Reviews on an app's page, through the store against the kernel fake: only a member an install
 * of the app reaches may rate it; what is shown after posting or removing is the server's list
 * and rating; the author or an apps manager may remove a review, a manager only after asking;
 * the text is counted as the server counts it; and the cards carry the workspace's rating.
 */
import { describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { AppInstall, AppListing, AppReview } from 'citadel-workspace-client-ts';
import { catalogueText, harness, openStore, toBrowse, viewerHolding, type Harness } from './marketplace-harness';
import { cap, listingOf } from '@/test/app-manifests';
import { installOf } from '@/test/app-install-fixture';

const POLL: AppListing = listingOf({ id: 'com.acme.poll', name: 'Poll', capabilities: [cap('canvas')], scopes: ['self'] }, 'workspace');
const INSTALLED: { installs: AppInstall[] } = { installs: [installOf('com.acme.poll', { SelfOnly: 'alice' })] };
const bobSaid: AppReview = { app_id: 'com.acme.poll', author: 'bob', stars: 2, text: 'Slow <b>to</b> load', at_ms: 1n };

async function toPage(h: Harness, held: ReadonlySet<string> = new Set(['AppInstall'])): Promise<void> {
  openStore(h, viewerHolding(held));
  toBrowse();
  fireEvent.click(await screen.findByTestId('apps-listing-card'));
  await screen.findByTestId('apps-reviews-rating');
}

function rate(stars: number, text: string): void {
  fireEvent.click(screen.getByTestId(`apps-review-star-${stars}`));
  fireEvent.change(screen.getByTestId('apps-review-text'), { target: { value: text } });
  fireEvent.click(screen.getByTestId('apps-review-post'));
}

describe('reviews from this workspace', () => {
  it('a member it has not reached reads the reviews but is not offered a rating', async () => {
    const h: Harness = harness({ visible: [POLL] }, catalogueText([]));
    h.kernel.reviews.byApp.set('com.acme.poll', [bobSaid]);
    await toPage(h);
    expect(screen.getByTestId('apps-reviews-rating').textContent).toBe('2.0 out of 5 · 1 rating');
    expect(screen.queryByTestId('apps-review-form')).toBeNull();
    expect(screen.getByTestId('apps-reviews-why-not')).toBeTruthy();
    // The publisher's words are never markup: the tags are text.
    expect(within(screen.getByTestId('apps-review-list')).getByText('Slow <b>to</b> load')).toBeTruthy();
    expect(screen.queryByTestId('apps-review-remove')).toBeNull();
  });

  it('a member it reaches rates it, and the page then shows the server’s list and rating', async () => {
    const h: Harness = harness({ visible: [POLL], ...INSTALLED }, catalogueText([]));
    h.kernel.reviews.byApp.set('com.acme.poll', [bobSaid]);
    await toPage(h);
    expect(screen.getByTestId('apps-review-post').textContent).toBe('Post review');
    rate(5, '  Quick to set up  ');
    await waitFor(() => expect(screen.getByTestId('apps-reviews-rating').textContent).toBe('3.5 out of 5 · 2 ratings'));
    const mine: HTMLElement = screen.getAllByTestId('apps-review')[0];
    expect(mine.getAttribute('data-author')).toBe('alice');
    expect(within(mine).getByRole('img').getAttribute('aria-label')).toBe('5 stars out of 5');
    expect(within(mine).getByText('Quick to set up')).toBeTruthy();
    expect(screen.getByTestId('apps-review-post').textContent).toBe('Update review');
  });

  it('a change too soon after the last is refused, and says to wait', async () => {
    const h: Harness = harness({ visible: [POLL], ...INSTALLED }, catalogueText([]));
    await toPage(h);
    rate(4, 'Good');
    await waitFor(() => expect(screen.getByTestId('apps-review-post').textContent).toBe('Update review'));
    rate(3, 'Fine');
    const notice: HTMLElement = await screen.findByTestId('apps-reviews-refused');
    expect(notice.textContent).toContain('You changed your review a moment ago. Wait half a minute and try again.');
    expect(screen.getByTestId('apps-reviews-rating').textContent).toBe('4.0 out of 5 · 1 rating');
    expect((screen.getByTestId('apps-review-text') as HTMLTextAreaElement).value).toBe('Fine');
  });

  it('a review that was not saved can be sent again from its notice', async () => {
    const h: Harness = harness({ visible: [POLL], ...INSTALLED }, catalogueText([]));
    await toPage(h);
    h.kernel.scripted.push({ Refused: 'Policy' });
    rate(4, 'Good');
    const notice: HTMLElement = await screen.findByTestId('apps-reviews-refused');
    expect(notice.textContent).toContain('It was not saved.');
    fireEvent.click(within(notice).getByRole('button', { name: /try again/i }));
    await waitFor(() => expect(screen.getByTestId('apps-reviews-rating').textContent).toBe('4.0 out of 5 · 1 rating'));
    expect(screen.queryByTestId('apps-reviews-refused')).toBeNull();
  });

  it('counts the text as the server does, and will not post one too long', async () => {
    const h: Harness = harness({ visible: [POLL], ...INSTALLED }, catalogueText([]));
    await toPage(h);
    expect((screen.getByTestId('apps-review-post') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('apps-review-star-3'));
    fireEvent.change(screen.getByTestId('apps-review-text'), { target: { value: ` ${'😀'.repeat(1000)} ` } });
    expect(screen.getByTestId('apps-review-count').textContent).toBe('1000 of 1000 characters');
    expect((screen.getByTestId('apps-review-post') as HTMLButtonElement).disabled).toBe(false);
    fireEvent.change(screen.getByTestId('apps-review-text'), { target: { value: 'x'.repeat(1001) } });
    expect(screen.getByTestId('apps-review-count').textContent).toBe('1 characters too long');
    expect((screen.getByTestId('apps-review-post') as HTMLButtonElement).disabled).toBe(true);
  });

  it('its author removes their own review', async () => {
    const h: Harness = harness({ visible: [POLL], ...INSTALLED }, catalogueText([]));
    h.kernel.reviews.byApp.set('com.acme.poll', [{ ...bobSaid, author: 'alice' }]);
    await toPage(h);
    fireEvent.click(screen.getByTestId('apps-review-remove'));
    await waitFor(() => expect(screen.getByTestId('apps-reviews-rating').textContent).toBe('No ratings in this workspace yet'));
    expect(screen.queryByTestId('apps-review')).toBeNull();
  });

  it('an apps manager removes another member’s review only after saying so', async () => {
    const h: Harness = harness({ visible: [POLL], permissions: new Set(['AppInstall', 'AppManage']) }, catalogueText([]));
    h.kernel.reviews.byApp.set('com.acme.poll', [bobSaid]);
    await toPage(h, new Set(['AppInstall', 'AppManage']));
    fireEvent.click(screen.getByTestId('apps-review-remove'));
    expect(h.kernel.requests.some((r) => typeof r === 'object' && 'RemoveReview' in r)).toBe(false);
    expect(screen.getByTestId('apps-review-remove-confirm').textContent).toContain('Remove bob’s review for everyone?');
    fireEvent.click(screen.getByTestId('apps-review-remove-yes'));
    await waitFor(() => expect(screen.queryByTestId('apps-review')).toBeNull());
  });

  it('a card carries the workspace’s rating', async () => {
    const h: Harness = harness({ visible: [POLL] }, catalogueText([]));
    h.kernel.reviews.byApp.set('com.acme.poll', [bobSaid, { ...bobSaid, author: 'carol', stars: 5 }]);
    openStore(h, viewerHolding(new Set(['AppInstall'])));
    toBrowse();
    const badge: HTMLElement = await screen.findByTestId('apps-listing-rating');
    expect(badge.textContent).toBe('★ 3.5 (2)');
    expect(badge.getAttribute('aria-label')).toBe('3.5 out of 5 · 2 ratings');
  });

  it('a card nobody here has rated carries no rating', async () => {
    const h: Harness = harness({ visible: [POLL] }, catalogueText([]));
    openStore(h, viewerHolding(new Set(['AppInstall'])));
    toBrowse();
    await screen.findByTestId('apps-listing-card');
    await waitFor(() => expect(h.kernel.requests).toContain('ListRatings'));
    expect(screen.queryByTestId('apps-listing-rating')).toBeNull();
  });
});
