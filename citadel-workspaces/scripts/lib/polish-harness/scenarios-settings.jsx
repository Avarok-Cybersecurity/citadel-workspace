/**
 * Settings, as a page. `settings-page` is the real shell (AppLayout) with the page inside it, at the
 * address a person would be at: `?section=<id>` (none is the list a phone shows first) and
 * `?as=owner|admin|member` for who is looking. `device-settings` is the signed-out page.
 * Input only: who is asking is typed in here where the app asks the server (use-admin-standing);
 * the page, its list and every section are the shipped components.
 */
import { useEffect, useState } from 'react';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import { TooltipProvider } from '@/components/ui/tooltip';
import { WorkspaceProvider } from '@/contexts/WorkspaceContext';
import { PermissionsProvider } from '@/contexts/PermissionsContext';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { Toaster } from '@/components/ui/sonner';
import { AppLayout } from '@/components/layout/AppLayout';
import { SettingsPage } from '@/components/settings/page/SettingsPage';
import DeviceSettings from '@/pages/DeviceSettings';
import { DiagnosticsPrivacySection } from '@/components/settings/DiagnosticsPrivacySection';
import { sectionFromParam } from '@/lib/settings/sections';
import { eventEmitter } from '@/lib/event-emitter';
import { applyAppearanceSettings, loadAppearanceSettings } from '@/lib/appearance-settings';
import { setSelectedUser } from '@/lib/tab-context';
import { setTreeSchema } from '@/lib/entity-type-registry';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import { treeNode } from './scenarios-screens.jsx';
import { WithAgent } from './scenarios-about.jsx';
import { ROLE_TABLE } from './scenarios-permissions.jsx';
import { workspaceState } from './workspace-state';

const STANDINGS = {
  owner: { signedIn: true, isAdmin: true, adminAnswered: true, canEditWorkspace: true, managesNetwork: true, offersBilling: true, agentHasVpn: false },
  admin: { signedIn: true, isAdmin: true, adminAnswered: true, canEditWorkspace: false, managesNetwork: false, offersBilling: false, agentHasVpn: false },
  member: { signedIn: true, isAdmin: false, adminAnswered: true, canEditWorkspace: false, managesNetwork: false, offersBilling: false, agentHasVpn: false },
};
/** What the server grants each of them on the workspace: the workspace menu's admin rows ask this. */
const GRANTS = { owner: ['ManageRoles', 'EditWorkspaceConfig', 'UpdateWorkspace', 'ManageNetwork'], admin: ['ManageRoles'], member: [] };
const config = (type, label, plural, icon) => ({ type_name: type, icon, label, plural_label: plural, name_placeholder: '', description_placeholder: '' });
const SCHEMA = { id: 'default', name: 'Default Schema', max_depth: null, rules: [{ parent_type: 'Workspace', allowed_child_types: ['Space'] }, { parent_type: 'Space', allowed_child_types: ['Space'] }], entity_type_configs: [config('Workspace', 'Workspace', 'Workspaces', 'building-2'), config('Space', 'Space', 'Spaces', 'folder')] };
const listed = (node, members) => ({ ...node, members });
export const SETTINGS_NODES = Object.fromEntries([
  listed(treeNode('eng', WORKSPACE_ROOT_ID, 'Space', 'Engineering'), ['priya', 'teo']),
  listed(treeNode('rel', 'eng', 'Space', 'Platform reliability'), ['priya']),
  listed(treeNode('train', 'eng', 'Space', 'Release train'), ['teo']),
  listed(treeNode('design', WORKSPACE_ROOT_ID, 'Space', 'Design'), ['ines', 'noor']),
  treeNode('ops', WORKSPACE_ROOT_ID, 'Space', 'Operations'),
].map((n) => [n.id, n]));
export const SETTINGS_PEOPLE = [
  ['mara', 'Mara Lindqvist', 'owner', 'Engineering lead'], ['jonas', 'Jonas Abel', 'admin', 'Site reliability'], ['priya', 'Priya Raman', 'member', 'Platform engineer'],
  ['teo', 'Teo Vance', 'member', 'Platform engineer'], ['ines', 'Ines Duarte', 'member', 'Product designer'], ['noor', 'Noor Haddad', 'guest', 'Contractor'],
].map(([username, displayName, roleId, title], i) => ({ id: username, username, displayName, role: roleId, roleId, title, isOnline: i % 3 !== 2, banned: false, createdAt: 0, updatedAt: 0 }));
const ME = { owner: 'mara', admin: 'jonas', member: 'priya' };
/** As main.tsx does at boot: the root font is the person's setting (14px unless changed), and this page's px sizes are measured against it. */
const useAppFontSize = () => { useState(() => { applyAppearanceSettings(loadAppearanceSettings()); }); };

function Page({ standing }) {
  const { section } = useParams();
  return <SettingsPage section={sectionFromParam(section)} standing={standing} workspaceName="Tidewater Labs" />;
}

