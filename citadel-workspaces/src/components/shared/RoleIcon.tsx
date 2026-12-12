/**
 * A member's role as an icon in a round chip.
 *
 * The chip takes its fill, border and foreground from roleBadgeClass, so rank
 * keeps the same visual weight and the same AA-checked pairs as the text
 * badge. Colour and shape are never the only signal: the chip is role="img"
 * with the role's name, so it reads aloud and tests find it by name.
 *
 * The name is the role table's (an admin may rename "Admin" to "Moderators");
 * the icon follows the built-in role's id, which a rename does not change, and a
 * created role takes the plain one.
 */
import { Ban, Crown, ShieldCheck, Ticket, User, type LucideIcon } from 'lucide-react';
import { roleBadgeClass } from '@/lib/role-badge';
import { cn } from '@/lib/utils';
import { useRoleDisplay } from '@/hooks/use-workspace-roles';
import type { RoleDisplay, RoleHolder } from '@/lib/workspace-roles/role-display';

export type { RoleHolder };

const ROLE_ICON: Record<string, LucideIcon> = {
  owner: Crown,
  admin: ShieldCheck,
  member: User,
  guest: Ticket,
  banned: Ban,
};

/** The role's name as the table has it, "Banned" for a ban, or the remembered one meanwhile. */
export function useRoleName(holder: RoleHolder): string | null {
  return useRoleDisplay(holder)?.name ?? null;
}

/**
 * `marksOnly` is a list's: the icon with no chip round it, since a row is already a shape. It draws nothing (and still names the role) for a role whose icon is the plain person (a member, or a role the
 * workspace made up): in a list where nearly everyone is one, that icon on every row says nothing.
 */
export function RoleIcon({ holder, marksOnly = false }: { holder: RoleHolder; marksOnly?: boolean }): JSX.Element | null {
  const display: RoleDisplay | null = useRoleDisplay(holder);
  if (display === null) return null;
  const Icon: LucideIcon = ROLE_ICON[display.id] ?? User;
  // Named for a screen reader all the same: the row still reads "Ada Lovelace, Member".
  if (marksOnly && Icon === User) return <span role="img" aria-label={display.name} className="sr-only" />;
  if (marksOnly) {
    return (
      <span role="img" aria-label={display.name} data-role={display.id} className={cn('inline-flex shrink-0', Icon === Ban ? 'text-destructive-emphasis' : 'text-primary-accent')}>
        <Icon className="h-[16px] w-[16px]" aria-hidden="true" />
      </span>
    );
  }
  return (
    <span
      role="img"
      aria-label={display.name}
      data-role={display.id}
      className={cn(roleBadgeClass(display.id), 'inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full')}
    >
      <Icon className="h-3 w-3" aria-hidden="true" strokeWidth={2.25} />
    </span>
  );
}

/** The role's name as text, for a sentence or a tooltip; nothing when no role is known. */
export function RoleName({ holder }: { holder: RoleHolder }): JSX.Element | null {
  const name: string | null = useRoleName(holder);
  return name === null ? null : <>{name}</>;
}
