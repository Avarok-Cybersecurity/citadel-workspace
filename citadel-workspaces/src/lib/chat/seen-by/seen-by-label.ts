/**
 * The seen-by row's size and its name in words. The faces and the "+N" are AvatarGroup's
 * (fitAvatarGroup): at most SEEN_BY_MAX_CIRCLES circles, the last a "+N" when more have read there.
 */
import type { AvatarGroupSize } from '@/components/shared/avatar-group/avatar-group-layout';

/** Four faces and a "+N", or five faces when exactly five have read there. */
export const SEEN_BY_MAX_CIRCLES: number = 5;
export const SEEN_BY_SIZE_PX: AvatarGroupSize = 20;

/** "Seen by Alice, Bob and 3 others": at most two people by name. */
export function seenByLabel(names: readonly string[]): string {
  if (names.length === 0) throw new Error('seenByLabel: a row of faces always has somebody in it');
  if (names.length <= 2) return `Seen by ${names.join(' and ')}`;
  const others: number = names.length - 2;
  return `Seen by ${names[0]}, ${names[1]} and ${others} ${others === 1 ? 'other' : 'others'}`;
}
