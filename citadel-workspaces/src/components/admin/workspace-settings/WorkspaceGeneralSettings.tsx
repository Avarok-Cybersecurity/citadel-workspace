/**
 * Settings, the workspace's General section: its name, description and icon, who may join and who
 * connects automatically, its look for everyone, and its diagnostics.
 *
 * Live (owner, 2026-09-27): "I can't find where to edit the workspace settings (name of org,
 * icon, etc)". This saves through UpdateWorkspaceProfile, gated on Permission::UpdateWorkspace,
 * and says it saved only once the server has accepted the change.
 *
 * It was a dialog from the workspace menu; it is a section of the Settings page now, shown to
 * whoever holds the permission (lib/settings/sections.ts).
 */
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { AvatarUpload } from '@/components/settings/AvatarUpload';
import { WORKSPACE_ICON } from '@/components/settings/image-upload-kinds';
import { WorkspaceAppearanceSection } from '@/components/settings/WorkspaceAppearanceSection';
import { SETTING_BLOCK } from '@/components/settings/setting-row';
import { PROFILE_LABEL } from '@/components/settings/ProfileDetailsFields';
import { kernelAdmissionSetting } from '@/lib/admission/workspace-setting';
import { TurnstileAdmissionSwitch } from './TurnstileAdmissionSwitch';
import { MessagingTrustSection } from './MessagingTrustSection';
import { TelemetrySection } from './telemetry/TelemetrySection';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useToast } from '@/hooks/use-toast';
import { toastSuccess } from '@/lib/toast-helpers';
import { describeFailure } from '@/lib/failure-message';
import { workspaceLogoOf } from '@/lib/workspace-metadata/workspace-logo';
import WorkspaceService from '@/lib/workspace-service';
import { profileChangeFrom, MAX_DESCRIPTION_CHARS, MAX_NAME_CHARS, type ProfileForm, type ProfileChangeResult } from './profile-change';

export function WorkspaceGeneralSettings(): JSX.Element {
  const { state } = useWorkspace();
  const { toast } = useToast();
  const workspaceId: string | undefined = state.workspace?.id;
  const stored: ProfileForm = {
    name: state.workspace?.name ?? '',
    description: state.workspace?.description ?? '',
    icon: workspaceLogoOf(state.workspace?.metadata),
  };
  const [form, setForm] = useState<ProfileForm>((): ProfileForm => stored);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const result: ProfileChangeResult = profileChangeFrom(stored, form);
  const canSave: boolean = workspaceId !== undefined && result.ok && result.change !== null && !saving;

  const save: () => Promise<void> = async (): Promise<void> => {
    if (!workspaceId || !result.ok || result.change === null) return;
    setSaving(true);
    setProblem(null);
    try {
      await WorkspaceService.updateWorkspaceProfile(workspaceId, result.change);
      toastSuccess(toast, 'Workspace settings saved');
    } catch (error) {
      setProblem(describeFailure(error, 'The workspace settings could not be saved.'));
    } finally {
      setSaving(false);
    }
  };

  const shownProblem: string | null = problem ?? (result.ok ? null : result.reason);

  return (
    <div data-testid="workspace-settings">
      <div className="flex flex-col items-start gap-6 border-t border-border py-[14px] sm:flex-row">
        <AvatarUpload
          kind={WORKSPACE_ICON}
          currentAvatar={stored.icon ?? undefined}
          onAvatarChange={(icon: string | null) => setForm((f: ProfileForm) => ({ ...f, icon }))}
          disabled={saving}
        />
        <div className="w-full flex-1 space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="workspace-settings-name" className={PROFILE_LABEL}>Name</Label>
            <Input
              id="workspace-settings-name"
              data-testid="workspace-settings-name"
              value={form.name}
              maxLength={MAX_NAME_CHARS}
              onChange={(e) => setForm((f: ProfileForm) => ({ ...f, name: e.target.value }))}
              disabled={saving}
              className="h-11"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="workspace-settings-description" className={PROFILE_LABEL}>Description</Label>
            <Textarea
              id="workspace-settings-description"
              data-testid="workspace-settings-description"
              value={form.description}
              maxLength={MAX_DESCRIPTION_CHARS}
              rows={3}
              onChange={(e) => setForm((f: ProfileForm) => ({ ...f, description: e.target.value }))}
              disabled={saving}
            />
          </div>
          {shownProblem && <p role="alert" className="text-sm text-destructive-emphasis">{shownProblem}</p>}
          <div className="flex justify-end">
            <Button onClick={() => { const _: Promise<void> = save(); }} disabled={!canSave} className="min-h-[36px] max-md:min-h-[44px]" data-testid="workspace-settings-save">
              {saving ? 'Saving…' : 'Save changes'}
            </Button>
          </div>
        </div>
      </div>

      <div className={SETTING_BLOCK}><TurnstileAdmissionSwitch port={kernelAdmissionSetting} /></div>
      <div className={SETTING_BLOCK}><MessagingTrustSection /></div>
      <div className={SETTING_BLOCK}><WorkspaceAppearanceSection /></div>
      <div className={`${SETTING_BLOCK} empty:hidden`}><TelemetrySection /></div>
    </div>
  );
}
