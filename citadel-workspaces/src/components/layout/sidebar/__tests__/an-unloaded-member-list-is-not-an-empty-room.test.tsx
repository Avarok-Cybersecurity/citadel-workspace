/**
 * "We could not load the people here" and "nobody else is here" are different
 * sentences, and the sidebar said the second when it meant the first.
 *
 * `use-domain-members` clears its loading flag when the request to `listMembers`
 * fails, and again when nothing answers within `MEMBER_LOAD_TIMEOUT_MS`. Both
 * leave the list empty, and the section renders an empty list as:
 *
 *     Nobody else is here yet. Invite someone…
 *
 * a claim about the workspace, on the strength of a request that never arrived.
 * The hook's own note frames the timeout as a choice between an indefinite
 * spinner and that empty state. There is a third answer.
 */
import { describe, it, expect, vi, type Mock } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MembersEmptyState } from '../MembersEmptyState';

const noRetry = (): void => {};

describe('what the member list says with nobody to show', () => {
  it('does not claim the room is empty when the list could not be loaded', () => {
    const onRetry: Mock<() => void> = vi.fn<() => void>();
    render(<MembersEmptyState unavailable domainId="workspace-root" onRetry={onRetry} />);

    expect(screen.queryByText(/Nobody else is here yet/i)).toBeNull();
    expect(screen.getByText('The members list did not load.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('still says the room is empty when it genuinely is', () => {
    // The positive control. Without it, always rendering the failure line would
    // satisfy the test above — and somebody genuinely alone in a workspace
    // needs to be told how to invite people, not that something went wrong.
    render(<MembersEmptyState unavailable={false} domainId="workspace-root" onRetry={noRetry} />);

    expect(screen.getByText(/Nobody else is here yet/i)).toBeInTheDocument();
    expect(screen.queryByText(/did not load/i)).toBeNull();
  });

  it('says whose list it is, on both branches', () => {
    // member-list-loading.spec.ts decides REAL vs STALE FRAME from this
    // attribute. Without it the verdict degrades to "unknown" and the next
    // failure is back to inference. A distinct id per render, so a value
    // carried over from the first render cannot satisfy the second.
    const { unmount } = render(<MembersEmptyState unavailable={false} domainId="office-a" onRetry={noRetry} />);
    expect(screen.getByTestId('members-empty').getAttribute('data-domain-id')).toBe('office-a');
    unmount();

    render(<MembersEmptyState unavailable domainId="office-b" onRetry={noRetry} />);
    expect(screen.getByTestId('members-unavailable').getAttribute('data-domain-id')).toBe('office-b');
  });
});
