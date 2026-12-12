/**
 * The invitations nobody has answered or put away: the newest in full, the rest behind one button,
 * so five invitations take no more of the page than one until they are asked for.
 */
import { useId, useState, useSyncExternalStore } from 'react';
import { ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { getPendingInvites, subscribeToInvites, type PendingInvite } from '@/lib/group-conversations/group-invites';
import { GroupInviteCard } from './GroupInviteCard';

/** Newest first. */
export function useInviteCards(): PendingInvite[] {
  const pending: PendingInvite[] = useSyncExternalStore(subscribeToInvites, getPendingInvites);
  return pending.filter((invite: PendingInvite): boolean => invite.dismissed !== true).reverse();
}

export function GroupInviteCards({ invites }: { invites: readonly PendingInvite[] }): JSX.Element | null {
  const [open, setOpen] = useState<boolean>(false);
  const listId: string = useId();
  if (invites.length === 0) return null;
  const [newest, ...rest]: readonly PendingInvite[] = invites;
  return (
    <>
      <GroupInviteCard key={newest.groupId} invite={newest} />
      {rest.length > 0 && (
        <Button type="button" variant="outline" className="min-h-[44px] w-full bg-card" aria-expanded={open} aria-controls={listId} data-testid="more-invites" onClick={(): void => setOpen(!open)}>
          {rest.length === 1 ? '1 more invitation' : `${rest.length} more invitations`}
          <ChevronDown className={cn('motion-safe:transition-transform', open && 'rotate-180')} aria-hidden="true" />
        </Button>
      )}
      <div id={listId} className={cn('space-y-2', !open && 'hidden')}>
        {open && rest.map((invite: PendingInvite) => <GroupInviteCard key={invite.groupId} invite={invite} />)}
      </div>
    </>
  );
}
