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
 * test can hold to WCAG AA (4.5:1). The fills are muted and dark enough for white:
 * the bright ones before them needed black initials on five of seven, and a list of
 * people was the loudest thing on the screen. Both are literal, so the pair reads the
 * same in the light and the dark theme; avatar-color.test.ts and the harness's
 * initialsAreReadable check (both themes) measure it.
 */
export interface AvatarSwatch {
  readonly fill: string;
  readonly ink: string;
}

const WHITE: string = '#FFFFFF';

export const AVATAR_SWATCHES: readonly AvatarSwatch[] = [
  { fill: '#6946A4', ink: WHITE }, // Violet
  { fill: '#2A6F58', ink: WHITE }, // Green
  { fill: '#93531A', ink: WHITE }, // Amber
  { fill: '#2C5D96', ink: WHITE }, // Blue
  { fill: '#993358', ink: WHITE }, // Rose
  { fill: '#20646F', ink: WHITE }, // Teal
  { fill: '#9B3F31', ink: WHITE }, // Brick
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
