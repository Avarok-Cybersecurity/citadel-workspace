/** While a message is unsent, the update banner says so, names its chat to its own account, and a press opens it. */
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { ONE_UNSENT, SEVERAL_UNSENT } from '@/lib/chat/unsent-copy';
import { clearUnsentForTests, failUnsent, holdUnsent, releaseUnsent } from '@/lib/chat/unsent-messages';
import { instanceManager } from '@/lib/multi-instance/instance-manager';
import { tellUpdateProgress } from '@/lib/pwa/update-progress';
import { OpenAskedChat } from '../OpenAskedChat';
import '../UnsentNote';
import { UpdateOfferBanner } from '../UpdateOfferBanner';

const failedIn = (id: string, cid: bigint, conversationKey: string, chatName: string): void => {
  holdUnsent({ id, timestamp: 1, content: 'hello', messageType: 'text', reply_to: null, card: null, place: { cid, server: 's', conversationKey, chatName, path: `/messages?channel=${conversationKey}` } });
  failUnsent(id, 'refused');
};
const Where = (): JSX.Element => { const l: ReturnType<typeof useLocation> = useLocation(); return <output>{l.pathname + l.search}</output>; };
const banner = (): HTMLElement => screen.getByTestId('deploy-banner');

beforeEach((): void => {
  clearUnsentForTests();
  tellUpdateProgress({ kind: 'reset' });
  instanceManager.setCid(7n);
  render(<><UpdateOfferBanner page="stale" agent={null} onPress={(): void => undefined} /><MemoryRouter><OpenAskedChat /><Where /></MemoryRouter></>);
});
afterEach((): void => { cleanup(); clearUnsentForTests(); });

describe('the update banner with an unsent message', () => {
  it('stops saying messages are kept, on a phone as well, and says it again once it went', () => {
    act((): void => failedIn('a', 7n, '42', 'Bob'));
    expect(banner()).toHaveTextContent(ONE_UNSENT);
    expect(banner()).not.toHaveTextContent('unsent messages are kept');
    expect(screen.getByTestId('update-unsent').closest('.max-sm\\:hidden')).toBeNull();
    expect(screen.getByTestId('deploy-reload')).toBeEnabled();
    act((): void => releaseUnsent('a'));
    expect(banner()).toHaveTextContent('unsent messages are kept');
  });

  it('names each chat once and opens the one pressed', async () => {
    act((): void => { failedIn('a', 7n, '42', 'Bob'); failedIn('b', 7n, '42', 'Bob'); failedIn('c', 7n, '43', 'Carol'); });
    expect(banner()).toHaveTextContent(SEVERAL_UNSENT);
    expect(screen.getAllByTestId('update-unsent-chat').map((b: HTMLElement) => b.textContent)).toEqual(['Bob', 'Carol']);
    await userEvent.click(screen.getByRole('button', { name: 'Carol' }));
    expect(screen.getByText('/messages?channel=43')).toBeInTheDocument();
  });

  it('does not name another account\'s chat', () => {
    act((): void => failedIn('a', 8n, '42', 'Bob'));
    expect(banner()).toHaveTextContent(ONE_UNSENT);
    expect(banner()).not.toHaveTextContent('Bob');
  });

  it('names it once the tab changes to that account', () => {
    act((): void => failedIn('a', 8n, '42', 'Bob'));
    act((): void => instanceManager.setCid(8n));
    expect(banner()).toHaveTextContent('Bob');
  });

  it('does not promise to keep messages where the tab\'s storage refuses them', () => {
    cleanup();
    const refuse: MockInstance = vi.spyOn(Storage.prototype, 'setItem').mockImplementation((): void => { throw new DOMException('refused', 'QuotaExceededError'); });
    render(<UpdateOfferBanner page="stale" agent={null} onPress={(): void => undefined} />);
    refuse.mockRestore();
    expect(banner()).toHaveTextContent('You stay signed in.');
    expect(banner()).not.toHaveTextContent('unsent messages are kept');
  });

  it('says it in the pressed banner too', () => {
    act((): void => { failedIn('a', 7n, '42', 'Bob'); tellUpdateProgress({ kind: 'pressed' }); });
    expect(banner()).toHaveAttribute('data-open');
    expect(screen.getByTestId('update-unsent')).toHaveTextContent(ONE_UNSENT);
  });
});
