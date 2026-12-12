import { useState } from 'react';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import WorkspaceService from '@/lib/workspace-service';
import { describeFailure } from '@/lib/failure-message';
import { publishOnlineStatus } from '@/lib/online-status-publication';
import { SETTING_ROW } from './setting-row';

/**
 * The privacy rows that talk to the workspace server.
 *
 * Profile visibility is ENFORCED there: the server withholds the avatar, email
 * and title from members who are not your contacts. So the switch shows what
 * the server holds (the own member record) and is disabled until that arrives;
 * a local default here would be a claim about someone else's data store.
 */
export function ProfileVisibilityRow(): JSX.Element {
  const { toast } = useToast();
  const shown: boolean | undefined = useWorkspace().state.currentUser?.showProfileToStrangers;
  const [saving, setSaving] = useState<boolean>(false);

  const change = async (show: boolean): Promise<void> => {
    setSaving(true);
    try {
      // The switch follows the server's answer ('user:profile-updated'), not the click.
      await WorkspaceService.updateUserProfile({ showProfileToStrangers: show });
    } catch (error: unknown) {
      toast({ variant: 'destructive', title: 'Profile visibility was not changed', description: describeFailure(error, 'The server did not accept the change.') });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={SETTING_ROW}>
      <div className="min-w-0">
        <Label htmlFor="profile-visibility" className="text-sm font-medium">Profile visibility</Label>
        <p className="text-xs text-muted-foreground">
          Show your picture, email and job title to workspace members you aren&apos;t connected with.
          When off, the server sends them only to people you are connected with. Workspace admins you aren&apos;t
          connected with don&apos;t get them either. Your name and role stay visible.
        </p>
      </div>
      <Switch id="profile-visibility"
        disabled={shown === undefined || saving}
        checked={shown ?? false}
        onCheckedChange={(v: boolean) => { void change(v); }}
      />
    </div>
  );
}

interface StrangerRequestsRowProps {
  accepts: boolean;
  /** Saves the local setting, which is what the refusal reads. */
  onLocalChange: (accepts: boolean) => void;
}

/**
 * Enforced by this client, which answers incoming registration requests. The
 * published copy only lets a refused requester be told why, so a failure to
 * publish is reported but does not undo the choice.
 */
export function StrangerRequestsRow({ accepts, onLocalChange }: StrangerRequestsRowProps): JSX.Element {
  const { toast } = useToast();

  const change = async (next: boolean): Promise<void> => {
    onLocalChange(next);
    try {
      await WorkspaceService.updateUserProfile({ acceptsRequestsFromStrangers: next });
    } catch (error: unknown) {
      toast({
        title: 'Saved on this device',
        description: `${describeFailure(error, 'The server could not be told.')} People you refuse may see a generic "did not accept" message.`,
      });
    }
  };

  return (
    <div className={SETTING_ROW}>
      <div className="min-w-0">
        <Label htmlFor="stranger-requests" className="text-sm font-medium">Requests from strangers</Label>
        <p className="text-xs text-muted-foreground">
          Let people you aren&apos;t connected with ask to connect and message you. When off, their requests are
          declined automatically and they are told you aren&apos;t accepting them; your existing contacts are unaffected.
          Applies to every account signed in on this device.
        </p>
      </div>
      <Switch id="stranger-requests"
        checked={accepts}
        onCheckedChange={(v: boolean) => { void change(v); }}
      />
    </div>
  );
}

interface OnlineStatusRowProps {
  shows: boolean;
  /** Saves the local setting, which is what the presence sender reads. */
  onLocalChange: (shows: boolean) => void;
}

/**
 * This client stops sending presence as soon as the local setting changes. The
 * server's peer list still reports the connection to every member, so the
 * choice is also published for their clients to honour (lib/presence.ts); a
 * failure to publish is reported, not undone.
 */
export function OnlineStatusRow({ shows, onLocalChange }: OnlineStatusRowProps): JSX.Element {
  const { toast } = useToast();

  const change = async (next: boolean): Promise<void> => {
    onLocalChange(next);
    try {
      await publishOnlineStatus(next);
    } catch (error: unknown) {
      toast({
        title: 'Saved on this device',
        description: `${describeFailure(error, 'The server could not be told.')} Other members may still see when you are online until it is.`,
      });
    }
  };

  return (
    <div className={SETTING_ROW}>
      <div className="min-w-0">
        <Label htmlFor="online-status" className="text-sm font-medium">Online status</Label>
        <p className="text-xs text-muted-foreground">Let workspace members see when you are online. When off, they see it as not known. Someone you are connected to directly can still see that connection.</p>
      </div>
      <Switch id="online-status"
        checked={shows}
        onCheckedChange={(v: boolean) => { void change(v); }}
      />
    </div>
  );
}
