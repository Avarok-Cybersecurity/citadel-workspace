/**
 * The one avatar colour rotation.
 *
 * There were three palettes — 7 colours in CreateGroupMembersTable, 8 in
 * GroupMemberManagementHelpers, 8 again in GroupMemberAvatars — and callers
 * picked whichever their neighbour imported. Since each rotates on
 * `index % length`, the same member came out one colour in the create-group
 * dialog and a different one in member management. Avatar colour is an identity
 * cue; a person changing colour between two screens quietly destroys it.
 *
 * Deliberately literal hex, and deliberately NOT theme tokens. These identify a
 * PERSON, not a semantic role, so they must stay stable when a workspace
 * changes its palette — the same reasoning that keeps the collaborator-cursor
 * colours literal. See docs/THEMING.md.
 *
 * Gold is gone from the rotation. It was first in two of the three lists and
 * commented "Owner", but both used it as an ordinary rotation entry, so any
 * member landing on index 0 was dressed as the owner. Role colour is an
 * explicit override, applied below, and is the only thing that should signal
 * rank.
 */
/**
 * One person's colours: the circle (`fill`) and their initials on it (`ink`).
 *
 * The ink is stated per swatch, not picked at runtime, so the pair is a fact a
 * test can hold to WCAG AA (4.5:1) -- white initials fail on amber (2.2:1),
 * emerald, red, violet and pink. Both are literal, so the pair reads the same
 * in the light and the dark theme; avatar-color.test.ts and the harness's
 * initialsAreReadable check (both themes) measure it.
 */
export interface AvatarSwatch {
  readonly fill: string;
  readonly ink: string;
}

const WHITE: string = '#FFFFFF';
const BLACK: string = '#000000';

export const AVATAR_SWATCHES: readonly AvatarSwatch[] = [
  { fill: '#6E59A5', ink: WHITE }, // Purple
  { fill: '#4F46E5', ink: WHITE }, // Indigo
  { fill: '#10B981', ink: BLACK }, // Emerald
  { fill: '#F59E0B', ink: BLACK }, // Amber
  { fill: '#EF4444', ink: BLACK }, // Red
  { fill: '#8B5CF6', ink: BLACK }, // Violet
  { fill: '#EC4899', ink: BLACK }, // Pink
];

export const AVATAR_COLORS: readonly string[] = AVATAR_SWATCHES.map((swatch: AvatarSwatch): string => swatch.fill);

/** Stable colour for a position in a list. */
export function avatarColor(index: number): string {
  // Guards a negative or fractional index, where `%` alone would return NaN
  // and hand the caller `undefined`.
  const safe: number = Number.isFinite(index) ? Math.abs(Math.trunc(index)) : 0;
  return AVATAR_COLORS[safe % AVATAR_COLORS.length];
}

/** As above, but an explicit role colour wins. */
export function memberAvatarColor(
  member: { role?: { color?: string } | null } | null | undefined,
  index: number,
): string {
  return member?.role?.color || avatarColor(index);
}

/**
 * A PERSON's colours, derived from a stable id alone (a member id is their username).
 *
 * `memberAvatarColor` rotates by list position, so it cannot give one person one
 * colour across screens. This is THE per-person rule: MemberAvatar's initials and
 * the collaborator cursor both come from it, so the same id hashes to the same
 * swatch on every screen and every device, with no colour carried over the wire.
 */
export function personAvatarSwatch(id: string): AvatarSwatch {
  let hash: number = 0;
  for (const ch of id) hash = (Math.imul(hash, 31) + (ch.codePointAt(0) ?? 0)) >>> 0;
  return AVATAR_SWATCHES[hash % AVATAR_SWATCHES.length];
}

/** The person's circle colour, for surfaces that draw only a colour (the collaborator cursor). */
export function usernameAvatarColor(username: string): string {
  return personAvatarSwatch(username).fill;
}
