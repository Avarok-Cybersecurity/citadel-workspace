import { Trace } from '@/components/loading/Trace';
import { PanelLoader } from '@/components/loading/PanelLoader';
import { useState, useEffect, useCallback } from 'react';
import { describeFailure } from '@/lib/failure-message';
import { debugLog } from '@/lib/debug-config';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useToast, useEventListener } from '@/hooks';
import { AvatarUpload } from './AvatarUpload';
import { PROFILE_PICTURE } from './image-upload-kinds';
import { ProfileDetailsFields, PROFILE_LABEL, profileDetailsAreValid, type ProfileDetailsValues } from './ProfileDetailsFields';
import { metadataText, profileFieldsFromMetadata, PROFILE_METADATA_KEYS } from '@/lib/profile-metadata';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import WorkspaceService from '@/lib/workspace-service';
import userService from '@/lib/user-service';
import type { User } from 'citadel-workspace-client-ts';
import type { UserRegistrationInfo } from '@/lib/user-service';

/** Settings, Profile: your picture, name, email and job title, as members of this workspace see them. */
export function ProfileSettings(): JSX.Element {
  const { toast } = useToast();
  const [displayName, setDisplayName] = useState('');
  // Seeded from the member record the workspace already loaded for this user.
  // The avatar is held as the data URL it arrives as; it is only sent if replaced.
  const { state: workspaceState } = useWorkspace();
  const storedAvatar: string | null = workspaceState.currentUser?.avatarUrl ?? null;
  const [avatarData, setAvatarData] = useState<string | null>(storedAvatar);
  const [originalDisplayName, setOriginalDisplayName] = useState('');
  const [originalAvatarData, setOriginalAvatarData] = useState<string | null>(storedAvatar);
  const storedDetails: ProfileDetailsValues = {
    email: workspaceState.currentUser?.email ?? '',
    title: workspaceState.currentUser?.title ?? '',
  };
  const [details, setDetails] = useState<ProfileDetailsValues>(storedDetails);
  const [originalDetails, setOriginalDetails] = useState<ProfileDetailsValues>(storedDetails);
  const [isSaving, setIsSaving] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  // Load current user data on mount
  useEffect(() => {
    const loadUser = async (): Promise<void> => {
      const currentUser: UserRegistrationInfo | null = await userService.getCurrentUser();
      if (currentUser) {
        setDisplayName(currentUser.fullName || currentUser.username);
        setOriginalDisplayName(currentUser.fullName || currentUser.username);
      }
      setIsLoading(false);
    };
    loadUser().catch((err: unknown) => debugLog('ProfileSettings', 'Failed to load user:', err));
  }, []);

  // Handle profile updates
  // MetadataValue is a tagged enum: { type: "String", content: "..." }
  const handleProfileUpdate: (data: { user: User; }) => void = useCallback((data: { user: User }): void => {
    // The whole record arrives, so no avatar means it was removed.
    const avatar: string | null = metadataText(data.user.metadata, PROFILE_METADATA_KEYS.avatar) ?? null;
    setAvatarData(avatar);
    setOriginalAvatarData(avatar);
    // The whole record arrives, so an absent field was cleared, not left out.
    const saved: { email?: string; title?: string } = profileFieldsFromMetadata(data.user.metadata);
    const savedDetails: ProfileDetailsValues = { email: saved.email ?? '', title: saved.title ?? '' };
    setDetails(savedDetails);
    setOriginalDetails(savedDetails);
    if (data.user.name) {
      setDisplayName(data.user.name);
      setOriginalDisplayName(data.user.name);
    }
    toast({
      title: 'Profile updated',
      description: 'Your profile has been saved successfully.',
    });
    setIsSaving(false);
  }, [toast]);

  // Listen for profile updates
  useEventListener<{ user: User }>('user:profile-updated', handleProfileUpdate);

  const detailsChanged = (field: keyof ProfileDetailsValues): boolean => details[field].trim() !== originalDetails[field];
  const hasChanges: boolean = displayName !== originalDisplayName || avatarData !== originalAvatarData
    || detailsChanged('email') || detailsChanged('title');
  const canSave: boolean = hasChanges && profileDetailsAreValid(details);

  const handleSave = async (): Promise<void> => {
    if (!canSave) return;

    setIsSaving(true);
    try {
      // A removed avatar or emptied email/title is sent as '' — the server's "clear it".
      await WorkspaceService.updateUserProfile({
        name: displayName !== originalDisplayName ? displayName : undefined,
        avatarData: avatarData !== originalAvatarData ? (avatarData ?? '') : undefined,
        email: detailsChanged('email') ? details.email.trim() : undefined,
        title: detailsChanged('title') ? details.title.trim() : undefined,
      });
      // The response handler will emit 'user:profile-updated' which updates state
    } catch (error) {
      debugLog('ProfileSettings', 'Failed to update profile:', error);
      toast({
        title: 'Error',
        description: describeFailure(error, 'Failed to save profile. Please try again.'),
        variant: 'destructive',
      });
      setIsSaving(false);
    }
  };

  const handleAvatarChange = (base64Data: string | null): void => {
    setAvatarData(base64Data);
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <PanelLoader says="Loading your profile" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Profile Section */}
      <div className="space-y-4">
        <div className="flex flex-col md:flex-row gap-6 items-start">
          {/* Avatar */}
          <div className="flex-shrink-0">
            <AvatarUpload
              kind={PROFILE_PICTURE}
              currentAvatar={avatarData || undefined}
              onAvatarChange={handleAvatarChange}
              disabled={isSaving}
            />
          </div>

          {/* Name Input */}
          <div className="flex-1 space-y-4 w-full">
            <div className="space-y-1.5">
              <label htmlFor="displayName" className={PROFILE_LABEL}>
                Display name
              </label>
              <Input
                id="displayName"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Enter your display name"
                disabled={isSaving}
                className="bg-input border-border text-foreground h-11 rounded-lg placeholder:text-muted-foreground focus:border-primary-accent focus:ring-1 focus:ring-ring/30 transition-all"
              />
              <p className="text-xs text-muted-foreground">
                This is how your name appears to other workspace members.
              </p>
            </div>
            <ProfileDetailsFields
              idPrefix="settings"
              values={details}
              onChange={(field, value) => setDetails((prev) => ({ ...prev, [field]: value }))}
              disabled={isSaving}
            />
          </div>
        </div>
      </div>

      {/* Save Button */}
      <div className="flex justify-end pt-4">
        <Button
          onClick={handleSave}
          disabled={!canSave || isSaving}
          data-testid="profile-save"
          className="min-h-[36px] gap-2 rounded-lg bg-primary shadow-lg shadow-primary-accent/20 hover:bg-primary/90 disabled:opacity-50 max-md:min-h-[44px]"
        >
          {isSaving ? (
            <>
              <Trace className="h-4 w-4" label={null} />
              Saving...
            </>
          ) : (
            <>
              Save changes
            </>
          )}
        </Button>
      </div>
    </div>
  );
}
