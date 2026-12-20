/**
 * A window whose session ended under it says why, and keeps saying it until
 * the user dismisses the notice.
 *
 * The user is usually in the OTHER window when this happens. Sonner's 4 s
 * default only pauses while the document is hidden, and two windows side by
 * side are both visible, so the reason was gone before anyone looked at it.
 * The multi-window suite caught it intermittently: its check began about 4 s
 * after the sign-out.
 *
 * Sonner itself is replaced by a spy: it is the rendering boundary, and the
 * fact under test is what this app asks it to show.
 */
import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';

const sonner: { error: Mock; show: Mock; dismiss: Mock } = vi.hoisted(() => ({ error: vi.fn(), show: vi.fn(), dismiss: vi.fn() }));
vi.mock('sonner', () => ({ toast: Object.assign(sonner.show, { error: sonner.error, success: vi.fn(), dismiss: sonner.dismiss }) }));

import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { useLeaveEndedSession, type LeaveEndedSession } from '../use-leave-ended-session';
import { endedNotice } from '@/lib/sessions/leave-ended-session';

const wrapper = ({ children }: { children: ReactNode }): JSX.Element => (
  <MemoryRouter initialEntries={['/workspace']}><ConfirmDialogProvider>{children}</ConfirmDialogProvider></MemoryRouter>
);

describe('the reason a window was signed out', () => {
  beforeEach(() => { sonner.error.mockReset(); });

  it('stays until dismissed, under one id per reason', () => {
    const notice: ReturnType<typeof endedNotice> = endedNotice('alice was signed out in another window.');
    expect(notice.duration).toBe(Infinity);
    expect(notice.action.label).toBe('Dismiss');
    expect(notice.id).toBe(endedNotice('alice was signed out in another window.').id);
    expect(notice.id).not.toBe(endedNotice('bob was signed out in another window.').id);
  });

  it('is what the window shows when it leaves', async () => {
    const { result } = renderHook((): LeaveEndedSession => useLeaveEndedSession(), { wrapper });
    await act(async () => { await result.current('/', 'alice was signed out in another window.'); });
    expect(sonner.error).toHaveBeenCalledTimes(1);
    expect(sonner.error).toHaveBeenCalledWith('Signed out', expect.objectContaining({
      duration: Infinity,
      id: 'session-ended:alice was signed out in another window.',
    }));
  });
});
