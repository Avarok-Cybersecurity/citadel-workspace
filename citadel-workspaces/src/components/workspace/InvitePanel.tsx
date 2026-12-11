/**
 * How you get a colleague into your workspace: the address to send, and a link that opens the
 * join wizard with it filled in. Drawn in the sidebar's invite dialog and in Settings, Members and
 * roles, Invitations: one body, so the two cannot say different things.
 *
 * There was no answer to that. No invite link, no share surface, no copy
 * button — the only true entry path is Landing → "Create Account" → typing a
 * server address, and the product shows an existing user that address exactly
 * once, as a grey subtitle in the workspace-switcher dropdown, never framed as
 * "give this to somebody".
 *
 * So the first person sets up a workspace, wants their teammate in, and finds
 * nothing. They have to work out on their own that the teammate needs the raw
 * address and must register themselves — which is the step the product exists
 * to make easy.
 *
 * This needs no backend: the address is already known, and joining already
 * works. What was missing was saying so.
 */

import { Copy, Link2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { toastError, toastSuccess } from '@/lib/toast-helpers';
import { inviteLink } from '@/lib/invite-link';
import { dialledHost } from '@/lib/sessions/same-server';
import { useWorkspaceAddress } from '@/hooks/use-workspace-address';

interface InvitePanelProps {
  /** Asks for the address only while this is on screen. */
  active: boolean;
  /** The connection record's address, when it has one; the tab's selection is asked otherwise. */
  serverAddress: string | undefined;
}

/** What the link does, in the words both the dialog and the Settings view use. */
export const INVITE_HOW: string = 'Send them the invite link: it opens the sign-up form with this address filled in. Or send the address, for them to paste in themselves.';

const ACTION: string = 'min-h-[36px] max-md:min-h-[44px] coarse:min-h-[44px]';

export function InvitePanel({ active, serverAddress: connectionAddress }: InvitePanelProps): JSX.Element {
  const { toast } = useToast();
  // What a person types and reads: a hosted workspace's host, not the `wss://…/` URL the agent dialled.
  const found: string | undefined = useWorkspaceAddress(active, connectionAddress);
  const serverAddress: string | undefined = found === undefined ? undefined : dialledHost(found);

  const copy = (text: string, done: string): void => {
    void navigator.clipboard.writeText(text).then(
      () => toastSuccess(toast, done),
      () => toastError(toast, 'Could not copy', 'Your browser refused clipboard access. Select the text and copy it instead.'),
    );
  };

  if (!serverAddress) {
    // Reached before the connection reports its address. Saying so beats
    // an empty box the user reads as "there is nothing to share".
    return <p className="text-sm text-muted-foreground">The workspace address is not available yet. Give it a moment and try again.</p>;
  }
  return (
    <div className="space-y-3" data-testid="invite-panel">
      <code className="block break-all rounded bg-muted px-3 py-2 text-sm">{serverAddress}</code>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" className={ACTION} onClick={() => copy(serverAddress, 'Address copied')}>
          <Copy className="mr-2 h-4 w-4" aria-hidden="true" />Copy address
        </Button>
        <Button variant="outline" size="sm" className={ACTION} onClick={() => copy(inviteLink(window.location.origin, serverAddress), 'Invite link copied')}>
          <Link2 className="mr-2 h-4 w-4" aria-hidden="true" />Copy invite link
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Anyone who can reach this address can create an account on it. If your
        workspace is protected by a password, they will need that too — it is not
        included here, so send it separately.
      </p>
    </div>
  );
}
