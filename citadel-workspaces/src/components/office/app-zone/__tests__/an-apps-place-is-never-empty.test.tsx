/** Until an app has drawn, its place shows the loader; when that takes long, "Try again"; nothing once it has drawn. */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { LONG_MS } from '@/components/loading/Conduit';
import { AppStarting, FIRST_FRAME_MS, type HostShows } from '../app-loading';

const pass = (ms: number): void => { act((): void => { vi.advanceTimersByTime(ms); }); };
const skeleton = (): HTMLElement | null => screen.queryByTestId('app-page-skeleton');

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('an app that is starting', () => {
  it('has its loader at once, and "Try again" only once it takes long', () => {
    const retry: Mock<() => void> = vi.fn<() => void>();
    render(<AppStarting name="Kanban" shows={{ state: 'starting', drawn: false }} covered={false} onRetry={retry} />);
    expect(skeleton()).not.toBeNull();
    pass(LONG_MS - 1);
    expect(screen.queryByTestId('app-loading-retry')).toBeNull();
    pass(1);
    expect(skeleton()?.textContent).toContain('Taking longer than usual.');
    fireEvent.click(screen.getByTestId('app-loading-retry'));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('keeps it until the first frame, not only until it runs', () => {
    const at = (shows: HostShows): JSX.Element => <AppStarting name="Kanban" shows={shows} covered={false} onRetry={(): void => undefined} />;
    const { rerender } = render(at({ state: 'starting', drawn: false }));
    rerender(at({ state: 'running', drawn: false }));
    expect(skeleton(), 'running, nothing drawn').not.toBeNull();
    rerender(at({ state: 'running', drawn: true }));
    expect(skeleton()).toBeNull();
    rerender(at({ state: 'running', drawn: false }));
    pass(FIRST_FRAME_MS);
    expect(skeleton(), 'an app that draws nothing is not hidden for ever').toBeNull();
  });

  it('gives way to what the app shows of its own', () => {
    render(<AppStarting name="Kanban" shows={{ state: 'running', drawn: false }} covered onRetry={(): void => undefined} />);
    expect(skeleton()).toBeNull();
  });
});
