/**
 * The sidebar reads Home, Apps, Spaces, Members, Conversations, Files (owner, 2026-12-14). Files and the
 * recent files under it had been the third row, above the spaces.
 *
 * Stubbed: the spaces and the members sections, which reach the workspace server and the agent; what is
 * under test is where the nav puts them. Their real order on screen is measured in the real shell by
 * scripts/lib/polish-harness/checks-space-chat.mjs. Home and Apps are the real PlacesSection.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { ReactNode } from 'react';

vi.mock('@/components/shared/confirm-dialog', () => ({ useConfirm: () => async (): Promise<boolean> => true }));
vi.mock('@/components/ui/sidebar', () => {
  type Props = { children?: ReactNode; 'data-testid'?: string };
  const Pass = ({ children, ...rest }: Props): JSX.Element => <div data-testid={rest['data-testid']}>{children}</div>;
  const Button = ({ children, onClick, ...rest }: Props & { onClick?: () => void }): JSX.Element =>
    <button onClick={onClick} data-testid={rest['data-testid']}>{children}</button>;
  return { SidebarGroup: Pass, SidebarGroupContent: Pass, SidebarGroupLabel: Pass, SidebarMenu: Pass, SidebarMenuItem: Pass, SidebarMenuButton: Button };
});
vi.mock('../HierarchySidebar', () => ({ HierarchySidebar: (): JSX.Element => <section data-testid="spaces">Spaces</section> }));
vi.mock('../MembersSection', () => ({
  MembersSection: (): JSX.Element => <><section data-testid="members">Members</section><section data-testid="conversations">Conversations</section></>,
}));
vi.mock('../FilesSection', () => ({ FilesSection: (): JSX.Element => <section data-testid="files-section">Files</section> }));

const { WorkspaceNav } = await import('../WorkspaceNav');
const { PlacesSection } = await import('../PlacesSection');
const { AppStoreHost } = await import('@/components/citadel-apps/store/AppStoreHost');

function Where(): JSX.Element {
  const { pathname, search } = useLocation();
  return <output data-testid="where">{pathname}{search}</output>;
}

describe('the sidebar', () => {
  it('reads Home, Apps, Spaces, Members, Conversations, Files', () => {
    render(<MemoryRouter><WorkspaceNav /></MemoryRouter>);
    const nav: HTMLElement = screen.getByRole('navigation', { name: 'Workspace navigation' });
    const order: string[] = Array.from(nav.querySelectorAll('button, section')).map((n: Element): string => n.textContent ?? '');
    expect(order).toEqual(['Home', 'Apps', 'Spaces', 'Members', 'Conversations', 'Files']);
  });

  it('starts with Home and Apps only: no heading, and Files is not among them', () => {
    render(<MemoryRouter><PlacesSection /></MemoryRouter>);
    expect(Array.from(screen.getByTestId('places-section').querySelectorAll('button')).map((b: Element): string => b.textContent ?? '')).toEqual(['Home', 'Apps']);
  });

  it('Apps opens the App Store page in place of the space (control: before the click, the space is on screen)', async () => {
    render(<MemoryRouter initialEntries={['/workspace?nodeId=space-1']}><PlacesSection /><AppStoreHost /><Where /></MemoryRouter>);
    expect(screen.getByTestId('where')).toHaveTextContent('/workspace?nodeId=space-1');
    await userEvent.click(screen.getByTestId('sidebar-apps'));
    // Guarded navigation lands after the event that asked for it (mayLeaveEditor awaits first): #542.
    await waitFor((): void => { expect(screen.getByTestId('where')).toHaveTextContent(/^\/workspace\?section=apps$/); });
  });

  it('Home opens the workspace itself', async () => {
    render(<MemoryRouter initialEntries={['/workspace?nodeId=space-1']}><PlacesSection /><Where /></MemoryRouter>);
    await userEvent.click(screen.getByTestId('sidebar-home'));
    await waitFor((): void => { expect(screen.getByTestId('where')).toHaveTextContent(/^\/workspace(\?nodeId=workspace-root)?$/); });
  });
});
