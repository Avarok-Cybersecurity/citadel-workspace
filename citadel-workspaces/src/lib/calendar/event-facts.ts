/**
 * What an event's popover says beyond its chip (EventPopover.tsx): where it happens, its
 * description, who is in it, and the video calls it links to (video-links.ts). An event inherited
 * from a page above carries only a projection: where it happens as a kind and its hosts, never its
 * text. Pure: the entry is the input.
 */
import type { CalendarEntry } from './store';
import type { Event } from './generated/Event';
import type { Invitee } from './generated/Invitee';
import type { Location } from './generated/Location';
import type { LocationKind } from './generated/LocationKind';
import type { Projection } from './generated/Projection';
import { videoLinksIn, type VideoLink } from './video-links';

export interface EventFacts {
  readonly place: string | null;
  readonly description: string | null;
  /** Hosts first, then the people asked, each once. */
  readonly attendees: readonly string[];
  readonly video: readonly VideoLink[];
}

const KIND_WORDS: Readonly<Record<LocationKind, string>> = {
  in_app: 'A call in the workspace',
  in_person: 'In person',
  text: 'Somewhere else',
};

function placeOf(location: Location): string {
  if (location === 'in_app') return KIND_WORDS.in_app;
  return 'in_person' in location ? location.in_person.address : location.text.text;
}

const inviteeName = (i: Invitee): string => ('member' in i ? i.member.username : i.email.address);
const blankAsNull = (s: string | null): string | null => (s === null || s.trim() === '' ? null : s.trim());

export const NO_FACTS: EventFacts = { place: null, description: null, attendees: [], video: [] };

export function eventFacts(entry: CalendarEntry | undefined): EventFacts {
  if (entry === undefined) return NO_FACTS;
  if (entry.source === 'inherited') {
    const p: Projection = entry.projection;
    return { place: KIND_WORDS[p.location], description: null, attendees: [...new Set(p.hosts)], video: [] };
  }
  const e: Event = entry.event;
  const place: string | null = blankAsNull(placeOf(e.location));
  const description: string | null = blankAsNull(e.body);
  return {
    place,
    description,
    attendees: [...new Set([...e.hosts, ...e.invitees.map(inviteeName)])],
    video: videoLinksIn([e.location === 'in_app' ? null : place, description]),
  };
}
