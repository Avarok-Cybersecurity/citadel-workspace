/**
 * Settings is one page: a list in two groups beside the open section. Every row is a link with the
 * section's whole name ("Notifications", not "Notify"), the workspace's group is named after the
 * workspace and shown only to someone who may change it, and each section has an address.
 *
 * MOCKS, and why: the sections' own controls, which ask the agent and the workspace server; each
 * has a suite of its own. The page, its list and the rules for who sees what are production code.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import { sectionFromParam, type SettingsStanding } from '@/lib/settings/sections';

vi.mock('../section-panels', () => ({
  SectionPanel: ({ section }: { section: string }): JSX.Element => <div data-testid="panel">{section}</div>,
  sectionSummary: (id: string, workspace: string): string => `About ${id} in ${workspace}`,
}));

const { SettingsPage } = await import('../SettingsPage');

const OWNER: SettingsStanding = { signedIn: true, isAdmin: true, canEditWorkspace: true, managesNetwork: true, offersBilling: true, adminAnswered: true, agentHasVpn: false };
const MEMBER: SettingsStanding = { signedIn: true, isAdmin: false, canEditWorkspace: false, managesNetwork: false, offersBilling: false, adminAnswered: true, agentHasVpn: false };

function Page({ standing }: { standing: SettingsStanding }): JSX.Element {
  const { section } = useParams<{ section: string }>();
  return <SettingsPage section={sectionFromParam(section)} standing={standing} workspaceName="Tidewater Labs" />;
}
function open(at: string, standing: SettingsStanding): void {
  render(
    <MemoryRouter initialEntries={[at]}>
      <Routes><Route path="/settings" element={<Page standing={standing} />} /><Route path="/settings/:section" element={<Page standing={standing} />} /></Routes>
    </MemoryRouter>,
  );
}
const names = (group: HTMLElement): string[] => within(group).getAllByRole('link').map((a: HTMLElement): string => a.textContent ?? '');

afterEach(cleanup);

describe('the Settings page', () => {
  it('lists "You" and then the workspace under its own name, every section by its full name', () => {
    open('/settings/privacy', OWNER);
    const nav: HTMLElement = screen.getByRole('navigation', { name: 'Settings' });
    expect(names(within(nav).getByRole('group', { name: 'You' }))).toEqual(['Profile', 'Appearance', 'Notifications', 'Privacy', 'Volunteer', 'Sign-in and devices', 'Advanced', 'About']);
    expect(names(within(nav).getByRole('group', { name: 'Tidewater Labs' }))).toEqual(['General', 'Members and roles', 'Network', 'Apps', 'Plan and billing']);
    expect(within(nav).queryByText(/Notify|Perms|Connect$/)).toBeNull();
  });

  it('opens the section its address names, marks it in the list, and titles it', () => {
    open('/settings/privacy', OWNER);
    expect(screen.getByRole('link', { name: 'Privacy' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('heading', { level: 1, name: 'Privacy' })).toBeInTheDocument();
    expect(screen.getByTestId('panel')).toHaveTextContent('privacy');
    expect(screen.getAllByRole('link', { current: 'page' })).toHaveLength(1);
  });

  it('goes to a section when its row is chosen, by pointer or by keyboard', async () => {
    open('/settings/privacy', OWNER);
    await userEvent.click(screen.getByRole('link', { name: 'Sign-in and devices' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Sign-in and devices' })).toBeInTheDocument();
    screen.getByRole('link', { name: 'Members and roles' }).focus();
    await userEvent.keyboard('{Enter}');
    expect(screen.getByTestId('panel')).toHaveTextContent('members');
  });

  it('shows a member no administration: no workspace settings, no members, no billing', () => {
    open('/settings', MEMBER);
    const nav: HTMLElement = screen.getByRole('navigation', { name: 'Settings' });
    expect(names(within(nav).getByRole('group', { name: 'Tidewater Labs' }))).toEqual(['Apps']);
  });

  it('does not show a member a workspace section they typed the address of', () => {
    open('/settings/general', MEMBER);
    expect(screen.queryByTestId('panel')).toBeNull();
    expect(screen.getByTestId('settings-section-unavailable')).toHaveTextContent('General is for people who administer Tidewater Labs.');
  });

  it('starts on the first section when the address names none, with a way back for a phone', () => {
    open('/settings', OWNER);
    expect(screen.getByTestId('settings-page')).toHaveAttribute('data-pane', 'list');
    expect(screen.getByRole('heading', { level: 1, name: 'Profile' })).toBeInTheDocument();
    expect(screen.getByTestId('settings-back')).toHaveAttribute('href', '/settings');
  });

  it('shows a signed-out device only its own sections, at addresses of their own', () => {
    render(
      <MemoryRouter initialEntries={['/device-settings']}>
        <SettingsPage section={null} standing={{ signedIn: false, isAdmin: false, canEditWorkspace: false, managesNetwork: false, offersBilling: false, adminAnswered: true, agentHasVpn: false }} workspaceName="" />
      </MemoryRouter>,
    );
    const links: HTMLElement[] = screen.getAllByRole('link').filter((a: HTMLElement): boolean => a.dataset.testid !== 'settings-back');
    expect(links.map((a: HTMLElement): string => a.textContent ?? '')).toEqual(['Appearance', 'Notifications', 'Privacy', 'Sign-in and devices', 'Advanced', 'About']);
    expect(links[0]).toHaveAttribute('href', '/device-settings/appearance');
  });
});
