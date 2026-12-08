/**
 * Under "Automatically install updates while you are away": when a downloaded update is held back,
 * the reason is said there (idle-install.ts `heldBack`, set by use-idle-install.ts).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { AutoUpdateToggle } from '../AutoUpdateToggle';
import { installHeldBack } from '@/lib/agent-update/update-state';

const WHY: string = 'Version 1.4.0 will install once you are away: a file is being uploaded or downloaded.';

afterEach(() => { installHeldBack.set(null); });

describe('the reason an update waits', () => {
  it('is shown under the setting while it is on, and goes once nothing waits', () => {
    installHeldBack.set(WHY);
    render(<AutoUpdateToggle checked onChange={(): void => undefined} description="d" />);
    expect(screen.getByTestId('agent-auto-install-held')).toHaveTextContent(WHY);
    act(() => { installHeldBack.set(null); });
    expect(screen.queryByTestId('agent-auto-install-held')).toBeNull();
  });

  it('is not shown with the setting off, when nothing installs by itself', () => {
    installHeldBack.set(WHY);
    render(<AutoUpdateToggle checked={false} onChange={(): void => undefined} description="d" />);
    expect(screen.queryByTestId('agent-auto-install-held')).toBeNull();
  });
});
