/**
 * At phone width the agent-download suggestion leaves the top bar (no room there) for the first
 * row of the navigation drawer, beside a close button; at desktop width the top bar keeps it and
 * the drawer row does not exist. The real SidebarProvider, chip and router, at both widths.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SidebarProvider, useSidebar } from '@/components/ui/sidebar';
import { TopBarAgentDownloadChip } from '@/components/agent-setup/TopBarAgentDownloadChip';
import { agentMode } from '@/lib/mobile-onboarding/agent-mode';
import { MobileDrawerHeader } from '../MobileDrawerHeader';

function Drawer(): JSX.Element {
  const { openMobile, setOpenMobile } = useSidebar();
  return (
    <>
      <output data-testid="drawer">{openMobile ? 'open' : 'closed'}</output>
      <button type="button" onClick={(): void => setOpenMobile(true)}>open drawer</button>
    </>
  );
}

function renderAt(width: number): void {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  render(
    <MemoryRouter>
      <SidebarProvider>
        <header data-testid="top-bar"><TopBarAgentDownloadChip /></header>
        <nav data-testid="drawer-content"><MobileDrawerHeader /></nav>
        <Drawer />
      </SidebarProvider>
    </MemoryRouter>,
  );
}

const WIDTH: number = window.innerWidth;
beforeEach((): void => { agentMode.set('worker'); });
afterEach((): void => { Object.defineProperty(window, 'innerWidth', { configurable: true, value: WIDTH }); agentMode.set('undecided'); });

describe('the download suggestion on a phone', () => {
  it('is a row at the top of the drawer, not a chip in the top bar, and the drawer closes from a visible button', async () => {
    renderAt(390);
    const chip: HTMLElement = await screen.findByTestId('agent-download-chip');
    expect(screen.getByTestId('drawer-content')).toContainElement(chip);
    expect(screen.getByTestId('top-bar')).toBeEmptyDOMElement();
    expect(chip).toHaveAttribute('data-audience');
    await act(async (): Promise<void> => { fireEvent.click(screen.getByText('open drawer')); });
    expect(screen.getByTestId('drawer')).toHaveTextContent('open');
    await act(async (): Promise<void> => { fireEvent.click(screen.getByRole('button', { name: 'Close the menu and show the page' })); });
    expect(screen.getByTestId('drawer')).toHaveTextContent('closed');
  });

  it('stays in the top bar at desktop width, with no drawer row', async () => {
    renderAt(1280);
    const chip: HTMLElement = await screen.findByTestId('agent-download-chip');
    expect(screen.getByTestId('top-bar')).toContainElement(chip);
    expect(chip).toHaveAttribute('data-audience', 'this-device');
    expect(screen.queryByTestId('mobile-drawer-header')).toBeNull();
  });
});
