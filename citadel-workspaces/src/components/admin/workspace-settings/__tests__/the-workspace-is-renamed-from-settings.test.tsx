/**
 * An owner renames the workspace from Settings, General, and the section tells the truth about
 * whether it saved.
 *
 * Spied: WorkspaceService.updateWorkspaceProfile, the server round-trip (the kernel side is
 * covered by an_owner_edits_the_workspace_profile.rs). The section, its form rules and the
 * workspace context are production code.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { WorkspaceContext } from '@/contexts/WorkspaceContext';
import WorkspaceService from '@/lib/workspace-service';
import { WorkspaceGeneralSettings } from '../WorkspaceGeneralSettings';

// Permission-gated and covered in telemetry/__tests__; it needs a PermissionsProvider this test has no use for.
vi.mock('../telemetry/TelemetrySection', () => ({ TelemetrySection: (): null => null }));
// Its own suite covers it (messaging-trust-is-set-and-narrowed); here it would ask a server.
vi.mock('../MessagingTrustSection', () => ({ MessagingTrustSection: (): null => null }));
// Its own suite covers it (an-admin-can-require-a-human-check); it is permission-gated like the telemetry section.
vi.mock('../TurnstileAdmissionSwitch', () => ({ TurnstileAdmissionSwitch: (): null => null }));
vi.mock('@/components/settings/WorkspaceAppearanceSection', () => ({
  // Its own suite covers it; here it would need the theme and permission providers too.
  WorkspaceAppearanceSection: (): JSX.Element => <div data-testid="appearance-section" />,
}));

type ContextValue = React.ContextType<typeof WorkspaceContext>;

function renderSection(): void {
  const value: ContextValue = {
    state: { workspace: { id: 'workspace-root', name: 'Avarok', description: 'We build things', metadata: undefined } },
  } as unknown as ContextValue;
  render(
    <WorkspaceContext.Provider value={value}>
      <WorkspaceGeneralSettings />
    </WorkspaceContext.Provider>,
  );
}

afterEach(() => { vi.restoreAllMocks(); });

describe('workspace settings', () => {
  it('opens on the stored values with nothing to save', () => {
    renderSection();
    expect((screen.getByTestId('workspace-settings-name') as HTMLInputElement).value).toBe('Avarok');
    expect((screen.getByTestId('workspace-settings-description') as HTMLTextAreaElement).value).toBe('We build things');
    expect((screen.getByTestId('workspace-settings-save') as HTMLButtonElement).disabled).toBe(true);
  });

  it('sends only the new name, and says it saved once the server accepts it', async () => {
    const save = vi.spyOn(WorkspaceService, 'updateWorkspaceProfile').mockResolvedValue(undefined);
    renderSection();
    fireEvent.change(screen.getByTestId('workspace-settings-name'), { target: { value: 'Avarok Labs' } });
    fireEvent.click(screen.getByTestId('workspace-settings-save'));
    await waitFor(() => expect(save).toHaveBeenCalledWith('workspace-root', { name: 'Avarok Labs' }));
    await waitFor(() => expect(screen.getByTestId('workspace-settings-save').textContent).toBe('Save changes'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it("shows the server's reason when the save is refused, and keeps what was typed", async () => {
    vi.spyOn(WorkspaceService, 'updateWorkspaceProfile').mockRejectedValue(new Error('Permission denied: UpdateWorkspace required'));
    renderSection();
    fireEvent.change(screen.getByTestId('workspace-settings-name'), { target: { value: 'Avarok Labs' } });
    fireEvent.click(screen.getByTestId('workspace-settings-save'));
    expect((await screen.findByRole('alert')).textContent).toContain('Permission denied');
    expect((screen.getByTestId('workspace-settings-name') as HTMLInputElement).value).toBe('Avarok Labs');
  });
});
