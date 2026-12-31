/**
 * A person's circular avatar: their picture, or their initials when there is none.
 *
 * One component for every place a person is shown -- the sidebar, the full member list, the
 * messages pane -- and it takes a USERNAME, never a picture: the picture comes from
 * `useAvatarUrl`, the single source, so changing it in profile settings updates every avatar.
 */
import type { CSSProperties } from 'react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { getUserInitials } from '@/lib/workspace-metadata-service';
import { useAvatarUrl } from '@/hooks/use-avatar-url';
import { useDeviceOnline } from '@/lib/device-online';
import { cn } from '@/lib/utils';
import { personAvatarSwatch, type AvatarSwatch } from '@/lib/avatar-color';

const BOT: CSSProperties = { backgroundColor: 'hsl(var(--foreground))', color: 'hsl(var(--card))' };

interface MemberAvatarProps {
  username: string;
  /** What the initials are drawn from; the display name, falling back to the username. */
  name: string;
  className?: string;
  /** True draws the presence dot, outside the avatar's clip so it is not cut in half. Omit for no dot. */
  online?: boolean;
  /** Draws the initials when the circle is partly covered (AvatarGroup). Omit to centre them as they are. */
  renderInitials?: (initials: string) => JSX.Element;
  /** An account that is signed out: drawn absent (ui/avatar.tsx), its picture dimmed. */
  signedOut?: boolean;
  /** A bot: square with soft corners where people are round, and in no person's colour. */
  bot?: boolean;
}

export function MemberAvatar({ username, name, className, online, renderInitials, signedOut = false, bot = false }: MemberAvatarProps): JSX.Element {
  const avatarUrl: string | undefined = useAvatarUrl(username);
  // This device offline: nobody is known to be online.
  const here: boolean = useDeviceOnline();
  // The person's own colours (lib/avatar-color.ts), the same their document cursor wears.
  const swatch: AvatarSwatch = personAvatarSwatch(username);
  const avatar: JSX.Element = (
    <Avatar className={cn('h-6 w-6 shrink-0 text-xs', bot && 'rounded-[7px]', className)} data-testid={`member-avatar-${username}`} data-avatar-src={avatarUrl ?? ''}>
      {/* Decorative: the name is rendered beside it, so a meaningful alt would announce the
          person twice. */}
      {avatarUrl ? <AvatarImage src={avatarUrl} alt="" className={signedOut ? 'opacity-60' : undefined} /> : null}
      <AvatarFallback absent={signedOut} className={cn('font-semibold', bot && 'rounded-none')} style={signedOut ? undefined : bot ? BOT : { backgroundColor: swatch.fill, color: swatch.ink }}>
        {renderInitials ? renderInitials(getUserInitials(name)) : getUserInitials(name)}
      </AvatarFallback>
    </Avatar>
  );
  if (!online || !here) return avatar;
  return (
    <span className="relative inline-flex shrink-0">
      {avatar}
      <span aria-hidden="true" data-testid={`member-presence-${username}`} className="absolute bottom-0 right-0 block h-2.5 w-2.5 rounded-full bg-success ring-2 ring-card" />
    </span>
  );
}
