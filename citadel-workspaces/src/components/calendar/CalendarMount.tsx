/**
 * The Calendar's tab as the first-party registry mounts it (first-party/registry.ts): the core
 * loaded for the page, its ports over the glue instance the tab was bound with, the member's
 * display zone (asked once, ZoneQuestion), and the store kept read from storage and refreshed on
 * StorageChanged (use-calendar-sources.ts), in CalendarPane. Its notices are under the member's
 * notification settings (notice-gate.ts); its reminders are the background's (background/). An
 * .ics file the member opened in the Calendar is reviewed over the pane (OpenedIcs.tsx). The
 * Calendar's installs that reach the member decide which calendars its everything view lists.
 * Opened in a chat (chat/ChatCalendar.tsx), the same core shows the chat's own calendar.
 */
import { useContext, useEffect, useMemo, useState } from 'react';
import type { AppInstall } from 'citadel-workspace-client-ts';
import { AppZoneContext, type AppZoneEnvironment } from '@/components/office/app-zone/app-zone-environment';
import { useInstallsHere } from '@/components/office/tabs/use-installs-here';
import type { InstallsHere } from '@/lib/node-tabs/installed-tabs';
import { deviceGuidePrefs, type GuidePrefs } from '@/lib/calendar/guide/guide-prefs';
import type { GlueTabProps } from '@/lib/citadel-apps/first-party/registry';
import type { ChatPlace } from '@/lib/citadel-apps/chat-scope';
import { CalendarEngine } from '@/lib/calendar/engine/calendar-engine';
import { intlOffsetAt } from '@/lib/calendar/engine/intl-offsets';
import { loadCalendarWasm } from '@/lib/calendar/engine/load-calendar-wasm';
import { calendarPorts, type CalendarPorts } from '@/lib/calendar/ports';
import { withNoticePrefs } from '@/lib/calendar/notice-gate';
import { CALENDAR_APP_ID } from '@/lib/calendar/app-id';
import { recordAppNoticeDelivery } from '@/lib/citadel-apps/app-notice-delivery';
import { displayZoneOf, type DisplayZoneChoice } from '@/lib/calendar/zones';
import { CalendarPane } from './CalendarPane';
import { ChatCalendarPane } from './chat/ChatCalendarPane';
import { useChatReader } from './chat/use-chat-reader';
import type { ChatReader } from '@/lib/calendar/sources/chat-reads';
import { useCalendarSettings, type SettingsState } from './use-calendar-settings';
import { ZoneQuestion } from './ZoneQuestion';
import { OpenedIcs } from './OpenedIcs';
import { useOpenedFile, type OpenedFileState } from './use-opened-file';
import { pageOpenedFiles } from '@/lib/citadel-apps/runtime/page-opened-files';
import { UnreadablePanel } from './UnreadablePanel';
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { recovery } from '@/lib/recovery-route/recovery';
import { useNeedsFullWidth } from './side/calendar-side-store';
import './calendar.css';

type EngineState = { kind: 'loading' } | { kind: 'ready'; engine: CalendarEngine } | { kind: 'failed' };

function Status({ children }: { children: React.ReactNode }): JSX.Element {
  return <p role="status" className="m-[16px] text-sm text-muted-foreground">{children}</p>;
}

/** The Calendar as a node's tab shows it. */
export function CalendarMount(props: GlueTabProps): JSX.Element {
  // The tab is the whole Calendar, so the one beside the page (side/) steps aside while it is open.
  useNeedsFullWidth(true);
  // Only the tab takes the files a member opened in the Calendar (the inbox's 'node_tab' surface):
  // the column and a chat's Calendar took them too, and the last to register won, so a file opened
  // from the file browser went to the column, which then stepped aside for the tab and dropped it.
  const opened: OpenedFileState = useOpenedFile(pageOpenedFiles, props.install.app_id, props.manifest);
  return <CalendarCore {...props} chat={null} narrow={false} opened={opened} />;
}

/**
 * `chat`: the chat it was opened in, whose install `glue` is bound to; null on a page. `narrow`:
 * drawn in a column beside the page rather than across it, so it opens on Agenda at any screen width.
 * `opened`: the file a member opened in the Calendar, for the tab only; null wherever else it is drawn.
 */
export function CalendarCore({ glue, manifest, nodeId, me, mayEditNode, chat, narrow, opened }: GlueTabProps & { chat: ChatPlace | null; narrow: boolean; opened: OpenedFileState | null }): JSX.Element {
  const ports: CalendarPorts = useMemo(() => withNoticePrefs(calendarPorts(glue), (system: boolean): void => recordAppNoticeDelivery(CALENDAR_APP_ID, system)), [glue]);
  const [loaded, setLoaded] = useState<EngineState>({ kind: 'loading' });
  useEffect(() => {
    let live: boolean = true;
    loadCalendarWasm().then((g) => { if (live) setLoaded({ kind: 'ready', engine: new CalendarEngine(g, intlOffsetAt()) }); }, (error: unknown): void => {
      console.error('[calendar] the core did not load', error);
      if (live) setLoaded({ kind: 'failed' });
    });
    return (): void => { live = false; };
  }, []);
  const settings: SettingsState = useCalendarSettings(ports);
  const deviceZone: string = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const env: AppZoneEnvironment | null = useContext(AppZoneContext);
  const here: InstallsHere = useInstallsHere(env);
  const installs: readonly AppInstall[] | null = useMemo(() => (here.kind === 'known' ? here.installs.filter((i: AppInstall) => i.app_id === CALENDAR_APP_ID && i.state === 'Active') : null), [here]);
  const guidePrefs: GuidePrefs = useMemo(() => deviceGuidePrefs(), []);
  const readChat: ChatReader | null = useChatReader(env, installs, manifest, me, loaded.kind === 'ready' ? loaded.engine : null);

  if (loaded.kind === 'failed') return <RecoveryNotice className="m-[16px]" recovery={recovery('calendar.engine-failed', {})} message="The Calendar could not be loaded." />;
  if (settings.kind === 'failed') return <div className="m-[16px]"><UnreadablePanel what="Your Calendar settings" reason={settings.reason} retry={settings.retry} /></div>;
  if (loaded.kind === 'loading' || settings.kind === 'loading') return <Status>Loading the Calendar…</Status>;
  if (settings.kind === 'absent') {
    return <ZoneQuestion deviceZone={deviceZone} saving={settings.saving} error={settings.error} onChoose={(choice: DisplayZoneChoice): void => settings.choose(choice)} />;
  }
  const displayZone: string = displayZoneOf(settings.settings.displayZone, deviceZone);
  if (chat !== null) return <ChatCalendarPane ports={ports} engine={loaded.engine} narrow={narrow} me={me} chat={chat} displayZone={displayZone} installs={installs} guidePrefs={guidePrefs} readChat={readChat} />;
  return (
    <>
      <CalendarPane ports={ports} engine={loaded.engine} narrow={narrow} nodeId={nodeId} me={me} displayZone={displayZone} deviceZone={deviceZone} held={glue.held} mayEditNode={mayEditNode} installs={installs} guidePrefs={guidePrefs} readChat={readChat} />
      {opened !== null && opened.file !== null && <OpenedIcs file={opened.file} ports={ports} engine={loaded.engine} displayZone={displayZone} nodeId={nodeId} me={me} onDone={opened.done} />}
    </>
  );
}
