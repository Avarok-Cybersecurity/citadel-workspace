/**
 * What changes place in a bar: an app that is suspended leaves the windows and stands by the
 * clock, and a resumed one goes the other way. What comes starts from where what left stood,
 * so the eye follows one thing moving and not one vanishing and another appearing. The two
 * halves may be told a moment apart (the window closes, then the app is listed as suspended),
 * so what left is remembered for that moment. Pure: places in, movements out.
 */
export type PlaceKind = 'window' | 'suspended';
/** One box of a bar: the windows or suspended apps it stands for, and its left edge in px. */
export interface Place { readonly kind: PlaceKind; readonly ids: readonly string[]; readonly left: number }
/** Something that left a bar, and where its box stood. */
export interface Gone { readonly kind: PlaceKind; readonly left: number; readonly at: number }
/** `place`: the index, in what stands now, of the box that moves; `from`: px from where it stands to where it starts, null when it only appears. */
export interface Arrival { readonly place: number; readonly from: number | null }
export interface Slides { readonly arrivals: readonly Arrival[]; readonly gone: readonly Gone[] }

/** How long what left is still where the next one comes from. */
export const SLIDE_MEMORY_MS = 600 as const;
/** Where a moving box reads how far away it starts (parts.css). */
export const SLIDE_FROM = '--sb-from' as const;
/** Under this, a movement is a twitch: the box appears where it is. */
export const SLIDE_LEAST_PX = 8 as const;

const other = (kind: PlaceKind): PlaceKind => (kind === 'window' ? 'suspended' : 'window');
const idsOf = (places: readonly Place[], kind: PlaceKind): Set<string> => new Set(places.filter((p: Place): boolean => p.kind === kind).flatMap((p: Place): readonly string[] => p.ids));

/** `gone`: what left in earlier steps and was not yet followed; `at`: now, in ms. */
export function slides(before: readonly Place[], now: readonly Place[], gone: readonly Gone[], at: number): Slides {
  const left: Gone[] = gone.filter((g: Gone): boolean => at - g.at < SLIDE_MEMORY_MS);
  for (const kind of ['window', 'suspended'] as const) {
    const still: Set<string> = idsOf(now, kind);
    for (const place of before) if (place.kind === kind) for (const id of place.ids) if (!still.has(id)) left.push({ kind, left: place.left, at });
  }
  const arrivals: Arrival[] = [];
  now.forEach((place: Place, index: number): void => {
    const was: Set<string> = idsOf(before, place.kind);
    if (place.ids.every((id: string): boolean => was.has(id))) return;
    const from: number = left.reduce((best: number, g: Gone, i: number): number => (g.kind === other(place.kind) && (best < 0 || g.at >= left[best].at) ? i : best), -1);
    if (from < 0) { if (place.kind === 'suspended') arrivals.push({ place: index, from: null }); return; }
    const by: number = left[from].left - place.left;
    left.splice(from, 1);
    arrivals.push({ place: index, from: Math.abs(by) < SLIDE_LEAST_PX ? null : by });
  });
  return { arrivals, gone: left };
}