/** The providers a section's controls read, and the roster and role table as the server would send them. */
export function SettingsWorld({ as, route, children }) {
  const me = SETTINGS_PEOPLE.find((p) => p.username === ME[as]);
  if (me === undefined) throw new Error(`no settings person is ${as}`);
  useAppFontSize();
  useEffect(() => {
    setTreeSchema(SCHEMA);
    // Whose answers these are: the permissions service drops one for anybody but the signed-in person.
    void setSelectedUser({ selectedUsername: me.username });
    const send = () => {
      eventEmitter.emit('workspace:roles', { answer: { Roles: ROLE_TABLE } });
      eventEmitter.emit('user:permissions:loaded', { userId: me.username, domainId: WORKSPACE_ROOT_ID, role: me.roleId, permissions: GRANTS[as] });
      eventEmitter.emit('members:loaded', { members: SETTINGS_PEOPLE, domainId: WORKSPACE_ROOT_ID, connection: { cid: 1n, request_id: 'settings' }, accessVia: {} });
    };
    // Again and again: a section mounts when it is opened, and asks once it is there.
    const timers = [50, 400].map((ms) => setTimeout(send, ms)); const every = setInterval(send, 600);
    return () => { timers.forEach(clearTimeout); clearInterval(every); };
  }, []);
  const state = workspaceState({
    nodes: SETTINGS_NODES, members: Object.fromEntries(SETTINGS_PEOPLE.map((p) => [p.id, p])),
    currentUser: { id: me.id, username: me.username, name: me.displayName, roleId: me.roleId, email: `${me.username}@tidewater.example`, title: me.title },
    workspace: { id: 'w', name: 'Tidewater Labs', description: 'Tools for coastal research teams.', metadata: new Uint8Array(), acceptedDomains: [] }, treeSchema: SCHEMA,
  });
  return (
    <MemoryRouter initialEntries={[route]}>
      <WorkspaceProvider state={state}><PermissionsProvider><ConfirmDialogProvider><TooltipProvider>
        <Toaster />
        {children}
      </TooltipProvider></ConfirmDialogProvider></PermissionsProvider></WorkspaceProvider>
    </MemoryRouter>
  );
}

function InShell({ as, section }) {
  const standing = STANDINGS[as];
  return (
    <SettingsWorld as={as} route={section === null ? '/settings' : `/settings/${section}`}>
      <AppLayout>
        <Routes>
          <Route path="/settings" element={<Page standing={standing} />} />
          <Route path="/settings/:section" element={<Page standing={standing} />} />
          <Route path="*" element={<p className="p-[16px]" data-testid="left-settings">Somewhere else in the workspace.</p>} />
        </Routes>
      </AppLayout>
    </SettingsWorld>
  );
}

/** One section on a bare page, for the checks that measure a section's own controls. */
export const settingsSection = (section, as = 'member') => () => (
  <SettingsWorld as={as} route={`/settings/${section}`}>
    <div className="h-dvh bg-background"><Routes><Route path="/settings/:section" element={<Page standing={STANDINGS[as]} />} /><Route path="/settings" element={<Page standing={STANDINGS[as]} />} /></Routes></div>
  </SettingsWorld>
);

function OnDevice({ section }) {
  useAppFontSize();
  return (
    <MemoryRouter initialEntries={[section === null ? '/device-settings' : `/device-settings/${section}`]}>
      <WorkspaceProvider state={workspaceState({})}><PermissionsProvider><ConfirmDialogProvider><TooltipProvider>
        <Routes>
          <Route path="/device-settings" element={<DeviceSettings />} />
          <Route path="/device-settings/:section" element={<DeviceSettings />} />
          <Route path="*" element={<p className="p-[16px]" data-testid="first-screen">The first screen.</p>} />
        </Routes>
      </TooltipProvider></ConfirmDialogProvider></PermissionsProvider></WorkspaceProvider>
    </MemoryRouter>
  );
}

/** What the server answers a member who accepted both terms: what draws the section's terms line and its "Read the terms". */
const CONSENT = { accepted_platform_version: 3, accepted_workspace_version: 2, required_platform_version: 3, required_workspace_version: 2, terms_current: true, telemetry_enabled: true, uploads_allowed: true };
const TERMS = { platform: { version: 3, text: 'The platform terms.' }, workspace: { version: 2, text: "Tidewater Labs' terms." } };
const ANSWERED = { getMyConsent: async () => CONSENT, getTerms: async () => TERMS, setConsent: async () => CONSENT, deleteMine: async () => 0 };

const q = (name, fallback) => new URLSearchParams(location.search).get(name) ?? fallback;
export const SETTINGS_SCENARIOS = {
  // Privacy's diagnostics rows as a member who accepted the terms sees them: with no server they never draw.
  'settings-diagnostics': () => (
    <SettingsWorld as="member" route="/settings/privacy"><div className="p-[16px]"><DiagnosticsPrivacySection api={ANSWERED} /></div></SettingsWorld>
  ),
  // One section each, on a bare page: what the control, spacing and target checks measure.
  settings: settingsSection('profile'), 'settings-appearance': settingsSection('appearance'), 'settings-privacy': settingsSection('privacy'), 'settings-notifications': settingsSection('notifications'),
  // About's figures come from the agent, stood in for; no other section is given one.
  'settings-page': () => { const page = <InShell as={q('as', 'owner')} section={q('section', null)} />; return q('section', null) === 'about' ? <WithAgent>{page}</WithAgent> : page; },
  'device-settings': () => <OnDevice section={q('section', null)} />,
};
