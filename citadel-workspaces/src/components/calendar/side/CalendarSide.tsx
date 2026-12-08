/**
 * The whole Calendar beside the page (CalendarSideHost.tsx): the workspace's Calendar install,
 * bound as the background's is (WithCalendar.tsx), drawn as its tab draws it but narrow, on Agenda,
 * at the workspace's top page; and, picked above it, each chat's Calendar the member is in
 * (side-calendars.ts), drawn as the chat opens it (ChatCalendar.tsx). Where the Calendar does not
 * run for the member yet, the reason and what to do about it, as an app tab shows them
 * (AppZoneRequired), so a question the member must answer is never hidden. Loaded when first shown.
 */
import { useContext, useState } from 'react';
import type { AppInstall } from 'citadel-workspace-client-ts';
import { AppZonePage } from '@/components/office/app-zone/AppZonePage';
import { AppZoneRequired } from '@/components/office/app-zone/AppZoneRequired';
import { AppZoneContext, type AppZoneEnvironment } from '@/components/office/app-zone/app-zone-environment';
import { pageZoneRuntime } from '@/components/office/app-zone/lazy-runtime';
import { useZoneFacts } from '@/components/office/app-zone/use-zone-facts';
import type { ZoneFacts } from '@/components/office/app-zone/zone-state';
import { CALENDAR_APP_ID } from '@/lib/calendar/app-id';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import { CalendarCore } from '../CalendarMount';
import { WithCalendarHere, type CalendarReach } from '../background/WithCalendar';
import { ChatCalendarHere } from '../chat/ChatCalendar';
import { chatLabel } from '../use-calendar-places';
import { sideCalendars, WORKSPACE_CALENDAR, type SideCalendar } from './side-calendars';

const SIDE_TAB: string = 'side';

function Quiet({ children }: { children: string }): JSX.Element {
  return <p role="status" className="m-[16px] text-sm text-muted-foreground">{children}</p>;
}

function WorkspaceCalendar({ me }: { me: string }): JSX.Element {
  return (
    <WithCalendarHere me={me} purpose={SIDE_TAB}>
      {(reach: CalendarReach): JSX.Element => {
        if (reach.kind === 'waiting') return <Quiet>Loading the Calendar…</Quiet>;
        if (reach.kind === 'absent') return <Quiet>{reach.why}</Quiet>;
        if (reach.kind === 'placeholder') {
          return <div className="mx-[16px]"><AppZoneRequired placement="column" appId={CALENDAR_APP_ID} floor={null} height={0} view={reach.view} icon={reach.icon} {...reach.actions} /></div>;
        }
        return <CalendarCore glue={reach.glue} install={reach.tab.install} manifest={reach.tab.manifest} nodeId={WORKSPACE_ROOT_ID} me={me} tabId={SIDE_TAB} mayEditNode={false} chat={null} narrow opened={null} />;
      }}
    </WithCalendarHere>
  );
}

function Picker({ calendars, chosen, onChoose }: { calendars: readonly SideCalendar[]; chosen: string; onChoose: (id: string) => void }): JSX.Element | null {
  if (calendars.length < 2) return null;
  return (
    <div role="group" aria-label="Which calendar" className="flex flex-wrap gap-[6px] px-[16px] pt-[12px]" data-testid="calendar-side-picker">
      {calendars.map((c: SideCalendar) => (
        <button key={c.id} type="button" aria-pressed={c.id === chosen} onClick={(): void => onChoose(c.id)}
          className="min-h-[32px] max-w-full truncate rounded-full border border-border px-[12px] text-sm text-foreground transition-colors hover:bg-muted aria-pressed:border-primary aria-pressed:bg-primary/10 [@media(pointer:coarse)]:min-h-[44px]">
          {c.label}
        </button>
      ))}
    </div>
  );
}

/** The column inside a zone environment the caller provides; the default export provides the page's. */
export function CalendarSideHere({ me }: { me: string }): JSX.Element {
  const env: AppZoneEnvironment | null = useContext(AppZoneContext);
  if (env === null) throw new Error('CalendarSide renders its own zone environment');
  const facts: ZoneFacts = useZoneFacts(env, CALENDAR_APP_ID);
  const installs: readonly AppInstall[] = Array.isArray(facts.installs) ? facts.installs : [];
  const calendars: SideCalendar[] = sideCalendars(installs, me, chatLabel);
  const [chosen, setChosen] = useState<string>(WORKSPACE_CALENDAR);
  const shown: SideCalendar = calendars.find((c: SideCalendar) => c.id === chosen) ?? (calendars[0] as SideCalendar);
  return (
    <>
      <Picker calendars={calendars} chosen={shown.id} onChoose={setChosen} />
      {shown.chat === null ? <WorkspaceCalendar me={me} /> : <ChatCalendarHere key={shown.id} chat={shown.chat} me={me} narrow />}
    </>
  );
}

export default function CalendarSide({ me }: { me: string }): JSX.Element {
  return (
    <AppZonePage nodeId={WORKSPACE_ROOT_ID} runtime={pageZoneRuntime}>
      <CalendarSideHere me={me} />
    </AppZonePage>
  );
}
