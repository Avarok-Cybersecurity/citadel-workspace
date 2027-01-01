/** What the two loaders tell a screen reader, and what their marks show, in each state. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { Conduit, LONG_MS, TAKING_LONG, type ConduitProps } from '../Conduit';
import { Trace } from '../Trace';

const BASE: ConduitProps = { place: 'panel', says: 'Signing in', words: 'drawn', detail: null, progress: 0.4, failed: false, actions: null, actionsWhenLong: null };
const mark = (): HTMLElement => document.querySelector('.conduit-mark') as HTMLElement;
const spoken = (): string[] => screen.getAllByRole('status').map((el: HTMLElement): string => el.textContent ?? '');
const pass = (ms: number): void => { act((): void => { vi.advanceTimersByTime(ms); }); };

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('Conduit', () => {
  it('names the step and how much is finished, and lights that much of the mark', () => {
    render(<Conduit {...BASE} />);
    const bar: HTMLElement = screen.getByRole('progressbar', { name: 'Signing in' });
    expect(bar).toHaveAttribute('aria-valuenow', '40');
    expect(mark().querySelectorAll('.core.lit')).toHaveLength(2);
    expect(mark()).toHaveAttribute('aria-hidden', 'true');
    expect(spoken()).toEqual(['Signing in']);
  });

  it('claims no measure where nothing is known', () => {
    render(<Conduit {...BASE} progress={null} />);
    expect(screen.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow');
    expect(mark().querySelectorAll('.lit')).toHaveLength(0);
  });

  it('says so once a step takes long, offers what helps then, and starts over with the next step', () => {
    const { rerender } = render(<Conduit {...BASE} actionsWhenLong={<button>Try again</button>} />);
    pass(LONG_MS - 1);
    expect(mark().dataset.state).toBe('run');
    expect(screen.queryByRole('button')).toBeNull();
    pass(1);
    expect(mark().dataset.state).toBe('long');
    expect(spoken()).toEqual(['Signing in', TAKING_LONG]);
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    rerender(<Conduit {...BASE} says="Opening your workspace" />);
    expect(mark().dataset.state).toBe('run');
    expect(spoken()).toEqual(['Opening your workspace']);
  });

  it('is no progress bar once it failed: it says what failed and what to do, and never turns slow', () => {
    render(<Conduit {...BASE} says="Could not sign in" detail="Check your connection, then try again." failed actions={<button>Try again</button>} />);
    pass(LONG_MS * 2);
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(mark().dataset.state).toBe('fail');
    expect(mark().querySelector('.broken')).not.toBeNull();
    expect(spoken()).toEqual(['Could not sign in', 'Check your connection, then try again.']);
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

describe('Trace', () => {
  it('is silent beside words, and says what it waits for where there are none', () => {
    const { rerender } = render(<Trace className="h-4 w-4" label={null} />);
    expect(screen.queryByRole('status')).toBeNull();
    rerender(<Trace className="h-4 w-4" label="Searching" />);
    expect(screen.getByRole('status')).toHaveTextContent('Searching');
  });
});
