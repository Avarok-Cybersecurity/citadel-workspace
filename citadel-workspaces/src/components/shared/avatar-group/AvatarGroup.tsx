/**
 * A group of people as overlapping faces with a "+N", or as a count pill when faces do not fit.
 *
 * Every face is a MemberAvatar (the only component that draws a person). What is drawn in how much
 * room is `fitAvatarGroup` (avatar-group-layout.ts); this renders its answer at exactly the width
 * it computed, so a caller's layout can rely on it. With `onOpen` the whole group is ONE button;
 * without, a picture (`role="img"`) for use inside a row that is itself the button. Either way it is
 * named by `avatarGroupLabel` and the faces are hidden from assistive technology. Nothing depends on
 * hover.
 */
import type { CSSProperties } from 'react';
import { Users } from 'lucide-react';
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import { cn } from '@/lib/utils';
import { CircleLabel } from './CircleLabel';
import {
  AVATAR_OVERLAP_PX, avatarGroupLabel, countText, faceInitials, fitAvatarGroup, overflowText,
  type AvatarGroupFit, type AvatarGroupLayout, type AvatarGroupSize, type GroupNoun,
} from './avatar-group-layout';

export interface AvatarGroupPerson {
  username: string;
  name: string;
  /** Presence as lib/presence.ts gives it; only `true` draws a dot. */
  online: boolean | null;
}

/** The ring is the colour of what the group sits on, so a stack reads as separate faces. */
export type AvatarGroupSurface = 'card' | 'background' | 'surface';

interface AvatarGroupProps {
  /** Already in the caller's order; never sorted here. */
  people: readonly AvatarGroupPerson[];
  /** When the caller holds only the first few; otherwise people.length. */
  total: number;
  layout: AvatarGroupLayout;
  size: AvatarGroupSize;
  /** Most circles drawn, the "+N" circle included. */
  max: number;
  surface: AvatarGroupSurface;
  presence: boolean;
  noun: GroupNoun;
  /** Measured by the caller; null is unconstrained. */
  availablePx: number | null;
  /** Null renders a non-interactive picture. */
  onOpen: (() => void) | null;
}

/** The text's size is CircleLabel's, fitted to the part of the circle in sight. */
const SIZE_CLASS: Readonly<Record<AvatarGroupSize, string>> = {
  20: 'h-[20px] w-[20px]',
  24: 'h-[24px] w-[24px]',
  28: 'h-[28px] w-[28px]',
  32: 'h-[32px] w-[32px]',
  40: 'h-[40px] w-[40px]',
  64: 'h-[64px] w-[64px]',
};
/** 2px each: AVATAR_RING_PX. */
const RING_CLASS: Readonly<Record<AvatarGroupSurface, string>> = {
  card: 'border-2 border-card',
  background: 'border-2 border-background',
  surface: 'border-2 border-surface',
};
/** A button's target is at least 44px both ways (WCAG 2.5.5); a picture inside a row has no target. */
const HIT_PX: number = 44;

function Circles({ fit, people, size, surface, presence }: { fit: AvatarGroupFit; people: readonly AvatarGroupPerson[]; size: AvatarGroupSize; surface: AvatarGroupSurface; presence: boolean }): JSX.Element {
  const shown: readonly AvatarGroupPerson[] = people.slice(0, fit.faces);
  const count: number = shown.length + (fit.overflow > 0 ? 1 : 0);
  // First face on top (descending z-index), so each presence dot stays above the next face.
  const place = (index: number): CSSProperties => ({ marginLeft: index === 0 ? 0 : -AVATAR_OVERLAP_PX[size], zIndex: count - index });
  return (
    <>
      {shown.map((person: AvatarGroupPerson, index: number) => (
        <span key={person.username} className="relative inline-flex" style={place(index)} data-testid="avatar-group-face">
          <MemberAvatar username={person.username} name={person.name} className={cn(SIZE_CLASS[size], RING_CLASS[surface])} online={presence && person.online === true}
            renderInitials={(initials: string): JSX.Element => <CircleLabel text={faceInitials(initials, size)} size={size} isFirst={index === 0} />} />
        </span>
      ))}
      {fit.overflow > 0 && (
        <span className={cn('relative inline-flex items-center justify-center rounded-full bg-accent font-semibold text-foreground shadow-[inset_0_0_0_1px_hsl(var(--border))]', SIZE_CLASS[size], RING_CLASS[surface])} style={place(shown.length)} data-testid="avatar-group-overflow">
          <CircleLabel text={overflowText(fit.overflow, size)} size={size} isFirst={false} />
        </span>
      )}
    </>
  );
}

function Pill({ total, size }: { total: number; size: AvatarGroupSize }): JSX.Element {
  return (
    <span className="inline-flex w-full items-center justify-center gap-[3px] rounded-full border border-border bg-muted text-[12px] font-semibold text-foreground" style={{ height: size }} data-testid="avatar-group-count">
      <Users className="h-[14px] w-[14px] shrink-0" aria-hidden="true" />
      {countText(total)}
    </span>
  );
}

export function AvatarGroup({ people, total, layout, size, max, surface, presence, noun, availablePx, onOpen }: AvatarGroupProps): JSX.Element | null {
  const fit: AvatarGroupFit = fitAvatarGroup({ layout, total, max, sizePx: size, availablePx, minHitPx: onOpen === null ? 0 : HIT_PX });
  if (fit.mode === 'hidden') return null;
  const label: string = avatarGroupLabel({ total, names: people.map((p: AvatarGroupPerson): string => p.name), noun });
  const drawing: JSX.Element = (
    <span aria-hidden="true" className="flex items-center" style={{ width: fit.widthPx }} data-testid="avatar-group-drawing">
      {fit.mode === 'faces' ? <Circles fit={fit} people={people} size={size} surface={surface} presence={presence} /> : <Pill total={total} size={size} />}
    </span>
  );
  const common = { 'data-testid': 'avatar-group', 'data-mode': fit.mode, 'data-overlap': AVATAR_OVERLAP_PX[size], style: { width: fit.footprintPx } } as const;
  if (onOpen === null) {
    return <span role="img" aria-label={label} className="inline-flex shrink-0 items-center" {...common}>{drawing}</span>;
  }
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onOpen}
      className="inline-flex h-[44px] shrink-0 items-center justify-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      {...common}
    >
      {drawing}
    </button>
  );
}
