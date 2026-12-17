/**
 * What a chat says about who is typing, in every place it says it: the bubble's label beside its
 * avatars, the sentence in a document's title bar, and the one announcement a screen reader hears
 * when someone starts. Pure: the components and the announcement hook only render these.
 *
 * The announcement is once per START, never per keystroke: a peer's typing notices arrive again
 * and again while they type, each a fresh list with the same people in it, and a live region that
 * changed on each would read the same sentence over and over.
 */
import type { Typist } from '@/lib/chat/transport/chat-transport';

/** Most faces stacked beside the bubble, a "+N" included (AvatarGroup). */
export const TYPING_AVATARS_MAX: number = 3;

/** "Ada is typing…", "Ada and Bob are typing…", "3 people are typing…"; null when nobody is. */
export function typingSentence(names: readonly string[]): string | null {
  if (names.length === 0) return null;
  if (names.length === 1) return `${names[0]} is typing…`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`;
  return `${names.length} people are typing…`;
}

/** Who the bubble names beside its faces in a group: "Alex", "Alex and Sam", "Alex and 2 others". */
export function typistsLabel(typists: readonly Typist[]): string | null {
  const [first, second] = typists;
  if (first === undefined) return null;
  if (second === undefined) return first.name;
  if (typists.length === 2) return `${first.name} and ${second.name}`;
  return `${first.name} and ${typists.length - 1} others`;
}

/** Those typing now who were not before, by username (the name can be re-resolved meanwhile). */
export function startedTyping(before: readonly Typist[], now: readonly Typist[]): Typist[] {
  const was: Set<string> = new Set(before.map((t: Typist): string => t.username));
  return now.filter((t: Typist): boolean => !was.has(t.username));
}

/**
 * The live region's next text. Emptied when nobody types, so the next start is a change and is
 * heard again even in the same words; a new typist replaces it; anything else keeps it as it is.
 */
export function nextTypingAnnouncement(before: readonly Typist[], now: readonly Typist[], current: string): string {
  if (now.length === 0) return '';
  const started: Typist[] = startedTyping(before, now);
  if (started.length === 0) return current;
  return typingSentence(started.map((t: Typist): string => t.name)) ?? '';
}
