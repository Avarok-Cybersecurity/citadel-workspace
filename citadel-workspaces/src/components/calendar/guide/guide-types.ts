/**
 * What the guide reads and what its finished paths do, handed in by the Calendar's home
 * (CalendarHome.tsx): the guide decides nothing about storage or views itself.
 */
import type { EventDraft } from '@/lib/calendar/event-draft';
import type { CivilDate } from '@/lib/calendar/generated/CivilDate';
import type { Chip } from '@/lib/calendar/placement';
import type { CalendarSource } from '@/lib/calendar/sources/calendar-sources';
import type { ViewMode } from '@/lib/calendar/sources/aggregate';
import type { DayMath } from '@/lib/calendar/guide/guide-actions';
import type { OpenedFile } from '@/lib/citadel-apps/runtime/opened-files';

export interface GuideData {
  readonly today: CivilDate;
  /** Minutes after midnight now, on the display zone's clock. */
  readonly nowMinute: number;
  /** False on the member's own calendar: nothing there is shared. */
  readonly shared: boolean;
  /** What the place is called: "Platform". */
  readonly placeName: string;
  /** Whether the place is a chat, which is spoken of as "this chat" rather than by its name. */
  readonly placeIsChat: boolean;
  /** Who else may be asked to a meeting here. */
  readonly people: readonly string[];
  readonly sources: readonly CalendarSource[];
  readonly math: DayMath;
  readonly week: (date: CivilDate) => CivilDate[];
  /** What is already on the calendar on `date`. */
  readonly chipsOn: (date: CivilDate) => readonly Chip[];
  readonly dayWords: (date: CivilDate) => string;
  readonly clockWords: (minute: number) => string;
}

export interface GuideActions {
  /** Resolves null once saved, else why it was not. `invite`: the people asked to it. */
  readonly addEvent: (draft: EventDraft, invite: readonly string[]) => Promise<string | null>;
  readonly showWeek: (focus: CivilDate) => void;
  readonly openFile: (file: OpenedFile) => void;
  /** `on` null: every source. */
  readonly showSources: (mode: ViewMode, on: readonly string[] | null) => void;
}
