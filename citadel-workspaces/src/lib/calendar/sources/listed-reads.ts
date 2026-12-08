/**
 * What the Calendar's home shows, kept to the calendars it lists: a read of a calendar no longer
 * listed (an install changed while the everything view was open) is left out, since it has no
 * colour and no switch; and an entry whose calendar is somehow unknown is drawn in the context's
 * colour with a warning, rather than failing the render. Pure.
 */
import type { SourceRead } from './aggregate';
import type { Tint } from './calendar-sources';
import type { SourceLoad } from './use-everything';

/** The context's own reads, then every ready load of a calendar still listed in `tints`. */
export function listedReads(context: readonly SourceRead[], loads: ReadonlyMap<string, SourceLoad>, tints: ReadonlyMap<string, Tint>): SourceRead[] {
  return [
    ...context,
    ...[...loads].flatMap(([sourceId, load]: [string, SourceLoad]): SourceRead[] => (load.kind === 'ready' && tints.has(sourceId) ? [{ sourceId, entries: load.entries }] : [])),
  ];
}

/** The colour of the calendar `entryKey` is shown under; `fallback` (the context's) when none is known. */
export function tintOfEntry(tints: ReadonlyMap<string, Tint>, sourceOf: ReadonlyMap<string, string>, entryKey: string, fallback: Tint): Tint {
  const tint: Tint | undefined = tints.get(sourceOf.get(entryKey) ?? '');
  if (tint !== undefined) return tint;
  console.warn(`[calendar] ${entryKey} came from no source the calendar lists; it is shown in the context's colour`);
  return fallback;
}
