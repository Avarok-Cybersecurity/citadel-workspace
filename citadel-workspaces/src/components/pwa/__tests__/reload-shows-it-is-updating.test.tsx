/**
 * The deploy banner's Reload can take a while: it waits for the new build to finish installing
 * before reloading into it (lib/pwa/apply-waiting-update.ts). A button that gives no sign of
 * that invites a second press, which used to start a second attempt. Pressed, it says it is
 * updating, is busy, and cannot be pressed again.
 *
 * Nothing mocked: the banner is rendered with a notice whose accept is recorded.
 */
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DeployBanner } from '../DeployBanner';

describe('DeployBanner', () => {
  it('says it is updating, is busy, and takes one press', async () => {
    const accepted: string[] = [];
    render(<DeployBanner notice={{ reason: 'stale', accept: (): void => { accepted.push('accept'); } }} />);
    const button: HTMLElement = screen.getByTestId('deploy-reload');
    expect(button).toHaveAccessibleName('Reload');
    expect(button).not.toHaveAttribute('aria-busy', 'true');

    await userEvent.click(button);

    expect(button).toHaveAccessibleName('Updating…');
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');

    await userEvent.click(button);
    button.click(); // past pointer-events: a disabled button's handler still must not run twice
    expect(accepted).toEqual(['accept']);
  });
});
