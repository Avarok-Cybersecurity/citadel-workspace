/**
 * The update banner (owner-approved 2026-12-14): idle, the 44px strip with its one action and no em
 * dash; pressed, it does not grey out but grows to 120px (a 150px sheet on a phone) into the
 * progress view, which takes no second press; failed, amber, with Try again, which goes on from the
 * step it stopped at. jsdom has no layout, so the heights are read as the classes that set them;
 * the screenshots and the polish harness measure them in a browser.
 *
 * Nothing mocked: the app's one update row (components/update) is drawn over a deploy notice whose
 * accept is recorded, and the progress store is told what the worker would say.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { UpdateSurfaceRow } from '@/components/update/UpdateSurfaceRow';
import { useUpdateSurface } from '@/components/update/use-update-surface';
import { clearDeployNoticeForTests, offerDeployNotice } from '@/lib/pwa/deploy-notice';
import { tellUpdateProgress, updateProgress, UPDATE_IDLE } from '@/lib/pwa/update-progress';

const banner = (): HTMLElement => screen.getByTestId('deploy-banner');

function Row(): JSX.Element | null {
  return <UpdateSurfaceRow surface={useUpdateSurface()} />;
}

describe('the update banner, for a newer page', () => {
  let accepted: string[];
  beforeEach(() => {
    updateProgress.set(UPDATE_IDLE);
    accepted = [];
    clearDeployNoticeForTests();
    offerDeployNotice({ reason: 'stale', accept: (): void => { accepted.push('accept'); } });
    render(<Row />);
  });
  afterEach(cleanup);

  it('idle, is the 44px strip saying what a reload keeps, with no em dash', () => {
    expect(banner()).not.toHaveAttribute('data-open');
    expect(banner().querySelector('.min-h-\\[44px\\]')).not.toBeNull();
    expect(banner().textContent).toContain('This tab is out of date. Reload to continue. You stay signed in and unsent messages are kept.');
    expect(banner().textContent).not.toMatch(/[—–]/);
    expect(screen.getByTestId('deploy-reload')).toHaveAccessibleName('Reload');
  });

  it('pressed, grows to 120px (150px on a phone) into the progress, and takes one press', async () => {
    const button: HTMLElement = screen.getByTestId('deploy-reload');
    await userEvent.click(button);
    button.click(); // the strip's button, pressed again before it goes: still one attempt
    expect(accepted).toEqual(['accept']);
    expect(banner()).toHaveAttribute('data-open');
    const open: Element | null = banner().querySelector('.update-open');
    expect(open?.className).toMatch(/(^| )h-\[120px\]( |$)/);
    expect(open?.className).toMatch(/max-sm:h-\[150px\]/);
    expect(screen.queryByTestId('deploy-reload')).toBeNull();
    expect(screen.getByTestId('deploy-progress-head')).toHaveTextContent('Downloading the update');
    expect(screen.getByRole('progressbar')).toHaveAttribute('data-indeterminate');
    expect(screen.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow');
    expect([...banner().querySelectorAll('[data-step]')].map((li: Element) => `${li.textContent}:${li.getAttribute('data-mark')}`))
      .toEqual(['Download:now', 'Install:todo', 'Apply:todo', 'Reload:todo']);
  });

  it('measured, the bar is the worker’s bytes', async () => {
    await userEvent.click(screen.getByTestId('deploy-reload'));
    act(() => tellUpdateProgress({ kind: 'bytes', received: 43, total: 100 }));
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '43');
    expect(screen.getByRole('progressbar')).not.toHaveAttribute('data-indeterminate');
  });

  it('failed, turns amber with Try again, which goes on from where it stopped', async () => {
    await userEvent.click(screen.getByTestId('deploy-reload'));
    act(() => tellUpdateProgress({ kind: 'step', step: 'install' }));
    act(() => tellUpdateProgress({ kind: 'failed' }));
    expect(banner()).toHaveAttribute('data-failed');
    expect(screen.getByTestId('deploy-progress-head')).toHaveTextContent('The update did not finish');
    expect(banner().textContent).toContain('Check your connection, then try again. Nothing was lost.');
    await userEvent.click(screen.getByTestId('deploy-try-again'));
    expect(accepted).toEqual(['accept', 'accept']);
    expect(banner()).not.toHaveAttribute('data-failed');
    expect(updateProgress.get()).toMatchObject({ kind: 'running', step: 'install' });
  });
});
