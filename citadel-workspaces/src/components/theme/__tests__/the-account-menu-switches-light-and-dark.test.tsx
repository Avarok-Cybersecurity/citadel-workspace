/**
 * The account menu has one row that switches between light and dark, named for what pressing it
 * does ("Switch to light" while it is dark). It is the same choice as Settings, Appearance: one
 * store (next-themes), so the two cannot disagree.
 *
 * Real: the row, the menu and the theme provider. Nothing is mocked.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider } from 'next-themes';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { ThemeToggleMenuItem } from '../ThemeToggleMenuItem';

function menu(start: 'light' | 'dark'): void {
  render(
    <ThemeProvider attribute="class" defaultTheme={start} enableSystem={false} storageKey="test:theme">
      <DropdownMenu><DropdownMenuTrigger>Account</DropdownMenuTrigger><DropdownMenuContent><ThemeToggleMenuItem /></DropdownMenuContent></DropdownMenu>
    </ThemeProvider>,
  );
}
const open = (): Promise<void> => userEvent.click(screen.getByRole('button', { name: 'Account' }));

afterEach((): void => { cleanup(); localStorage.clear(); document.documentElement.className = ''; });

describe('the account menu\'s light and dark row', () => {
  it('offers light while it is dark, and switches', async () => {
    menu('dark');
    await open();
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Switch to light' }));
    expect(document.documentElement.classList.contains('light')).toBe(true);
    await open();
    expect(await screen.findByRole('menuitem', { name: 'Switch to dark' })).toBeInTheDocument();
  });

  it('offers dark while it is light', async () => {
    menu('light');
    await open();
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Switch to dark' }));
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });
});
