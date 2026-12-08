/**
 * The facts in an event's popover below its title and time (event-facts.ts): its video calls as
 * join buttons first, since joining is what a member opens an event for at its start, then where,
 * who and the description, each with an icon and words. Join links open in a new tab, with no
 * opener and no referrer: the meeting service learns nothing of the page they came from.
 */
import { AlignLeft, Users, Video } from 'lucide-react';
import { MapPin } from './calendar-icons';
import type { EventFacts } from '@/lib/calendar/event-facts';
import type { VideoLink } from '@/lib/calendar/video-links';

function Row({ icon: Icon, label, children }: { icon: React.ComponentType<{ className?: string }>; label: string; children: React.ReactNode }): JSX.Element {
  return (
    <div className="flex min-w-0 items-start gap-2.5 text-sm">
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <div className="min-w-0 flex-1"><span className="sr-only">{label}: </span>{children}</div>
    </div>
  );
}

export function EventFactsList({ facts }: { facts: EventFacts }): JSX.Element | null {
  const { place, description, attendees, video } = facts;
  if (place === null && description === null && attendees.length === 0 && video.length === 0) return null;
  return (
    <div className="flex min-w-0 flex-col gap-2.5" data-testid="calendar-event-facts">
      {video.length > 0 && (
        <div className="flex flex-wrap gap-2" data-testid="calendar-event-video">
          {video.map((v: VideoLink) => (
            <a key={v.url} href={v.url} target="_blank" rel="noopener noreferrer" data-service={v.service}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-primary px-4 text-sm font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">
              <Video className="h-4 w-4" aria-hidden="true" />
              Join {v.service}
            </a>
          ))}
        </div>
      )}
      {place !== null && <Row icon={MapPin} label="Where"><p className="break-words text-foreground">{place}</p></Row>}
      {attendees.length > 0 && (
        <Row icon={Users} label="Who">
          <ul className="flex flex-wrap gap-1.5" aria-label="Who">
            {attendees.map((a: string) => <li key={a} className="max-w-full truncate rounded-full bg-muted px-2 py-0.5 text-xs text-foreground">{a}</li>)}
          </ul>
        </Row>
      )}
      {description !== null && (
        <Row icon={AlignLeft} label="Description">
          <p className="max-h-[160px] overflow-y-auto whitespace-pre-wrap break-words text-muted-foreground" data-testid="calendar-event-description">{description}</p>
        </Row>
      )}
    </div>
  );
}
