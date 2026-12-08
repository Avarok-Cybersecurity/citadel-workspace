/**
 * The whole Calendar beside the page (CalendarSideHost.tsx): the workspace's Calendar install,
 * bound as the background's is (WithCalendar.tsx), drawn as its tab draws it but narrow, on Agenda,
 * at the workspace's top page. Where the Calendar does not reach the member it says so in one quiet
 * line rather than a placeholder card. Loaded only when first shown.
 */
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import { CalendarCore } from '../CalendarMount';
import { WithCalendar, type CalendarReach } from '../background/WithCalendar';

const SIDE_TAB: string = 'side';

function Quiet({ children }: { children: string }): JSX.Element {
  return <p role="status" className="m-[16px] text-sm text-muted-foreground">{children}</p>;
}

export default function CalendarSide({ me }: { me: string }): JSX.Element {
  return (
    <WithCalendar me={me} purpose={SIDE_TAB}>
      {(reach: CalendarReach): JSX.Element => {
        if (reach.kind === 'waiting') return <Quiet>Loading the Calendar…</Quiet>;
        if (reach.kind === 'absent') return <Quiet>{reach.why}</Quiet>;
        if (reach.kind === 'placeholder') return <Quiet>The Calendar is not set up for you in this workspace.</Quiet>;
        return <CalendarCore glue={reach.glue} install={reach.tab.install} manifest={reach.tab.manifest} nodeId={WORKSPACE_ROOT_ID} me={me} tabId={SIDE_TAB} mayEditNode={false} chat={null} narrow />;
      }}
    </WithCalendar>
  );
}
