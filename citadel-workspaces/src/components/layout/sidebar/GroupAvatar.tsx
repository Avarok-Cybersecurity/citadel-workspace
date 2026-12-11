/**
 * A group conversation's picture in the sidebar: one circle, the size of a person's avatar.
 *
 * A stack of faces is at least 32px wide and the count pill 40px, so either one pushed the group's
 * name off the edge every other name starts at. The glyph is the count pill's own. How many people
 * are in the group is said to whoever may see the member list, and to nobody else.
 */
import { Users } from 'lucide-react';
import { cn } from '@/lib/utils';
import { AVATAR_BOX } from './sidebar-row-layout';

/** `memberCount` is null for a role that may not see who is in the group. */
export function GroupAvatar({ memberCount }: { memberCount: number | null }): JSX.Element {
  const label: string = memberCount === null ? 'Group' : `Group, ${memberCount} ${memberCount === 1 ? 'member' : 'members'}`;
  return (
    <span role="img" aria-label={label} title={label} className={cn(AVATAR_BOX, 'inline-flex items-center justify-center rounded-full border border-border bg-muted text-foreground')} data-testid="group-avatar">
      <Users className="h-[14px] w-[14px]" aria-hidden="true" />
    </span>
  );
}
