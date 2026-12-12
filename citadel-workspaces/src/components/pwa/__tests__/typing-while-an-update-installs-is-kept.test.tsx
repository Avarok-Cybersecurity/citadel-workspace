/**
 * A new build appears while someone is typing. They press Reload, the new worker is still
 * installing, and they go on typing: the reload comes when it is ready, and everything typed up
 * to that moment must be back in the box afterwards, not only what was there at the press.
 *
 * The composer, the banner, the notice and the draft store are the app's own. Doubled: the browser's
 * worker container and `location.reload`, neither of which jsdom has (scripts/check-pwa-update-
 * while-installing.mjs runs the same reload against the real worker, in Chromium and WebKit), and
 * the chat's transport.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DeployBanner, useDeployNotice } from '../DeployBanner';
import { useP2PCompose } from '@/components/p2p/hooks/useP2PCompose';
import { peerTransportFor } from '@/components/p2p/__tests__/doubles/peer-transport';
import { browserSessionStorage, restoreHandedOffDrafts } from '@/lib/chat/draft-handoff';
import { clearAllDraftsForTests } from '@/lib/chat/draft-store';
import type { ChatTransport } from '@/lib/chat/transport/chat-transport';
import type { DeployNotice } from '@/lib/pwa/deploy-notice';
import { offerStaleNotice } from '@/lib/pwa/watch-tab-staleness';
import { fakeContainer, type FakeContainer } from '@/lib/pwa/__tests__/fake-worker-container';

const transport: ChatTransport = peerTransportFor({ cid: 42n, name: 'Bob' }, null);

function Chat(): JSX.Element {
  const notice: DeployNotice | null = useDeployNotice();
  const { inputMessage, setInputMessage } = useP2PCompose({ transport, messages: [], editMessage: vi.fn(), createDocument: vi.fn() });
  return (
    <>
      {notice !== null && <DeployBanner notice={notice} />}
      <textarea aria-label="Message" value={inputMessage} onChange={(e: React.ChangeEvent<HTMLTextAreaElement>): void => setInputMessage(e.target.value)} />
    </>
  );
}

const box = (): HTMLTextAreaElement => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message' });

describe('typing while an update installs', () => {
  const real: Location = window.location;
  let workers: FakeContainer;
  let reloads: number;

  beforeEach(() => {
    clearAllDraftsForTests();
    window.sessionStorage.clear();
    reloads = 0;
    workers = fakeContainer();
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: workers.container });
    Object.defineProperty(window, 'location', { configurable: true, value: { ...real, reload: (): void => { reloads += 1; } } });
  });
  afterEach(() => {
    Reflect.deleteProperty(navigator, 'serviceWorker');
    Object.defineProperty(window, 'location', { configurable: true, value: real });
  });

  it('keeps what was typed before and after Reload was pressed', async () => {
    render(<Chat />);
    await userEvent.type(box(), 'Half a ');
    workers.deployNewBuild();
    act(() => offerStaleNotice());
    expect(box()).toHaveValue('Half a '); // the banner arriving touches nothing

    await userEvent.click(screen.getByTestId('deploy-reload'));
    await waitFor(() => expect(workers.registration.installing).not.toBeNull());
    await userEvent.type(box(), 'message');
    expect(reloads).toBe(0);

    workers.finishInstall();
    await waitFor(() => expect(reloads).toBe(1));

    // The page the reload loads: nothing in memory, then what main.tsx does before it renders.
    cleanup();
    clearAllDraftsForTests();
    restoreHandedOffDrafts(browserSessionStorage());
    render(<Chat />);
    expect(box()).toHaveValue('Half a message');
  });
});
