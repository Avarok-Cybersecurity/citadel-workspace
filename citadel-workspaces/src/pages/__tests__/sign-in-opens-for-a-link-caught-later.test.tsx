/**
 * The landing page's sign-in opens for a secure link caught AFTER the page opened -- one clicked
 * inside the app is routed there, not loaded -- and not only for one boot kept. It used to read
 * storage once, as it mounted, so a link caught a moment later opened nothing.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { browserSessionStorage } from '@/lib/chat/draft-handoff';
import { capturePendingRedirect, takePendingRedirect } from '@/lib/share/pending-redirect';
import { usePendingRedirectSignIn } from '../use-pending-redirect-sign-in';

const TOKEN: string = 'B'.repeat(43);
const keep = (token: string): void => { capturePendingRedirect(`?redirect=${token}&server=team.example.com`, browserSessionStorage(), (): void => {}); };

afterEach((): void => { takePendingRedirect(browserSessionStorage()); });

describe('the landing page with a link caught after it opened', () => {
  it('opens sign-in, with the link\'s server filled in', () => {
    const startLogin = vi.fn<() => void>();
    const fill = vi.fn<(address: string) => void>();
    renderHook(() => usePendingRedirectSignIn(startLogin, fill));
    expect(startLogin).not.toHaveBeenCalled();
    act((): void => keep(TOKEN));
    expect(fill).toHaveBeenCalledWith('team.example.com');
    expect(startLogin).toHaveBeenCalledTimes(1);
  });

  it('opens it once per link, not on every render', () => {
    const startLogin = vi.fn<() => void>();
    keep(TOKEN);
    const { rerender } = renderHook(() => usePendingRedirectSignIn(startLogin, (): void => {}));
    rerender();
    expect(startLogin).toHaveBeenCalledTimes(1);
    act((): void => keep('C'.repeat(43)));
    expect(startLogin).toHaveBeenCalledTimes(2);
  });

  it('control: with no link it does nothing', () => {
    const startLogin = vi.fn<() => void>();
    renderHook(() => usePendingRedirectSignIn(startLogin, (): void => {}));
    expect(startLogin).not.toHaveBeenCalled();
  });
});
